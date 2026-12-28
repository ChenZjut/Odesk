// Native endpoints, real UDP TURN and a pinned, time-based V1 source.
import assert from "node:assert/strict";
import {resolve,join} from "node:path";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {pair} from "../tools/screen.mjs";
import {inspect} from "../tools/codecs.mjs";
import {startRelay,lose} from "./relay.mjs";

const out=resolve(process.argv[2]);
const binary=join(out,process.platform==="win32"?"screen_test.exe":"screen_test");
const full=process.argv.includes("--long");
const phase=full?30000:6000;
const option=(key,def)=>process.argv.find(v=>v.startsWith("--"+key+"="))?.split("=")[1]??def;
const codec=option("codec","h264");
const requestedFps=Number(option("fps","60"));
const cases=option("cases","BDL");
assert.ok(/^[BDL]+$/.test(cases) && [30,60].includes(requestedFps));
const scenes=["office","performance","game"];
const median=a=>{
  const b=[...a].sort((x,y)=>x-y),i=b.length/2;
  return (b[i-1]+b[i])/2;
};
for (let r=1;r<=3;r++)
  assert.equal(Array.from({length:1000},(_,i)=>lose(r,i)).filter(Boolean).length,[0,18,16,21][r]);
const scratch=mkdtempSync(join(tmpdir(),"odesk-v1-"));
try {
  process.env.ODESK_SCREEN_FIXTURE=join(scratch,"v1.bgra");
  execFileSync(process.platform==="win32"?"python":"python3",
    ["-B",fileURLToPath(new URL("../tools/screen_fixture.py",import.meta.url)),process.env.ODESK_SCREEN_FIXTURE,"--v1"]);
  const plan={codec,fps:30};
  const host={},client={requestedFps};
  if (process.argv.includes("--software-av1")) {
    assert.ok(!full);
    const codecs={codec:"av1",width:640,height:360,fps:15,masks:[0,0,256]};
    for (const scene of scenes) {
      await pair(out,binary,[["weak-av1",true,true]],(_,h,c)=>{
        console.log("11B AV1 direct",scene,h.weak,h.cadence,c.weak.feedback,c.weak.frames.slice(0,18));
        assert.equal(h.lifecycle.reason,"stopped");
        assert.equal(c.lifecycle.reason,"stopped");
        assert.equal(h.weak.format,3);
        assert.equal(c.weak.format,3);
        assert.equal(h.weak.backend,8);
        assert.equal(h.cadence.minimumBudgetTarget,10);
        assert.equal(h.cadence.finalBudgetTarget,15);
        assert.equal(c.weak.feedback.length,6);
        assert.ok(c.weak.frames.slice(14,18).every(n=>n>0));
      },{host:{codecs,deviceFps:15},client:{codecs,scene,requestedFps:15}});
    }
  } else {
    if (codec!=="h264") {
      host.codecs=await inspect(out,"host",plan);
      client.codecs=await inspect(out,"client",plan);
    }
    for (let round=1;round<=(process.argv.includes("--repeat")?3:1);++round)
      for (const kind of cases) {
        client.scene=option("scene",scenes["BDL".indexOf(kind)]);
        const relay=await startRelay(out,{kind,phase,round});
        client.onWeakReady=relay.ready;
        try {
          await pair(out,binary,[[full?"weak-long":"weak",true,true]],(_,h,c)=>{
            const stats=relay.stats();
            const {frames,feedback}=c.weak;
            const start=full?20:2, end=full?80:14, length=full?10:4;
            const before=median(frames.slice(start,start+length)),after=median(frames.slice(end,end+length));
            const frozen=frames.slice(0,phase*3/1000).flatMap((count,i)=>count?[]:[i]);
            const p95=[...feedback].sort((a,b)=>a-b)[Math.ceil(feedback.length*.95)-1];
            console.log("11B",kind,round,client.scene,requestedFps,h.weak,stats,h.cadence,
              {before,after,p95,keys:h.keys,frozen,feedback},frames.slice(0,phase*3/1000).join(","));
            assert.equal(h.lifecycle.reason,"stopped");
            assert.equal(c.lifecycle.reason,"stopped");
            assert.equal(h.weak.format,c.weak.format);
            if (codec!=="auto") assert.equal(h.weak.format,["auto","h264","h265","av1"].indexOf(codec));
            assert.ok(stats.affected && stats.peak<=37500);
            assert.equal(stats.lost>0,kind==="L");
            assert.equal(feedback.length,full?18:6);
            assert.ok(feedback.every(v=>v>0 && v<5000));
            assert.equal(h.changes,1);
            assert.equal(h.cadence.minimumBudgetTarget,30);
            assert.ok(before>0 && after>0);
            // Each displayed frame is checked for 1920x1080 in the sink.
            // A missing second counts as zero for both dimensions.
            if (full) {
              assert.ok(after>=before*.9,"M4 frame rate recovery");
              const side=from=>median(frames.slice(from,from+10).map(v=>v?1080:0));
              assert.ok(side(20)>0 && side(80)>=side(20)*.9,"M4 short side recovery");
            }
          },{host,client,route:()=>relay.uri});
        } finally { await relay.close(); }
      }
  }
} finally { rmSync(scratch,{recursive:true,force:true}); }
