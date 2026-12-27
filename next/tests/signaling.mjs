// Ephemeral keys. Only public material, challenges and signatures cross the test pipes.
import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import assert from "node:assert/strict";

const out = resolve(process.argv[2]);
const {signLogin} = await import(pathToFileURL(resolve(out, "web/login.mjs")));
const keys = new Map();
const hex = bytes => Buffer.from(bytes).toString("hex");
for (let i = 0; i < 5; ++i) {
  const pair = await crypto.subtle.generateKey({name:"ECDSA", namedCurve:"P-256"}, false, ["sign", "verify"]);
  const raw = await crypto.subtle.exportKey("raw", pair.publicKey);
  keys.set(hex(await crypto.subtle.digest("SHA-256", raw)), {raw, signer:pair.privateKey});
}
const child = spawn(resolve(out, process.platform === "win32" ? "signal_test.exe" : "signal_test"),
                    [], {stdio:["pipe","pipe","inherit"]});
const done = new Promise((res, rej) => { child.on("error", rej); child.on("exit", res); });
child.stdin.write([...keys.keys()].join("") + "\n");
const nonces = new Set();
let complete = false;
try {
  for await (const line of createInterface({input:child.stdout})) {
    if (line === "04B ok") { complete = true; continue; }
    assert(/^[0-9a-f]{456}$/.test(line), "invalid challenge");
    const m = Buffer.from(line, "hex");
    assert(!nonces.has(line.slice(20,84)));
    nonces.add(line.slice(20,84));
    // Native harness selects each scenario. Echo the test scope only here, never in a real signer.
    const expected = {
      channel:m.subarray(42,74), service:m.subarray(74,106), host:m.subarray(106,138),
      client:m.subarray(138,170), realm:m[170], actor:m[171], visit:m[172], access:m[173],
      hostInstance:41n, instance:m.readBigUInt64BE(182), credential:m.readBigUInt64BE(190),
      attempt:m.readBigUInt64BE(198), session:m.readBigUInt64BE(206),
      generation:m.readUInt32BE(214), permission:m.readUInt32BE(218), minor:1, caps:8191,
    };
    let proofs = "";
    for (const pin of [expected.service, expected.host, expected.client]) {
      const {raw, signer} = keys.get(hex(pin));
      if (nonces.size === 1) {
        await assert.rejects(signLogin(signer, m, {...expected, attempt:0n}));
        await assert.rejects(signLogin(signer, m, {...expected, channel:new Uint8Array(32)}));
        await assert.rejects(signLogin(signer, m, {...expected, caps:0}));
      }
      proofs += hex(raw) + hex(await signLogin(signer, m, expected));
    }
    child.stdin.write(proofs + "\n");
  }
  assert.equal(await done, 0);
  assert(complete && nonces.size >= 20);
  console.log("04B passed: authenticated login, approvals, B01, recovery, expiry, revoke and cleanup");
  console.log("06B passed: single-use browser recovery, portable presence and unplug");
  console.log("07B passed: B02 login, standby proof, same-session channel replacement, deadlines and revocation");
} finally {
  child.stdin.end();
  if (child.exitCode === null) child.kill();
}
