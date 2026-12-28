import assert from "node:assert/strict";
import {resolve,join} from "node:path";
import {pair} from "../tools/screen.mjs";
import {startRelay} from "./relay.mjs";
import {inspect} from "../tools/codecs.mjs";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
const out=resolve(process.argv[2]);
const binary=join(out,process.platform==="win32"?"screen_test.exe":"screen_test");
const long=process.argv.includes("--v3");
const hardware=process.argv.includes("--hardware");
const scratch=long ? mkdtempSync(join(tmpdir(),"odesk-v3-")) : undefined;
const relay=long ? undefined : await startRelay(out);
const rounds=long && process.argv.includes("--repeat") ? 3 : 1;
try {
  if (long) {
    const recording=join(scratch,"v3.bgra");
    execFileSync(process.platform==="win32"?"python":"python3",
      ["-B",fileURLToPath(new URL("../tools/screen_fixture.py",import.meta.url)),recording,"--v3"]);
    process.env.ODESK_SCREEN_FIXTURE=recording;
    if (hardware) process.env.ODESK_TEST_TEXTURE="gpu";
  }
  const cases=long?[[60,false],[120,false]]:[[60,false],[120,false],[120,true]];
  for (let round=1;round<=rounds;round++) for (const [requestedFps,turn] of cases) {
    if (requestedFps===120) process.env.ODESK_V3_120="1";
    else delete process.env.ODESK_V3_120;
    const plan={fps:requestedFps,codec:"auto"};
    const host={deviceFps:120},client={scene:"game",deviceFps:120,requestedFps};
    if (hardware) {
      host.codecs=await inspect(out,"host",plan);
      client.codecs=await inspect(out,"client",plan);
    }
    await pair(out,binary,[[long?"v3":"game",true,true]],(_,h,c)=>{
      const r=h.cadence;
      console.log("11A",turn?"UDP TURN":"direct",r,c.game);
      if (long) {
        const fps=c.game.samples/60;
        console.log("1080p V3 + I1",round,requestedFps,"fps",fps,
          requestedFps===120 ? "observe" :
            fps>=54 && c.game.intervalP95<=33 && c.game.feedbackP95<=80 ? "within M3 limits" : "outside M3 limits");
      }
      if (turn) console.log("turn",relay.stats());
      assert.equal(h.lifecycle.reason,"stopped");
      assert.equal(c.lifecycle.reason,"stopped");
      assert.equal(r.requested,requestedFps);
      assert.equal(r.negotiated,requestedFps);
      assert.ok(r.target<=Math.min(requestedFps,turn?30:hardware?120:60));
      assert.ok(r.target>=1 && r.capture<=r.target);
      // Rapid input must not restart an already running capture clock.
      assert.ok(r.acquired<=Math.ceil(r.elapsed*r.capture/1000)+6);
      assert.equal(h.changes,1);
      assert.equal(c.game.inputs,100);
      assert.ok(c.game.samples>=100 && c.game.feedbackP95<1500);
      assert.equal(h.frames,c.frames);
    },{host,client,route:()=>turn?relay.uri:undefined});
  }
} finally {
  if (scratch) rmSync(scratch,{recursive:true,force:true});
  await relay?.close();
}
