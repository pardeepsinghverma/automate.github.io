const assert = require("assert"), T = require("./logic.js");
const now = 1e12, min = 60000;
const run = (mins, fn) => Array.from({ length: mins * 2 + 1 }, (_, i) => ({ t: now - (mins - i / 2) * min, h: fn(i / 2) }));

// trend
assert.equal(T.trend(run(30, () => -40), now), "");
assert.equal(T.trend(run(30, m => -40 - (m * 2 % 2)), now), "", "1 cm of sensor flicker is not a change");
assert.equal(T.trend(run(30, m => -40 - Math.floor(m / 8)), now), "down", "slow use");
assert.equal(T.trend(run(5, m => -90 + Math.floor(m)), now), "up");
assert.equal(T.trend(run(30, m => (m < 10 ? -40 - Math.floor(m) : -50)), now), "", "use that ended 20 min ago");
assert.equal(T.trend(run(30, m => (m === 30 ? -300 : -40)), now), "", "one wrong reading");
assert.equal(T.trend([], now), "");

// view
const s = { relay: 0, level: 60, distCm: 70, fullCm: 30, emptyCm: 130, sensorOk: 1, sensorRaw: 1, runTime: 0 };
const flat = run(30, () => -70), rising = run(10, m => -90 + m * 2), falling = run(30, m => -50 - Math.floor(m / 4));
const v = (over, samples = flat, online = true) => T.view({ ...s, ...over }, online, samples, now);
assert.equal(v({}).title, "Level steady");
assert.deepEqual([v({}, falling).title, v({}, falling).flow], ["Water in use", "out"]);
assert.deepEqual([v({ relay: 1, runTime: 400 }, rising).title, v({ relay: 1, runTime: 400 }, rising).note], ["Filling", "About 20 min to full"]);
assert.match(v({ relay: 1, runTime: 400 }).note, /not risen/);
assert.equal(v({ relay: 1, runTime: 60 }).title, "Filling");
assert.equal(v({ sensorOk: 0 }).level, null);
assert.equal(v({ sensorOk: 0, sensorRaw: 0 }).title, "No level reading", "a faulty sensor never says full");
assert.equal(v({ level: 100, sensorRaw: 0 }).title, "Tank full");
assert.deepEqual([v({}, falling, false).title, v({}, falling, false).flow], ["Unit offline", ""], "nothing moves while offline");
assert.equal(v({ level: undefined, distCm: undefined, sensorOk: undefined }, []).title, "Not full", "v3 units without a level sensor");
assert.equal(v({ level: 140 }).level, 100);

// settings
const st = { scheduleOn: 1, schedTimes: ["06:00"], maxRuntime: 30, autoCut: 1, fullCm: 30, emptyCm: 130 };
const f = { scheduleOn: true, times: ["06:00"], maxRuntime: 30, autoCut: true, fullCm: 30, emptyCm: 130 };
assert.deepEqual(T.settingsChange(st, f), { change: {} });
assert.deepEqual(T.settingsChange(st, { ...f, times: ["18:00", "06:00", "06:00"], autoCut: false }), { change: { schedule_times: ["06:00", "18:00"], auto_cut: 0 } });
for (const bad of [{ times: [] }, { times: ["25:00"] }, { maxRuntime: 4 }, { maxRuntime: NaN }, { fullCm: 10 }, { emptyCm: 35 }]) assert.ok(T.settingsChange(st, { ...f, ...bad }).error);
assert.ok(T.confirmed({ ...st, schedTimes: ["06:00", "18:00"], autoCut: 0 }, { schedule_times: ["06:00", "18:00"], auto_cut: 0 }));
assert.ok(!T.confirmed(st, { auto_cut: 0 }) && !T.confirmed({}, { relay: 0 }));
console.log("ok");
