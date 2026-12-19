// Pure rules, no page and no network. Checked by: node vx/logic.test.js
(function (root) {
  const MIN = 60000;
  const num = v => (typeof v === "number" && isFinite(v) ? v : null);
  const median = a => [...a].sort((x, y) => x - y)[a.length >> 1];

  // Height of the water in the finest unit the unit reports: cm when it has a sensor, else %. Higher = more water.
  function height(s) {
    if (s.sensorOk === 0) return null;
    if (num(s.distCm) !== null && s.distCm > 0) return -s.distCm;
    return num(s.level);
  }

  // samples: [{ t: ms, h: height }], oldest first. Change over the last `minutes`, medians of 3 so one odd reading is ignored.
  function change(samples, now, minutes) {
    const w = samples.filter(s => now - s.t <= minutes * MIN);
    if (w.length < 6) return 0;
    return median(w.slice(-3).map(s => s.h)) - median(w.slice(0, 3).map(s => s.h));
  }

  // "up", "down" or "" (steady). Fast changes show within 5 min; slow use needs 2 units in 30 min and still moving.
  function trend(samples, now) {
    const fast = change(samples, now, 5), slow = change(samples, now, 30), still = change(samples, now, 12);
    if (fast >= 2 || (slow >= 2 && still >= 1)) return "up";
    if (fast <= -2 || (slow <= -2 && still <= -1)) return "down";
    return "";
  }

  // What the page shows. flow drives the animation: in = water coming in, out = water leaving, "" = still.
  function view(s, online, samples, now) {
    const faulty = s.sensorOk === 0;
    const level = faulty || num(s.level) === null ? null : Math.max(0, Math.min(100, Math.round(s.level)));
    const motor = s.relay === 1;
    const full = !faulty && (s.sensorRaw === 0 || s.tankFull === 1 || (level !== null && level >= 100));
    const v = { level, motor, full, flow: "", title: "", note: "", tone: "" };
    const set = (title, note, flow = "", tone = "") => Object.assign(v, { title, note, flow, tone });
    if (!online) return set("Unit offline", level === null ? "Check its power and Wi-Fi." : "This is the last level it sent.", "", "warn");
    const dir = trend(samples, now);
    if (motor) {
      if (full) return set("Tank full", "The motor is still on.", "in", "warn");
      if (faulty) return set("Motor on", "The water level is not being read.", "in", "warn");
      if (level !== null && dir !== "up" && s.runTime >= 300) return set("Motor on", "The level has not risen in 5 minutes. Check that water is coming.", "in", "warn");
      const left = dir === "up" ? minutesToFull(s, samples, now) : null;
      return set("Filling", left ? `About ${left} min to full` : `Motor on for ${Math.floor((num(s.runTime) || 0) / 60)} min`, "in");
    }
    if (faulty) return set("No level reading", "Check the sensor and the tank unit.", "", "warn");
    if (full) return set("Tank full", "The motor is off.");
    if (dir === "up") return set("Filling", "Water is coming in with the motor off.", "in");
    if (dir === "down") return set("Water in use", "The level is going down.", "out");
    if (level === null) return set("Not full", "This unit has no level sensor, so it only knows when the tank is full.");
    return level <= 20 ? set("Water is low", "The level is steady.", "", "warn") : set("Level steady", "The motor is off.");
  }

  function minutesToFull(s, samples, now) {
    const w = samples.filter(x => now - x.t <= 10 * MIN);
    if (w.length < 6 || num(s.level) === null) return null;
    const rise = median(w.slice(-3).map(x => x.h)) - median(w.slice(0, 3).map(x => x.h)), mins = (w[w.length - 2].t - w[1].t) / MIN;  // times of the two medians
    const span = num(s.distCm) > 0 ? s.emptyCm - s.fullCm : 100;
    if (!(rise >= 3) || mins < 2 || !(span > 0)) return null;
    const left = Math.round(((100 - s.level) / 100 * span) / (rise / mins));
    return left >= 1 && left <= 600 ? left : null;
  }

  const isTime = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

  // Only the settings that differ from what the unit reported: an old screen can never overwrite a newer choice.
  function settingsChange(s, f) {
    const c = {};
    if (f.scheduleOn !== (Number(s.scheduleOn) === 1)) c.schedule_on = f.scheduleOn ? 1 : 0;
    const times = [...new Set(f.times)].sort();
    if (!times.length || times.length > 6 || !times.every(isTime)) return { error: "Enter 1 to 6 start times." };
    if (Array.isArray(s.schedTimes)) { if (times.join() !== s.schedTimes.join()) c.schedule_times = times; }
    else if (times.length > 1) return { error: "This unit supports one start time only." };
    else if (times[0] !== s.schedTime) c.schedule_time = times[0];
    if (!(Number.isInteger(f.maxRuntime) && f.maxRuntime >= 5 && f.maxRuntime <= 120)) return { error: "The safety timer must be 5 to 120 minutes." };
    if (f.maxRuntime !== Number(s.maxRuntime)) c.max_runtime = f.maxRuntime;
    if (f.autoCut !== (Number(s.autoCut) === 1)) c.auto_cut = f.autoCut ? 1 : 0;
    if (num(s.fullCm) !== null && (f.fullCm !== s.fullCm || f.emptyCm !== s.emptyCm)) {
      if (!(Number.isInteger(f.fullCm) && Number.isInteger(f.emptyCm) && f.fullCm >= 25 && f.emptyCm <= 600 && f.emptyCm >= f.fullCm + 10))
        return { error: "Full must be at least 25 cm from the sensor, and empty at least 10 cm further away (600 at most)." };
      c.full_cm = f.fullCm; c.empty_cm = f.emptyCm;
    }
    return { change: c };
  }

  // Has the unit reported every value that was sent?
  function confirmed(s, c) {
    const key = { schedule_on: "scheduleOn", schedule_times: "schedTimes", schedule_time: "schedTime", max_runtime: "maxRuntime",
                  auto_cut: "autoCut", full_cm: "fullCm", empty_cm: "emptyCm", relay: "relay" };
    return Object.keys(c).every(k => String(Number(s[key[k]]) || s[key[k]]) === String(Number(c[k]) || c[k]));
  }

  root.Tank = { height, trend, view, settingsChange, confirmed, isTime };
  if (typeof module !== "undefined") module.exports = root.Tank;
})(typeof self !== "undefined" ? self : globalThis);
