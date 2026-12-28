// No physical capture, input or driver resets. Optional --worker uses actual hardware.
import assert from "node:assert/strict";
import {join,resolve} from "node:path";
import {pair} from "../tools/screen.mjs";
import {inspect} from "../tools/codecs.mjs";
import {startRelay} from "./relay.mjs";
const out=resolve(process.argv[2]);
const binary=join(out,process.platform==="win32"?"screen_test.exe":"screen_test");
const cpu={codec:"h264",fps:30};
const masks=(b)=>({...cpu,masks:[1<<b,0,0]});
async function check(label,tx,rx,backend,expected,{relay=false,rounds=1,mode="texture"}={}) {
  const turn=relay ? await startRelay(out) : undefined;
  const samples=[[],[]];
  try {
    if (["gpu","timeout","reject"].includes(label)) process.env.ODESK_TEST_TEXTURE=label;
    else delete process.env.ODESK_TEST_TEXTURE;
    await pair(out,binary,Array.from({length:rounds},()=>[mode,relay]),(_,h,c,time)=>{
      console.log("09B",label,relay?"TURN":"direct",h.format, time.total,"ms",h.lifecycle.handles,"handles");
      for (const side of [h,c]) {
        assert.equal(side.lifecycle.reason,"stopped");
        assert.equal(side.frames,7);
        assert.equal(side.changes,mode==="texture"?3:4);
        assert.equal(side.format.codec,1);
      }
      assert.equal(h.format.backend,backend);
      assert.equal(h.packets,c.packets);
      assert.deepEqual(h.format.transfer,{copies:0,native:0,readbacks:0,converted:0,
        uploads:0,fallbacks:0,resets:1,...expected});
      samples[0].push(h.lifecycle);
      samples[1].push(c.lifecycle);
    },{host:{codecs:tx,deviceFps:30},client:{codecs:rx},route:()=>turn?.uri});
    if (rounds>=5) for (const rows of samples) {
      assert.equal(new Set(rows.map(s=>s.pid)).size,1);
      console.log("09B handles",rows.map(r=>r.handles),"resident KiB",rows.map(r=>r.kib));
      assert.ok(rows.at(-1).handles<=rows[1].handles+8);
      assert.ok(rows.at(-1).kib<=rows[1].kib+64*1024);
    }
  } finally {
    delete process.env.ODESK_TEST_TEXTURE;
    await turn?.close();
  }
}
await check("cpu",cpu,cpu,0,{converted:7});
await check("release",cpu,cpu,0,{converted:8,resets:2},{mode:"lost-release"});
// A stale hardware capability must terminate the failed encoder once and retry
// the same frame under OpenH264. Never depend on which GPU is installed in CI.
await check("stale",masks(6),cpu,0,{converted:7,uploads:1},{mode:"formats"});
if (process.argv.includes("--worker")) {
  assert.equal(process.platform,"win32");
  const vendor=process.argv.find(a=>a.startsWith("--backend="))?.split("=")[1]??"nvenc";
  const id={nvenc:1,qsv:2,amf:3}[vendor];
  const host=await inspect(out,"host",cpu);
  const client=await inspect(out,"client",cpu);
  assert.ok(id && host.masks[0]&(1<<id),"no verified encoder: "+vendor);
  const tx=masks(id);
  await check("upload",tx,client,id,{converted:7,uploads:7});
  await check("gpu",tx,client,id,{copies:7,native:7},{rounds:5});
  await check("gpu",tx,cpu,id,{copies:4,native:4,converted:3,uploads:3},{mode:"formats",relay:true});
  await check("reject",tx,cpu,id,{copies:1,readbacks:1,converted:7,uploads:7,fallbacks:1});
  await check("timeout",tx,undefined,id,{converted:7,uploads:7,fallbacks:1});
}
console.log("09B texture tests passed");
