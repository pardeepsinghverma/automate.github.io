// Smart Tank Pro, /vx. Same units, topics and commands as the main app (../index.html); paired tanks are shared with it.
"use strict";
const BROKER = "wss://broker.hivemq.com:8884/mqtt", SILENT_MS = 25000, REPLY_MS = 8000, SAMPLE_MS = 30000;
const $ = id => document.getElementById(id);
const load = (key, other) => { try { return JSON.parse(localStorage.getItem(key)) ?? other; } catch { return other; } };
const store = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked: keep running */ } };

let devices = load("smarttank_devices", []);
if (!Array.isArray(devices)) devices = [];
let current = load("smarttank_vx_current", "");
let client = null, demo = null, pending = null;  // pending: { id, change, timer, done } = sent, not yet reported back by the unit
const units = {};  // id -> { state, online, seen, samples, runs }

const unit = id => units[id] ??= { state: {}, online: false, seen: 0, samples: load("smarttank_vx_samples_" + id, []), runs: [] };
const online = u => u.online && Date.now() - u.seen < SILENT_MS;
const device = () => demo ? { id: "DEMO", name: "Demo tank" } : devices.find(d => d.id === current) || devices[0];
const cleanId = v => String(v || "").toUpperCase().replace(/[^A-Z0-9_-]/g, "");

// ---------- messages from the units ----------
function receive(id, type, data, retained) {
  const u = unit(id);
  if (type === "status") { u.online = data.online === 1; if (u.online && !retained) u.seen = Date.now(); }
  if (type === "state") {
    Object.assign(u.state, data);
    if (!retained) {  // a retained state can be hours old: show it, but it does not prove the unit is on
      u.online = true; u.seen = Date.now(); sample(id, u);
      if (pending && pending.id === id && Tank.confirmed(u.state, pending.change)) finish(true);
    }
  }
  if (type === "alert" && !retained && device()?.id === id) alertFrom(data);
  if (type === "log" && data.t !== undefined) u.runs = [data, ...u.runs.filter(r => r.t !== data.t)];
  if (type === "history" && Array.isArray(data.history)) u.runs = data.history;
  render();
}

function sample(id, u) {
  const h = Tank.height(u.state), now = Date.now(), last = u.samples[u.samples.length - 1];
  if (h === null || (last && now - last.t < SAMPLE_MS)) return;
  if (last && (last.h < 0) !== (h < 0)) u.samples = [];  // the unit changed from % to cm
  u.samples = [...u.samples, { t: now, h }].filter(s => now - s.t < 40 * 60000);
  if (!demo) store("smarttank_vx_samples_" + id, u.samples);
}

const ALERTS = {
  TANK_FULL: "The motor stopped because the tank is full.",
  DRY_RUN: "The safety timer stopped the motor.",
  SENSOR_FAULT: "The motor stopped because the water level could not be read.",
  PROBE_WET_BLOCK: "The motor did not start: the tank is full, or its level cannot be read.",
  PROBE_WET_SKIP: "The daily start was skipped: the tank is full, or its level cannot be read.",
  OVERFLOW_BLOCK: "The motor did not start: water is at the overflow sensor.",
  OVERFLOW_PROBE: "The overflow sensor stopped the motor. Check and clean the main sensor."
};
function alertFrom(a) {
  if (!Object.hasOwn(ALERTS, a.type)) return;
  if (pending?.change.relay === 1) finish(null);  // the unit answered: it refused to start
  notice(ALERTS[a.type]);
}
function notice(text) { $("noticeText").textContent = text; $("notice").hidden = !text; }

// ---------- commands ----------
function send(change, done) {
  const id = device().id;
  if (pending) return;
  pending = { id, change, done, timer: setTimeout(() => finish(false), REPLY_MS) };
  if (demo) setTimeout(() => demo && demo.command(change), 500);
  else client.publish(`smarttank/${id}/cmd`, JSON.stringify(change), { qos: 1 });
  render();
}
function finish(ok) {  // true = confirmed, false = no reply, null = refused
  const p = pending; pending = null;
  if (!p) return;
  clearTimeout(p.timer); p.done?.(ok); render();
}

// ---------- screen ----------
function render() {
  const d = device();
  $("welcome").hidden = !!d; $("tank").hidden = $("openSettings").hidden = !d; $("demoBar").hidden = !demo;
  $("name").textContent = d ? d.name || d.id : "Smart Tank Pro";
  if (!d) return;
  const u = unit(d.id), s = u.state, on = online(u), linked = demo || client?.connected;
  const v = linked || on ? Tank.view(s, on, u.samples, Date.now())
    : { ...Tank.view(s, false, [], 0), title: "Connecting", note: "Check the internet on this phone if this takes long." };
  const water = v.level ?? (v.full && on ? 100 : 0);
  $("hero").className = ["hero", v.flow, v.tone, v.motor && on ? "motor" : "", on ? "" : "off", v.level === null && !v.full ? "unknown" : ""].join(" ");
  $("water").style.transform = `translateY(${(100 - water) / 100 * 232}px)`;
  $("pct").innerHTML = v.level === null ? "–" : `${v.level}<small>%</small>`;  // a number: safe
  text("title", v.title); text("note", v.note);
  text("picText", `Water tank${v.level === null ? "" : `, ${v.level}% full`}. ${v.title}`);

  const b = $("motor"), busy = pending?.id === d.id;
  b.className = "main" + (v.motor ? " on" : "");
  b.disabled = !on || busy;
  text("motor", busy && "relay" in pending.change ? (pending.change.relay ? "Starting…" : "Stopping…") : v.motor ? "Stop motor" : "Start motor");
  text("motorNote", !on ? "The motor can be used when the unit is online." : v.motor && s.maxRuntime ? `Stops by itself after ${s.maxRuntime} min at most.` : Number(s.autoCut) === 0 ? "Auto stop is off. Watch the tank yourself." : "");

  const times = (Array.isArray(s.schedTimes) ? s.schedTimes : [s.schedTime]).filter(t => Tank.isTime(t));
  facts([["Unit", on ? "Online" : "Offline"],
    s.distCm > 0 && s.sensorOk !== 0 && ["Sensor to water", `${Math.round(s.distCm)} cm`],
    s.autoCut !== undefined && ["Stop when full", Number(s.autoCut) === 1 ? "On" : "Off"],
    s.scheduleOn !== undefined && ["Daily start", Number(s.scheduleOn) === 1 && times.length ? times.map(clock).join(", ") : "Off"],
    s.maxRuntime !== undefined && ["Safety timer", `${Number(s.maxRuntime)} min`]]);
  runs(u.runs);
  if (!pending) $("save").disabled = !on;
}
function text(id, t) { if ($(id).textContent !== t) $(id).textContent = t; }  // unchanged text is not read out again
function clock(t) { const [h, m] = t.split(":"); return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); }
function el(tag, content) { const e = document.createElement(tag); e.textContent = content; return e; }
function facts(list) { $("facts").replaceChildren(...list.filter(Boolean).flatMap(([k, val]) => [el("dt", k), el("dd", val)])); }

const OFF = { 1: "tank full", 2: "safety timer", 3: "touch button", 4: "app", 5: "unit page" };
function runs(list) {
  const rows = list.filter(r => r && Number(r.d) >= 0).sort((a, b) => b.t - a.t).slice(0, 5).map(r => {
    const li = document.createElement("li"), mins = Math.max(1, Math.round(r.d / 60));
    const when = Number(r.t) > 0 ? new Date(r.t * 1000).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "Time not known";
    li.append(el("span", `${when}, stopped by ${OFF[r.off] || "unit"}`), el("b", `${mins} min`));
    return li;
  });
  $("runsCard").hidden = !rows.length; $("runs").replaceChildren(...rows);
}

// ---------- tanks ----------
function listTanks() {
  $("tankList").replaceChildren(...devices.map(d => {
    const b = el("button", `${d.name || d.id}${d.id === device()?.id && !demo ? " (showing)" : ""}`);
    b.style.cssText = "display:block;width:100%;margin-top:8px;text-align:left";
    b.onclick = () => { endDemo(); current = d.id; store("smarttank_vx_current", current); notice(""); render(); };
    return b;
  }));
  if (!devices.length) $("tankList").append(el("p", "No tank added yet."));
}
function addTank(id, key, name) {
  devices = load("smarttank_devices", []);  // the main app may have changed the list
  if (!Array.isArray(devices)) devices = [];
  const known = devices.find(d => d.id === id);
  if (known) { known.key = key; if (name) known.name = name; } else devices.push({ id, key, name: name || "Roof tank" });
  store("smarttank_devices", devices); current = id; store("smarttank_vx_current", id);
  endDemo(); subscribe(id); notice(""); render();
}
function subscribe(id) {
  if (!client?.connected) return;
  client.subscribe(["state", "status", "alert", "log", "history"].map(t => `smarttank/${id}/${t}`));
  for (const cmd of ["sync", "get_history"]) client.publish(`smarttank/${id}/cmd`, JSON.stringify({ cmd }), { qos: 1 });
}
function connect() {
  client = mqtt.connect(BROKER, { clientId: "tank-vx-" + crypto.getRandomValues(new Uint32Array(2)).join(""), reconnectPeriod: 3000, connectTimeout: 8000 });
  client.on("connect", () => { devices.forEach(d => subscribe(d.id)); render(); });
  client.on("close", render);
  client.on("error", e => console.warn("cloud:", e.message));
  client.on("message", (topic, body, packet) => {
    const [, id, type] = topic.split("/");
    let data; try { data = JSON.parse(body); } catch { return; }
    if (data && typeof data === "object" && devices.some(d => d.id === id)) receive(id, type, data, packet.retain);
  });
}

// ---------- settings ----------
function timeRow(value) {
  const row = document.createElement("div"), label = el("label", "Start at"), input = document.createElement("input"), del = el("button", "Remove");
  input.type = "time"; input.value = value; row.className = "row"; del.type = "button"; del.className = "small";
  del.onclick = () => { row.remove(); limitTimes(); };
  label.append(input); row.append(label, del); $("times").append(row); limitTimes();
}
function limitTimes() { $("addTime").hidden = $("times").children.length >= (Array.isArray(unit(device().id).state.schedTimes) ? 6 : 1); }
function openSettings() {
  const s = unit(device().id).state, f = $("setForm").elements;
  f.scheduleOn.checked = Number(s.scheduleOn) === 1; f.autoCut.checked = Number(s.autoCut) === 1; f.maxRuntime.value = s.maxRuntime ?? "";
  $("times").replaceChildren(); (Array.isArray(s.schedTimes) ? s.schedTimes : [s.schedTime]).forEach(t => timeRow(Tank.isTime(t) ? t : "06:00"));
  $("calib").hidden = s.fullCm === undefined; f.fullCm.value = s.fullCm ?? ""; f.emptyCm.value = s.emptyCm ?? "";
  $("remove").hidden = !!demo; setError(""); text("save", "Save"); $("settings").showModal(); render();
}
function setError(t) { $("setError").textContent = t; $("setError").hidden = !t; }
$("setForm").onsubmit = e => {
  e.preventDefault();
  const f = e.target.elements, whole = i => i.value === "" ? NaN : Number(i.value), was = unit(device().id).state;
  const r = Tank.settingsChange(was, { scheduleOn: f.scheduleOn.checked, autoCut: f.autoCut.checked, maxRuntime: whole(f.maxRuntime),
    times: [...$("times").querySelectorAll("input")].map(i => i.value), fullCm: whole(f.fullCm), emptyCm: whole(f.emptyCm) });
  setError(r.error || "");
  if (r.error) return;
  if (!Object.keys(r.change).length) return $("settings").close();
  if (r.change.auto_cut === 0 && !confirm("Turn off auto stop? The motor will then keep running when the tank is full, until the safety timer ends.")) return;
  $("save").disabled = true; text("save", "Saving…");
  send(r.change, ok => {
    text("save", "Save"); $("save").disabled = false;
    if (ok) $("settings").close(); else setError("The unit did not confirm the change. Check that it is online and try again.");
  });
};

// ---------- demo: runs only in this page, sends nothing ----------
function startDemo() {
  const u = units.DEMO = { state: { relay: 0, level: 58, distCm: 72, fullCm: 30, emptyCm: 130, sensorOk: 1, sensorRaw: 1, autoCut: 1, maxRuntime: 30, runTime: 0, scheduleOn: 1, schedTimes: ["06:00", "18:30"] }, online: true, seen: Date.now(), samples: [], runs: [] };
  let use = false, level = 58;
  const s = u.state, stop = off => { s.relay = 0; u.runs.unshift({ t: Math.round(Date.now() / 1000), d: s.runTime, off }); s.runTime = 0; };
  const tick = () => {
    if (s.relay) { level = Math.min(100, level + 1.5); s.runTime += 40; } else if (use) level = Math.max(0, level - 1);
    if (s.relay && level >= 100 && s.autoCut) { stop(1); notice(ALERTS.TANK_FULL); }
    s.level = Math.round(level); s.distCm = Math.round(s.emptyCm - level / 100 * (s.emptyCm - s.fullCm)); s.sensorRaw = level >= 100 ? 0 : 1; u.seen = Date.now();
    // one demo second stands for 40: give the rules samples to match
    const step = s.relay ? 1.5 : use && level > 0 ? -1 : 0, now = Date.now();
    u.samples = Array.from({ length: 12 }, (_, i) => ({ t: now - (11 - i) * 40000, h: -s.distCm - (11 - i) * step }));
    if (pending?.id === "DEMO" && Tank.confirmed(s, pending.change)) finish(true); else render();
  };
  demo = { timer: setInterval(tick, 1000), use: () => { use = !use; text("demoUse", use ? "Stop the water" : "Use water"); tick(); },
    command: c => {
      if (c.relay === 1) { s.relay = 1; use = false; text("demoUse", "Use water"); } else if (c.relay === 0 && s.relay) stop(4);
      const map = { schedule_on: "scheduleOn", schedule_times: "schedTimes", max_runtime: "maxRuntime", auto_cut: "autoCut", full_cm: "fullCm", empty_cm: "emptyCm" };
      for (const k in map) if (k in c) s[map[k]] = c[k];
      tick();
    } };
  text("demoUse", "Use water"); notice(""); tick();
}
function endDemo() { if (!demo) return; clearInterval(demo.timer); demo = null; if (pending?.id === "DEMO") finish(null); delete units.DEMO; notice(""); render(); }

// ---------- buttons ----------
$("motor").onclick = () => {
  const target = unit(device().id).state.relay === 1 ? 0 : 1;
  notice("");
  send({ relay: target }, ok => ok === false && notice(`The unit did not confirm. The motor may still be ${target ? "off" : "on"}. Check it, then try again.`));
};
$("noticeOk").onclick = () => notice("");
$("openTanks").onclick = () => { listTanks(); $("tanks").showModal(); };
$("openSettings").onclick = openSettings;
$("addTime").onclick = () => timeRow("06:00");
$("addFirst").onclick = $("addMore").onclick = () => { $("tanks").close(); $("addForm").reset(); $("addError").hidden = true; $("add").showModal(); };
$("addForm").onsubmit = e => {
  e.preventDefault();
  const f = e.target.elements, id = cleanId(f.id.value), key = f.key.value.trim().toUpperCase();
  if (!id || !key) { $("addError").textContent = "Enter the ID and key printed on the unit."; $("addError").hidden = false; return; }
  addTank(id, key, f.name.value.trim()); $("add").close();
};
$("remove").onclick = () => {
  const d = device();
  if (!confirm(`Remove ${d.name || d.id} from this phone? The unit keeps working, and you can add it again.`)) return;
  if (client?.connected) client.unsubscribe(["state", "status", "alert", "log", "history"].map(t => `smarttank/${d.id}/${t}`));
  devices = devices.filter(x => x.id !== d.id); store("smarttank_devices", devices); delete units[d.id];
  try { localStorage.removeItem("smarttank_vx_samples_" + d.id); } catch { /* nothing to clear */ }
  $("settings").close(); render();
};
$("tryDemo").onclick = startDemo; $("demoEnd").onclick = endDemo; $("demoUse").onclick = () => demo.use();
document.querySelectorAll("[data-close]").forEach(b => b.onclick = () => b.closest("dialog").close());

// ---------- start ----------
const q = new URLSearchParams(location.search), pairId = cleanId(q.get("pair") || q.get("id")), pairKey = (q.get("key") || "").trim();
if (q.has("pair") || q.has("key")) history.replaceState({}, "", location.pathname);  // keep the key out of the address bar
if (pairId && pairKey) addTank(pairId, pairKey);
connect();
if (q.has("demo")) startDemo();
render();
setInterval(render, 2000);  // notices a unit that has gone quiet
