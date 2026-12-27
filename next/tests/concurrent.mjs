// Managed desktop pairs share one TURN process, one egress queue and one
// signaling service. Synthetic screens render one picture per generation.
import assert from "node:assert/strict";
import {join,resolve} from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {fixture} from "../tools/fixture.mjs";
import {connectID} from "../tools/connect.mjs";
import {authority} from "../tools/network.mjs";
import {rendezvous} from "../tools/rendezvous.mjs";
import {stream} from "../tools/screen.mjs";
import {startRelay} from "./relay.mjs";

const out=resolve(process.argv[2]),ip="127.0.0.1",pool=2200000;
const binary=join(out,process.platform==="win32"?"screen_test.exe":"screen_test");
const pub=({cert,pin})=>({cert,pin});
const [service,client,...hosts]=await Promise.all(["site","viewer","a","b","c","d"].map(n=>fixture(n,out)));
const records=hosts.map((host,i)=>({mode:"id",id:String(800000101+i),pin:service.pin,
  host:pub(host),client:pub(client),actor:"darwin",synthetic:true,screen:true}));

async function exercise(repair) {
  const relay=await startRelay(out),controller=new AbortController(),pairs=[];
  let server,tickets=0;
  function start(index) {
    const trace=[[],[]],change=[],pids=[],record=records[index];
    const pair={trace,change,pids,record,quota:()=>trace[0].findLast(m=>m.stage==="quota")};
    pairs.push(pair);
    pair.done=Promise.allSettled([hosts[index],client].map((self,i)=>connectID({
      role:i?"client":"host",self,record,service:pub(service),server:authority(server),
      signal:controller.signal,binary,recovery:true,addresses:[],forceRelay:true,allow:["udp"],
      watch:fn=>{change[i]=fn;},onRoute:m=>{
        trace[i].push(m);
        if (process.env.ODESK_ROUTE_TRACE) console.log(index,i,m.stage,m.generation,m.version,m.budgetBps);
      }
    },ep=>{
      assert.equal(pids[i],undefined,"recovery started a new endpoint");
      pids[i]=ep.process.pid;
      return stream(ep,"migrate");
    }))).then(results=>pair.results=results);
    return pair;
  }
  async function wait(label,predicate,timeout=22000) {
    const until=performance.now()+timeout;
    for (;;) {
      const {reservedBps,capacityBps}=server.quota();
      assert.equal(capacityBps,pool);
      assert.ok(Number.isSafeInteger(reservedBps) && reservedBps>=0 && reservedBps<=pool,label);
      for (const pair of pairs) for (const r of pair.results??[]) if (r.status==="rejected") throw r.reason;
      if (predicate()) return;
      if (performance.now()>=until) throw new Error("08A timeout: "+label);
      await sleep(25);
    }
  }
  async function balanced(...active) {
    const n=active.length,gross=pool/n;
    await wait(n+" active shares",()=>server.stats().relays===n && server.stats().active===n &&
      server.quota().leases===n && server.quota().reservedBps===pool &&
      active.every(p=>p.trace.every(t=>t.some(m=>m.stage==="ready") && !t.some(m=>m.stage==="ended")) &&
        p.quota()?.budgetBps===gross));
    for (const p of active) {
      const grant=p.quota();
      assert.equal(grant.generation,1);
      assert.ok(Number.isSafeInteger(grant.version) && grant.version>0);
      assert.equal(grant.videoBps,Math.floor(gross*4/5));
      assert.ok(p.trace.every(t=>t.find(m=>m.stage==="ready").kind==="udp"));
    }
    assert.equal(new Set(active.flatMap(p=>p.pids)).size,n*2);
    console.log("08A",n,"live pairs",gross,"bps each",active.map(p=>p.quota().videoBps),"video bps");
  }
  async function finished(pair,frames=1) {
    await wait("released endpoints",()=>pair.results);
    for (const [i,r] of pair.results.entries()) {
      if (r.status==="rejected") throw r.reason;
      assert.equal(r.value.lifecycle.pid,pair.pids[i]);
      assert.equal(r.value.frames,frames);
      if (frames===2) assert.equal(r.value.lifecycle.reason,"stopped");
      const events=pair.trace[i];
      for (const stage of ["connected","ended"]) assert.equal(events.filter(m=>m.stage===stage).length,1);
      assert.equal(events.filter(m=>m.stage==="ready").length,frames);
    }
  }
  try {
    server=await rendezvous(ip,service,records,{maxRelays:4,
      turn:{udp:relay.ice.urls.slice(5).split("?")[0]},relayIPs:[ip],issue:()=>{ ++tickets; return relay.ice; }});
    const a=start(0);
    await balanced(a);
    const b=start(1);
    await balanced(a,b);
    if (!repair) {
      const c=start(2),d=start(3);
      await balanced(a,b,c,d);
      assert.equal(relay.stats().flows,8);
      // A signaling login keeps S, G and the media path. Check the next
      // acknowledged grant on every host, not just the server's target.
      const versions=pairs.map(p=>p.quota().version);
      server.dropSignal(a.record.id,"host");
      await wait("signaling restored",()=>a.trace[0].some(m=>m.stage==="relogged"),5000);
      await wait("all leases renewed",()=>pairs.every((p,i)=>p.quota().version>versions[i]),9000);
      assert.ok(a.trace.every(t=>!t.some(m=>m.stage==="switched" || m.stage==="recovering")));
      await balanced(a,b,c,d);
      assert.equal(tickets,8);
      assert.ok(server.revoke(c.record.id));
      d.change[1]("cancel");
      await Promise.all([finished(c),finished(d)]);
      assert.ok(c.trace[0].some(m=>m.stage==="ended" && m.reason==="revoked"));
      await balanced(a,b);
      b.change[0]("cancel");
      await finished(b);
    } else {
      // A fresh TURN fixture leaves room for the two replacement allocations.
      // Force TURN again after a transport loss while the other pair stays up.
      await sleep(350);
      b.change[1]("offline");
      await wait("media paused",()=>b.trace.every(t=>t.some(m=>m.stage==="recovering")));
      b.change[1]("online",[]);
      await finished(b,2);
      const next=b.trace[0].find(m=>m.stage==="quota" && m.generation===2 && m.budgetBps===pool/2);
      assert.equal(next?.videoBps,pool*2/5);
      for (const t of b.trace) {
        const ready=t.filter(m=>m.stage==="ready");
        assert.deepEqual(ready.map(m=>m.generation),[1,2]);
        assert.deepEqual(ready.map(m=>m.kind),["udp","udp"]);
        for (const field of ["session","permission","display","access"]) assert.equal(ready[0][field],ready[1][field]);
      }
      assert.equal(tickets,6);
    }
    await balanced(a);
    a.change[1]("cancel");
    await finished(a);
    await wait("all shares reclaimed",()=>!server.stats().relays && !server.stats().active &&
      !server.stats().pending && !server.quota().leases && !server.quota().reservedBps);
    const stats=relay.stats();
    assert.equal(stats.budget,pool);
    assert.equal(stats.dropped,0);
    console.log("08A",repair?"same-session relay repair":"relogin, renew, revoke and cancel","passed",stats);
  } catch (err) {
    console.error("08A",server?.stats(),server?.quota(),pairs.map(p=>p.trace.map(t=>t.map(m=>
      [m.stage,m.generation,m.version,m.budgetBps,m.reason].filter(x=>x!==undefined).join("/")).join(" "))));
    throw err;
  } finally {
    controller.abort();
    await server?.close();
    await Promise.all(pairs.map(p=>p.done));
    await relay.close();
  }
}

await exercise(false);
await exercise(true);

// A device cap must affect the native direct path as well, without acquiring
// a relay reservation or waiting for a node lease.
{
  const site=await rendezvous(ip,service,records,{maxRelays:0});
  try {
    const results=await Promise.all([hosts[0],client].map(async(self,i)=>{
      const events=[];
      const result=await connectID({role:i?"client":"host",record:records[0],service:pub(service),
        server:authority(site),binary,recovery:true,addresses:[ip],self,deviceBps:600000,
        onRoute:m=>events.push(m)},ep=>stream(ep,"control"));
      assert.equal(events.find(m=>m.stage==="local-budget")?.videoBps,480000);
      assert.ok(!events.some(m=>m.stage==="quota"));
      return result;
    }));
    assert(results.every(r=>r.frames===7));
    assert.equal(site.quota().leases,0);
    console.log("08A direct local device cap without node grant passed");
  } finally { await site.close(); }
}
