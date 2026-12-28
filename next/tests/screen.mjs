import assert from "node:assert/strict";
import {join,resolve} from "node:path";
import {copyFileSync,mkdtempSync,rmSync} from "node:fs";
import {pair,provision,single,stream} from "../tools/screen.mjs";
import {Endpoint,hostListener,connectByIP} from "../tools/path.mjs";
import {fixture} from "../tools/fixture.mjs";
import {randomBytes} from "node:crypto";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const out = resolve(process.argv[2]);
const binary = join(out, process.platform === "win32" ? "screen_test.exe" : "screen_test");
function media({lifecycle,presentation,...counts}) { return counts; }
const cases = ["reject","cancel","no-card","no-notice","no-source","source-error","stop-mapped",
               "lost-loop","disconnect","normal","normal","hd","downgrade","control","control","backlog"];
let passed = 0;
await pair(out,binary,cases.map((mode,i) =>
  [mode,i%2 === 0,["downgrade","control"].includes(mode)]),(mode,h,c) => {
  assert.equal(c.opens,0);
  if (["normal","control","downgrade"].includes(mode)) {
    assert.equal(h.frames,7);
    assert.equal(h.changes,4);
    assert.ok(h.keys >= 4 && h.keys < h.frames);
    assert.ok(h.packets > h.frames);
    assert.deepEqual({...media(h),opens:0},media(c));
  } else if (mode === "backlog") {
    // First frame, four outstanding dependencies, latest of five raw changes.
    assert.equal(h.frames,6);
    assert.equal(h.changes,1);
    assert.deepEqual({...media(h),opens:0},media(c));
  } else if (mode === "hd") {
    assert.equal(c.presentation.epochs,3);
    assert.equal(c.presentation.presented,3);
    assert.equal(h.frames,3);
    assert.equal(h.keys,3);
    assert.equal(h.changes,3);
    assert.deepEqual({...media(h),opens:0},media(c));
  } else if (mode === "disconnect") {
    assert.equal(c.frames,2);
    assert.ok(h.frames <= 2);
  } else {
    if (mode === "source-error" || mode === "lost-loop") assert.equal(c.lifecycle.reason,"media_error");
    assert.equal(h.packets,0,mode);
    assert.equal(c.packets,0,mode);
    assert.equal(c.frames,0,mode);
    assert.equal(h.opens,Number(["no-source","source-error","stop-mapped","lost-loop"].includes(mode)),mode);
  }
  assert.equal(h.opens,Number(!["reject","cancel","no-card","no-notice"].includes(mode)),mode);
  ++passed;
});
assert.equal(passed,cases.length);

// Kill our synthetic receiver after its first decoded picture, without sending
// cancel. The source stays static. No new frame is needed to detect the loss.
async function abruptExit() {
  const host = await fixture("source",out), client = await fixture("viewer",out);
  const pub = ({cert,pin}) => ({cert,pin});
  const r = {mode:"ip",screen:true,viewOnly:true,actor:process.platform,pin:randomBytes(32),
             host:pub(host),client:pub(client)};
  const h = new Endpoint(binary,"host"), c = new Endpoint(binary,"client");
  const device = await hostListener("127.0.0.1",h,host,r);
  try {
    await connectByIP(c,client,r,device);
    const sent = stream(h,"broken");
    c.io.send("broken");
    assert.equal(await c.io.read(),"decoded");
    c.process.kill();
    await c.exit;
    const result = await sent;
    assert.equal(result.opens,1);
    assert.ok(result.packets > 0);
    assert.ok(result.frames <= 1);
    ++passed;
  } finally {
    await device.close();
    await c.close();
    assert.equal(await h.close(),0);
  }
}
await abruptExit();

const tmp = mkdtempSync(join(out,"lan-"));
try {
  const source = join(tmp,"source"), viewer = join(tmp,"viewer");
  const pins = await Promise.all([provision(out,source),provision(out,viewer)]);
  assert.notEqual(pins[0],pins[1]);
  copyFileSync(join(source,"public.crt"),join(viewer,"peer.crt"));
  copyFileSync(join(viewer,"public.crt"),join(source,"peer.crt"));
  let view;
  const sent = await single(out,binary,"normal",source,true,"127.0.0.1",0,port => {
    view = single(out,binary,"normal",viewer,false,"127.0.0.1",port);
  });
  const received = await view;
  assert.equal(sent.frames,7);
  assert.deepEqual({...media(sent),opens:0},media(received));
  ++passed;
  const recording = join(tmp,"pt.rgb");
  const decoder = fileURLToPath(new URL("../tools/screen_fixture.py",import.meta.url));
  execFileSync(process.platform === "win32" ? "python" : "python3",["-B",decoder,recording]);
  process.env.ODESK_SCREEN_FIXTURE = recording;
  try {
    await pair(out,binary,[["recorded",false]],(_,h,c) => {
      assert.equal(h.frames,2);
      assert.equal(h.changes,1);
      assert.deepEqual({...media(h),opens:0},media(c));
      ++passed;
    });
  } finally { delete process.env.ODESK_SCREEN_FIXTURE; }
} finally { rmSync(tmp,{recursive:true,force:true}); }
if (!process.exitCode) console.log("05A/B passed:",passed,"sessions, approval, H264, resize, downgrade, input, blur, cleanup");
