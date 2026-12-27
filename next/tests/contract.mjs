// Run the shipped modules and the actual native binaries. No network, SDK or npm.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const out = process.argv[2];
const web = name => import(pathToFileURL(join(out, "web", name)));
const { Kind, Role, Cap, Phase, Reason, hello, negotiate, encode, decode, incoming,
        pending, receipt } = await web("wire.mjs");
const { rules, supported, MINOR, MANDATORY } = await web("schema.mjs");
const client = 9007199254740993n, host = 0xffffffffffffffffn;
const hex = b => Buffer.from(b).toString("hex");
const bytes = s => new Uint8Array(Buffer.from(s, "hex"));
const fails = (code, fn) => assert.throws(fn, e => e.code === code, code);
function run(name, args, data = "", status = 0) {
  const binary = join(out, name + (process.platform === "win32" ? ".exe" : ""));
  const result = spawnSync(binary, args, { input: data, encoding: "utf8", timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, status, name + " " + result.stderr);
  return result.stdout.trim().split(/\r?\n/);
}
function pipe(mode, frames) {
  const lines = run("contract", [mode], frames.map(hex).join("\n") + "\n");
  assert.equal(lines.length, frames.length);
  return lines;
}

for (const name of ["desktop", "tool"]) {
  const [offer] = run(name, ["--hello", String(client), String(host)]);
  assert.equal(offer, hex(encode(hello(Role[name], client, host))));
  const link = negotiate(hello(Role.host, host, client), decode(bytes(offer)), Role[name]);
  assert.equal(link.caps, supported[MINOR]);
  run(name, ["--hello", String(host + 1n), "2"], "", 2);
}

// Frozen prior-minor bytes, independent of this revision's generator.
const cached = bytes("4f44010001001c0020000000000001ffffffffffffffff020100000000000f000007f0");
assert.deepEqual(decode(cached), hello(Role.web, client, host, 0));
const key0 = bytes("4f44010010002b0020000000000001ffffffffffffffff0000000000000003000000090000000a0000000000000001004101");
const key = {kind: Kind.key, minor: 0, source: client, target: host,
             s: 3n, g: 9, p: 10, q: 1n, key: 65, down: 1};
assert.equal(hex(encode(key)), hex(key0));
const oldAck = "4f4401003f002bffffffffffffffff00200000000000011001000000000000000003000000090000000a0000000000000001";
assert.equal(pipe("--host", [cached, key0])[1], oldAck);
assert.equal(pipe("--host0", [cached, key0])[1], oldAck);
assert.equal(pipe("--host0", [encode(hello(Role.web, client, host)), key0])[1], oldAck);

const native = run("contract", ["--vectors"]);
const vectors = native.map(s => decode(bytes(s)));
assert.deepEqual(vectors.map(v => v.kind), Object.values(Kind));
const sample = k => vectors.find(m => m.kind === k);
assert.deepEqual(sample(Kind.key), {...key, minor: MINOR});
assert.deepEqual(sample(Kind.clipWrite).data, Uint8Array.of(65, 0, 228, 184, 173));
assert.deepEqual(vectors.map(m => hex(encode(m))), native);
assert.deepEqual(pipe("--echo", vectors.map(encode)), native);

const local = hello(Role.web, client, host);
const remote = hello(Role.host, host, client);
const all = negotiate(local, remote, Role.host);
for (const name of ["desktop", "tool"]) {
  const offer = bytes(run(name, ["--hello", String(client), String(host)])[0]);
  const [answer, ack] = pipe("--" + name, [offer, encode(sample(Kind.key))]);
  const link = negotiate(decode(offer), decode(bytes(answer)), Role.host);
  assert(pending(link, sample(Kind.key)).apply(bytes(ack)));
}
let exchanges = 0;
for (const localMinor of [0, 1]) {
  for (const peerMinor of [0, 1]) {
    const offer = localMinor === 0 ? cached : encode(local);
    const minor = Math.min(localMinor, peerMinor);
    const messages = vectors.filter(m => !["event", "sample"].includes(rules[m.kind].policy) &&
      m.kind !== Kind.revoke && (rules[m.kind].cap & supported[minor])).map(m => ({...m, minor}));
    const [response, ...replies] = pipe(peerMinor ? "--host" : "--host0", [offer, ...messages.map(encode)]);
    const link = negotiate(decode(offer), decode(bytes(response)), Role.host);
    assert.equal(link.minor, minor);
    assert.equal(link.caps, supported[minor]);
    messages.forEach((m, i) => {
      const request = pending(link, m);
      assert(request.apply(bytes(replies[i])));
      assert.equal(request.phase, Phase.received);
      exchanges++;
    });
    if (minor === 0) fails("unsupported", () => pending(link, {...sample(Kind.wake), minor}));
  }
}
assert.deepEqual(pipe("--host", [key0, cached, encode(sample(Kind.key)), encode(sample(Kind.admit))]),
  ["refused", hex(encode(remote)), "refused", "refused"]);
const service = hello(Role.service, host, client, 0);
assert.equal(negotiate(local, service, Role.service).minor, 0);
for (const cap of [Cap.binding, Cap.approval, Cap.readOnly, Cap.receipts]) {
  const old = {...service, required: MANDATORY ^ cap};
  fails("peerCapability", () => negotiate(local, old, Role.service));
  fails("localCapability", () => negotiate(old, local, Role.web));
  assert.deepEqual(pipe("--host", [encode({...local, required: MANDATORY ^ cap}), key0]), ["refused", "refused"]);
}
fails("wrongPeer", () => negotiate(local, service, Role.host));
fails("upgradeLocal", () => negotiate(local, {...remote, major: 2}, Role.host));
fails("upgradePeer", () => negotiate({...local, floor: 1}, service, Role.service));
fails("localCapability", () => negotiate(local, {...remote, required: MANDATORY + 2 ** 31}, Role.host));
assert.equal(negotiate(local, {...remote, optional: remote.optional + 2 ** 31}, Role.host).caps, all.caps);
const view = negotiate(local, {...remote, optional: remote.optional ^ Cap.control}, Role.host);
assert.equal(view.caps & (Cap.paste | Cap.motion | Cap.control), 0);
fails("unsupported", () => pending(view, sample(Kind.key)));
fails("unsupported", () => pending(view, sample(Kind.join)));
fails("wrongPeer", () => pending(all, sample(Kind.revoke)));
fails("wrongPeer", () => incoming(all, encode(sample(Kind.move))));
fails("wrongVersion", () => incoming(all, encode({...key, source: host, target: client})));

const latest = sample(Kind.display);
const track = pending(all, latest);
const completed = receipt(latest, Phase.completed);
const stale = pending(all, latest);
stale.supersede();
assert(!stale.apply(encode(completed)));
for (const k of ["q", "s", "d", "layout", "stream", "g", "p"]) {
  assert(!track.apply(encode({...completed, [k]: completed[k] + (typeof completed[k] === "bigint" ? 1n : 1)})));
}
assert(!track.apply(encode(receipt(sample(Kind.video), Phase.completed))));
assert(track.apply(encode(receipt(latest, Phase.accepted))));
assert(!track.apply(encode(receipt(latest, Phase.received))));
track.timeout();
assert.equal(track.phase, Phase.unknown);
assert(!track.apply(encode(receipt(latest, Phase.accepted))));
assert(track.apply(encode(completed)));
assert(!track.apply(encode(receipt(latest, Phase.rejected, Reason.denied))));
track.timeout();
assert.equal(track.phase, Phase.completed);
const large = {...sample(Kind.fileBlock), offset: host, data: new Uint8Array(4096).fill(0xfe)};
assert.deepEqual(decode(bytes(pipe("--echo", [encode(large)])[0])), large);
for (const bad of [{...key, source: Number(client)}, {...key, q: host + 1n}, {...key, q: 0n},
                   {...key, p: 2 ** 32}, {...key, t: 8n}, {...key, down: 2},
                   {...large, data: new Uint8Array(4097)}, {...completed, phase: Phase.unknown},
                   {...sample(Kind.clipWrite), data: Uint8Array.of(0xc0, 0xaf)}]) {
  fails("malformed", () => encode(bad));
}

function append(base, extras) {
  const result = Uint8Array.from([...base, ...extras]);
  new DataView(result.buffer).setUint16(5, result.length - 7);
  return result;
}
function replace(base, index, value) {
  const result = base.slice();
  result[index] = value;
  return result;
}
const optional = append(key0, [1, 0, 1, 42, 127, 0, 0]);
assert.deepEqual(decode(optional), key);
assert.deepEqual(pipe("--echo", [optional]), [hex(key0)]);
const invalid = [
  ["requiredField", append(key0, [128, 0, 0])],
  ["malformed", append(key0, [1, 0, 0, 1, 0, 0])],
  ["malformed", append(key0, [1, 0, 1])],
  ["malformed", replace(key0, key0.length - 1, 2)],
  ["unknownKind", replace(key0, 4, 254)],
  ["upgradeLocal", replace(key0, 2, 2)],
  ["upgradePeer", replace(key0, 2, 0)],
  ["legacy", new TextEncoder().encode('{"type":0,"mouse":{}}')],
];
const clip = encode(sample(Kind.clipWrite));
invalid.push(["malformed", replace(clip, clip.length - 1, 255)]);
for (const m of vectors) {
  const b = encode(m);
  for (let n = 1; n < b.length; n++) {
    const prefix = b.slice(0, n);
    if (n >= 7) new DataView(prefix.buffer).setUint16(5, n - 7);
    invalid.push(["malformed", prefix]);
  }
}
for (const [code, b] of invalid) fails(code, () => decode(b));
assert(pipe("--echo", invalid.map(([, b]) => b)).every(s => s === "invalid"));
console.log("03B passed,", vectors.length, "kinds,", exchanges, "request/receipt pairs,", invalid.length, "invalid inputs");
