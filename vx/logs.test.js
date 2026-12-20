// node logs.test.js
const assert = require("assert"), { decode, csv } = require("./logs.js");
const b = Buffer.alloc(8 + 48);
b.writeUInt32LE(0x314C5453, 0); b.writeUInt32LE(1797000000, 4);
b.writeUInt32LE(29950000, 8); [2, 441, 437, 455, 180, 3].forEach((x, i) => b.writeUInt16LE(x, 12 + i * 2)); b[8 + 17] = 2;
b[32 + 16] = 1;  // second minute: nothing heard, time not known
const { sent, rows } = decode(b);
assert.equal(sent, 1797000000000);
assert.deepEqual(rows[0], { time: 29950000 * 60000, cm: 44.1, low: 43.7, high: 45.5, good: 180, faults: 3, status: "OK", restarts: ["Tank module"] });
assert.deepEqual([rows[1].time, rows[1].cm, rows[1].status], [null, null, "No message from the tank"]);
assert.match(csv(rows), /44\.1,43\.7,45\.5,180,3,"OK, Tank module restarted"\nTime not known,,,,0,0,/);
assert.throws(() => decode(b.subarray(0, 20)));
assert.throws(() => decode(Buffer.from("hello world, not a log")));
console.log("ok");
