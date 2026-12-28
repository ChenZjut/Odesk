// Three independent viewers, one enrolled synthetic desktop and one TURN pool.
// Compare native-applied leases with sampled capture targets, never inferred fps.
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
await assert.rejects(stream({state:"connected",role:"host"},"watch",{wall:true}),RangeError);
await assert.rejects(stream({state:"connected",role:"client"},"watch",{wall:"false"}),RangeError);
const [service,host,...clients]=await Promise.all(["office","desktop","first","second","wall"].map(n=>fixture(n,out)));
const pub=({cert,pin})=>({cert,pin});
const records=clients.map((client,i)=>({mode:"id",id:String(800000131+i),pin:service.pin,
  host:pub(host),client:pub(client),actor:"darwin",synthetic:true,screen:true,viewOnly:i!==0}));
const relay=await startRelay(out),cap=new ProcessBudget(pool);
const controller=new AbortController(),{signal}=controller;
const tasks=[],trace=clients.map(()=>[]),modes=["focus-a","focus-b","cadence"];
let site,begin,connected=0,peak=0;
const gate=new Promise(resolve=>{begin=resolve;});
const samples=(i,stage)=>trace[i].filter(m=>m.stage===stage);
async function start() {
  const deadline=performance.now()+25000;
  while (connected!==6) {
    if (performance.now()>deadline) throw new Error("10B connection timeout");
    await sleep(25,undefined,{signal});
  }
  begin();
}
try {
  site=await rendezvous(ip,service,records,{maxRelays:3,turn:{udp:relay.ice.urls.slice(5).split("?")[0]},
    relayIPs:[ip],issue:()=>relay.ice});
  for (const [i,record] of records.entries()) {
    for (const [j,self] of [host,clients[i]].entries()) {
      tasks.push(connectID({role:j?"client":"host",self,record,service:pub(service),server:authority(site),
        binary,recovery:true,signal,addresses:[],allow:["udp"],forceRelay:true,
        processBudget:j?undefined:cap,onRoute:m=>{
          if (!j) trace[i].push(m);
          if (m.stage==="quota") peak=Math.max(peak,site.quota().reservedBps);
        }
      },async ep=>{
        ++connected;
        await gate;
        signal.throwIfAborted();
        return stream(ep,j?modes[i]:"cadence",{wall:!!j && i===2});
      }));
    }
  }
  const results=await Promise.all([...tasks,start()]);
  for (const r of results.slice(0,6)) {
    assert.equal(r.lifecycle.reason,"stopped");
    assert.equal(r.changes,1);
    assert(r.frames>=4);
  }
  assert(peak>2100000 && peak<=pool);
  for (const i of [0,1,2]) {
    const curve=samples(i,"cadence");
    console.log("10B",i===2?"wall":modes[i],"target/capture/bps/presented",
      curve.map(m=>[m.target,m.capture,m.videoBps,m.presented].join("/")).join(" "));
    assert.equal(samples(i,"ready")[0].kind,"udp");
    assert(curve.length>=5);
    const transitions=samples(i,"attention").map(m=>m.tier).filter((v,k,a)=>v!==a[k-1]);
    assert.deepEqual(transitions,i===0?["active","background"]:i===1?["background","active"]:["wall"]);
    assert.equal(samples(i,"ready").length,1);
    assert(curve.every(m=>m.generation===1 && m.capture<=m.target && m.target<=m.budget));
    if (i===2) {
      assert(curve.every(m=>m.target<=2 && m.videoBps<=128000));
      assert(samples(i,"quota").some(m=>m.videoBps===128000));
    } else {
      const before=curve.slice(0,3),after=curve.slice(4,7);
      assert((i?before:after).some(m=>m.target===10 && m.videoBps<=480000));
      assert((i?after:before).some(m=>m.target>10 && m.videoBps>900000));
      const focus=curve.map(m=>m.target>10);
      assert.equal(focus.slice(1).filter((v,k)=>v!==focus[k]).length,1,"repeated tier reversal");
      assert(samples(i,"attention").some(m=>m.dpi===192));
      if (!i) for (const kind of ["scroll","drag","zoom","steady"])
        assert(samples(i,"attention").some(m=>m.motion===kind),kind);
      assert(samples(i,"quota").some(m=>m.budgetBps>1200000));
    }
  }
  for (let i=0;i<100 && site.quota().leases;++i) await sleep(25);
  assert.equal(site.quota().reservedBps,0);
  console.log("10B UDP TURN priority transfer, wall, DPI and release passed, peak reserved",peak);
} catch (error) {
  for (const events of trace) console.error(events.filter(m=>["attention","quota","ended"].includes(m.stage))
    .map(m=>[m.stage,m.tier,m.dpi,m.motion,m.videoBps,m.reason].filter(Boolean).join("/")).join(" "));
  throw error;
} finally {
  controller.abort();
  begin();
  await site?.close();
  await Promise.allSettled(tasks);
  await relay.close();
}
