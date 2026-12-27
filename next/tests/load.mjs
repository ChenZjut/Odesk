// One controlled session. A separate process samples only the loopback relay.
import {resolve,join} from "node:path";
import assert from "node:assert/strict";
import {pair} from "../tools/screen.mjs";
import {startRelay} from "./relay.mjs";

const out = resolve(process.argv[2]);
const binary = join(out,process.platform === "win32" ? "screen_test.exe" : "screen_test");
const relay = await startRelay(out);
console.log(relay.pid);
const start = performance.now();
let prev = start, last = 0;
const samples = [];
const timer = setInterval(()=>{
  if (performance.now()-start < 3000) return;
  const now = performance.now();
  const {bytes} = relay.stats();
  if (last) samples.push({ms:Math.round(now-prev),bytes:bytes-last});
  prev = now;
  last = bytes;
},1000);
try {
  await pair(out,binary,[["bench-load",true,true]],(_,host,viewer,time)=>{
    for (const e of [host,viewer]) {
      assert.equal(e.probe.received,1400);
      assert.equal(e.probe.acknowledged,1400);
      assert.equal(e.probe.done,1);
      assert.equal(e.lifecycle.reason,"cancelled");
    }
    assert.ok(samples.length>=60 && samples.slice(0,60).every(s=>s.bytes>0));
    const window = samples.slice(0,60);
    const bps = Math.round(window.reduce((n,s)=>n+s.bytes,0)*8000/window.reduce((n,s)=>n+s.ms,0));
    const stats = relay.stats();
    assert.ok(bps < stats.budget*1.01);
    console.log(JSON.stringify({time,stats,samples:window,bps,bytesEach:4096*1400}));
  },{route:async()=>relay.uri});
} finally {
  clearInterval(timer);
  await relay.close();
}
