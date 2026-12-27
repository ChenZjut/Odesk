// Short live counterpart of B04. The same enrolled host runs two workers
// with independent synthetic sources. Shared capture is tested separately.
import assert from "node:assert/strict";
import {join,resolve} from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {fixture} from "../tools/fixture.mjs";
import {connectID} from "../tools/connect.mjs";
import {authority} from "../tools/network.mjs";
import {rendezvous} from "../tools/rendezvous.mjs";
import {stream} from "../tools/screen.mjs";
import {ProcessBudget} from "../tools/traffic.mjs";
import {startRelay} from "./relay.mjs";

const out=resolve(process.argv[2]),ip="127.0.0.1",pool=2200000;
const binary=join(out,process.platform==="win32"?"screen_test.exe":"screen_test");
for (const bad of [0,61,1.5,null,"60"]) {
  for (const name of ["requestedFps","deviceFps"])
    await assert.rejects(stream({state:"connected"},"watch",{[name]:bad}),RangeError);
}
const [service,host,...clients]=await Promise.all(["site","desktop","local","remote"].map(n=>fixture(n,out)));
const pub=({cert,pin})=>({cert,pin});
const records=clients.map((client,i)=>({mode:"id",id:String(800000121+i),pin:service.pin,
  host:pub(host),client:pub(client),actor:"darwin",synthetic:true,screen:true,viewOnly:true}));
const relay=await startRelay(out),cap=new ProcessBudget(pool);
const burst={...records[1],id:"800000123",viewOnly:false};
const controller=new AbortController(),{signal}=controller;
const trace=[[],[],[],[]],tasks=[];
let site,begin,connected=0;
const gate=new Promise(resolve=>{begin=resolve;});

async function wait(label,test,timeout=4000) {
  const end=performance.now()+timeout;
  while (!test()) {
    if (performance.now()>=end) throw new Error("08B timeout: "+label);
    await sleep(25,undefined,{signal});
  }
}

async function limitRelay() {
  await wait("four workers",()=>connected===4,20000);
  begin();
  await wait("both screens presented",()=>trace.every(rows=>rows.some(m=>m.stage==="ready")),12000);
  assert.equal(site.stats().active,2);
  assert.equal(site.stats().relays,1);
  assert.equal(site.quota().reservedBps,pool);
  const quota=()=>trace[2].findLast(m=>m.stage==="quota");
  await wait("full lease",()=>quota()?.videoBps===1760000);
  // Change only the relay sender's local allowance. The node retains its
  // original reservation and both peers keep the same authenticated path.
  await sleep(800,undefined,{signal});
  cap.setCapacity(1000000);
  await wait("native shrink",()=>quota()?.videoBps===800000);
  assert.equal(quota().budgetBps,pool);
  await sleep(1500,undefined,{signal});
  cap.setCapacity(pool);
  await wait("native recovery",()=>quota()?.videoBps===1760000);
  assert.ok(trace.every(rows=>!rows.some(m=>m.stage==="ended")));
}

function check(kind,sent,received) {
  const stats=sent.cadence,peak=kind==="direct"?60:30;
  console.log("08B",kind,stats,"viewer presentations",received.frames);
  for (const worker of [sent,received]) {
    assert.equal(worker.lifecycle.reason,"stopped");
    assert.equal(worker.lifecycle.requests,0);
    assert.equal(worker.changes,1);
  }
  assert.equal(sent.opens,1);
  assert.equal(stats.requested,60);
  assert.equal(stats.negotiated,peak);
  assert.equal(stats.target,peak);
  assert.equal(stats.capture,peak);
  assert.equal(stats.minimumBudgetTarget,kind==="direct"?60:20);
  assert.equal(stats.finalBudgetTarget,peak);
  assert.ok(stats.minimumTarget>0 && stats.minimumTarget<=stats.minimumBudgetTarget);
  // The viewer validates distinct markers before and after two seconds of
  // actual idle acquisition. Do not require a particular CI machine's fps.
  assert.ok(stats.elapsed>=8000 && stats.idle>=2);
  assert.ok(stats.acquired>=stats.encoded && stats.encoded>=received.frames);
  assert.equal(stats.presented,sent.frames);
  assert.ok(sent.frames>=4 && received.frames>=sent.frames && received.frames<=sent.frames+1);
}

try {
  site=await rendezvous(ip,service,[...records,burst],{turn:{udp:relay.ice.urls.slice(5).split("?")[0]},
    relayIPs:[ip],issue:()=>relay.ice});
  for (const [i,record] of records.entries()) {
    for (const [j,self] of [host,clients[i]].entries()) {
      tasks.push(connectID({role:j?"client":"host",self,record,service:pub(service),server:authority(site),
        binary,recovery:true,signal,addresses:i?[]:[ip],allow:i?["udp"]:[],forceRelay:!!i,
        processBudget:i && !j?cap:undefined,onRoute:m=>trace[2*i+j].push(m)
      },async ep=>{
        ++connected;
        await gate;
        signal.throwIfAborted();
        return stream(ep,"cadence",i && j ? {requestedFps:60,deviceFps:30} : {});
      }));
    }
  }
  const [a,b,c,d]=await Promise.all([...tasks,limitRelay()]);
  check("direct",a,b);
  check("udp",c,d);
  for (const [i,events] of trace.entries()) {
    const ready=events.filter(m=>m.stage==="ready");
    assert.equal(ready.length,1);
    assert.equal(ready[0].kind,i<2?"direct":"udp");
    assert.equal(events.some(m=>m.stage==="quota"),i>=2);
    if (!(i%2)) {
      const samples=events.filter(m=>m.stage==="cadence");
      const queue=events.filter(m=>m.stage==="queue");
      assert.ok(queue.length>=4);
      for (const q of queue) {
        assert.equal(q.loss,null);
        assert.equal(q.generation,1);
        assert.ok(q.inFlight<=q.peakFrames && q.peakFrames<=4 && q.peakBytes<=65536);
      }
      if (i===2) assert.ok(queue.some(q=>q.peakFrames>=2));
      assert.ok(samples.length>=4);
      const ceiling=i===0?60:30;
      console.log("08B",i===0?"direct":"udp","budget/target/poll/acquired/encoded/ACKs per window",
        samples.map(s=>[s.budget,s.target,s.capture,s.acquired,s.encoded,s.presented].join("/")).join(" "));
      for (const s of samples) {
        assert.equal(s.generation,1);
        assert.equal(s.requested,60);
        assert.equal(s.negotiated,ceiling);
        assert.ok(s.elapsedMs>=1000 && s.source===60 && s.device===60);
        assert.ok(s.capture<=s.target && s.target<=s.budget && s.budget<=ceiling);
        assert.ok(s.encoded>=0 && s.acquired>=0 && s.presented>=0);
        if (i===0) assert.equal(s.budget,60);
      }
      assert.ok(samples.some(s=>s.presented>0) && samples.some(s=>s.capture<=10));
      if (i===2) assert.ok(samples.some(s=>s.budget===20));
      assert.equal(samples.at(-1).budget,ceiling);
    }
    assert.ok(!events.some(m=>["recovering","switched","quota-expired"].includes(m.stage)));
  }
  assert.equal(cap.size,0);
  await wait("release",()=>!site.stats().active && !site.stats().pending &&
    !site.stats().relays && !site.quota().reservedBps && !site.quota().leases);
  const stats=relay.stats();
  assert.equal(stats.flows,2);
  console.log("08B simultaneous direct + UDP TURN, local 2.2→1→2.2 Mbps, idle/resume passed",stats);
  const pair=[host,clients[1]].map((self,j)=>connectID({
    role:j?"client":"host",self,record:burst,service:pub(service),server:authority(site),
    binary,recovery:true,signal,addresses:[],allow:["udp"],forceRelay:true
  },ep=>stream(ep,"burst")));
  tasks.push(...pair);
  const [sender,viewer]=await Promise.all(pair);
  assert.equal(sender.frames,2);
  assert.equal(viewer.frames,2);
  assert.equal(sender.keys,2);
  assert.ok(sender.packets>5);
  await wait("burst release",()=>!site.quota().leases && !site.stats().active);
  console.log("08C UDP TURN keyframe, pointer, Ctrl and drag release passed",sender.packets);
} catch (error) {
  console.error(trace.map(rows=>rows.map(m=>[m.stage,m.kind,m.videoBps,m.reason].filter(Boolean).join("/"))));
  throw error;
} finally {
  controller.abort();
  begin();
  await site?.close();
  await Promise.allSettled(tasks);
  await relay.close();
}
