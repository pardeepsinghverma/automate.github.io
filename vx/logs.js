// Shows what the LOGGER module (esp_mesh, sendOnline) sends: the last 24 hours, one line a minute. The link carries its private key.
"use strict";
const STATUS = ["OK", "No message from the tank", "Sensor fault", "Unsteady", "Too close to the sensor"];
const WHO = ["Logger", "Tank module", "Middle module", "Another module"];

function decode(bytes) {  // same layout as struct Minute; throws on anything else
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.byteLength < 8 || (v.byteLength - 8) % 24 || v.getUint32(0, true) !== 0x314C5453) throw new Error("not a tank log");
  const rows = [];
  for (let o = 8; o < v.byteLength; o += 24) {
    const u16 = i => v.getUint16(o + i, true), good = u16(12), minute = v.getUint32(o, true);
    rows.push({ time: minute ? minute * 60000 : null, cm: good ? u16(6) / 10 : null, low: good ? u16(8) / 10 : null, high: good ? u16(10) / 10 : null,
      good, faults: u16(14), status: STATUS[v.getUint8(o + 16)] ?? "Unknown", restarts: WHO.filter((_, i) => v.getUint8(o + 17) >> i & 1) });
  }
  return { sent: v.getUint32(4, true) * 1000 || null, rows };
}

const two = n => String(n).padStart(2, "0");
const stamp = t => { if (t === null) return "Time not known"; const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };
const words = r => [r.status, ...r.restarts.map(w => w + " restarted")].join(", ");
const csv = rows => "time,distance_cm,min_cm,max_cm,good,faults,status\n" +
  rows.map(r => [stamp(r.time), r.cm ?? "", r.low ?? "", r.high ?? "", r.good, r.faults, `"${words(r)}"`].join(",")).join("\n") + "\n";

if (typeof module !== "undefined") module.exports = { decode, csv };
else start();

function start() {
  const $ = id => document.getElementById(id);
  let key = location.hash.slice(1), log = null;
  try { if (key) localStorage.setItem("smarttank_log_key", key); else key = localStorage.getItem("smarttank_log_key") || ""; } catch { /* storage blocked: the link still works */ }
  const say = (text, warn) => { $("note").textContent = text; $("note").className = warn ? "warn" : "soft"; };
  if (!/^[0-9a-f]{24}$/.test(key)) return say("Open this page with the full link shown on the logger's own page.", true);

  function head() {
    if (!log) return;
    const last = log.rows.findLast(r => r.cm !== null), old = log.sent ? Math.max(0, Math.round((Date.now() - log.sent) / 60000)) : null;
    $("level").textContent = last ? last.cm.toFixed(1) + " cm" : "No level";
    const at = last ? `From the sensor down to the water, at ${stamp(last.time)}. ` : "";
    if (old === null) say(at + "The logger does not know the time yet.", true);
    else if (old > 15) say(at + `Nothing new from the logger for ${old} minutes: check its power and the Wi-Fi.`, true);
    else say(at + `Sent ${old} min ago; new lines come every 5 minutes.`);
  }
  function show(bytes) {
    try { log = decode(bytes); } catch { return say("The log could not be read.", true); }
    $("rows").replaceChildren(...log.rows.slice().reverse().map(r => {
      const tr = document.createElement("tr");
      for (const text of [stamp(r.time).slice(5), r.cm === null ? "-" : r.cm.toFixed(1) + " cm", r.good, words(r)]) tr.insertCell().textContent = text;
      if (r.time === null) tr.cells[0].textContent = stamp(null);
      return tr;
    }));
    $("log").hidden = false;
    head();
  }
  $("save").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv(log.rows)], { type: "text/csv" }));
    a.download = "tank_log.csv"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };
  const client = mqtt.connect("wss://broker.hivemq.com:8884/mqtt", { clientId: "logview_" + Math.random().toString(16).slice(2), reconnectPeriod: 4000 });
  client.on("connect", () => { client.subscribe("smarttank/log/" + key); setTimeout(() => { if (!log) say("Connected, but the logger has not sent anything yet.", true); }, 8000); });
  client.on("message", (_, bytes) => show(bytes));
  client.on("close", () => { if (!log) say("No internet connection. Trying again...", true); });
  setInterval(head, 30000);
}
