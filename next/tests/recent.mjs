import assert from "node:assert/strict";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
const {recentDevices} = await import(pathToFileURL(join(process.argv[2], "web", "recent.mjs")));
const values = new Map();
const storage = {
  getItem: k => values.get(k) ?? null,
  setItem: (k, v) => values.set(k, v),
  removeItem: k => values.delete(k),
};
const a = recentDevices(storage, "hosted", "a".repeat(64));
const b = recentDevices(storage, "hosted", "b".repeat(64));
const site = recentDevices(storage, "builtin", "a".repeat(64));
const id = "012345678";
const allowed = {remember:true, temporary:false};
assert.throws(() => recentDevices(storage, "lan", "a".repeat(64)));
assert.throws(() => recentDevices(storage, "hosted", "server.example"));
assert(!a.record(id, 1));
assert(!a.record(id, 1, {remember:true, temporary:true}));
assert(!a.record("12345678", 1, allowed));
assert.equal(values.size, 0);
const legacy = JSON.stringify([{id,last:2,password:"private"}, {id:"192.0.2.8", last:1}]);
values.set("odesk.recent", legacy);
assert.deepEqual(a.legacy(), [{id,last:2}]);
assert(!a.adopt(id, false));
assert(a.adopt(id, true));
assert(!a.adopt(id, true));
assert(a.record(id, 4, allowed));
assert(!a.record(id, 3, allowed));
assert.deepEqual(a.list(), [{id,last:4}]);
assert.deepEqual(b.list(), []);
assert.deepEqual(site.list(), []);
assert(b.record(id, 5, allowed));
for (let n = 0; n < 6; ++n) assert(a.record(String(100000000+n), 10+n, allowed));
assert.equal(a.list().length, 5);
assert(!a.record(id, 1, allowed));
assert.deepEqual(a.list().map(item => item.last), [15, 14, 13, 12, 11]);
assert(a.clear());
assert.deepEqual(a.list(), []);
assert.deepEqual(b.list(), [{id,last:5}]);
assert.equal(values.get("odesk.recent"), legacy);
assert(![...values].some(([k,v]) => k !== "odesk.recent" && v.includes("private")));
assert.deepEqual(recentDevices({}, "builtin", "a".repeat(64)).list(), []);
console.log("04A web passed");
