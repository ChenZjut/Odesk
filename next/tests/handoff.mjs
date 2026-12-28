// Live transports and signatures, synthetic capture/input only. No public ICE servers.
import assert from "node:assert/strict";
import {resolve,join} from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {createServer,createConnection} from "node:net";
import {once} from "node:events";
import {mkdtemp,writeFile,rm,readdir} from "node:fs/promises";
import {Transfers} from "../tools/files.mjs";
import {fixture} from "../tools/fixture.mjs";
import {connectID,probe} from "../tools/connect.mjs";
import {authority} from "../tools/network.mjs";
import {rendezvous} from "../tools/rendezvous.mjs";
import {RouteMeter} from "../tools/meter.mjs";
import {stream} from "../tools/screen.mjs";
import {startRelay} from "./relay.mjs";
import {parallelIP} from "./parallel_ip.mjs";

const out=resolve(process.argv[2]),v4="127.0.0.1";
const binary=join(out,process.platform==="win32"?"screen_test.exe":"screen_test");
const [service,host,client]=await Promise.all(["service","host","client"].map(name=>fixture(name,out)));
const pub=({cert,pin})=>({cert,pin});
// Break just the client-to-directory TCP path, leaving the live SCTP pair
// and TLS identities untouched. Blocked reconnects fail before ServerHello.
async function gate(port) {
  const sockets=new Set();
  let blocked=false,denied=0;
  const listener=createServer(peer=>{
    peer.on("error",()=>peer.destroy());
    if (blocked) { ++denied; peer.destroy(); return; }
    const target=createConnection(port,v4);
    sockets.add(peer);
    peer.once("close",()=>{ sockets.delete(peer); target.destroy(); });
    target.on("error",()=>peer.destroy()).once("close",()=>peer.destroy());
    peer.pipe(target).pipe(peer);
  });
  listener.listen(0,v4);
  await once(listener,"listening");
  return {at:authority(listener.address()),count:()=>denied,block(value) {
    blocked=value;
    if (value) for (const s of sockets) s.destroy();
  },close() {
    for (const s of sockets) s.destroy();
    listener.close();
  }};
}
const record={mode:"id",id:"006000721",pin:service.pin,host:pub(host),client:pub(client),
  actor:"darwin",synthetic:true,screen:true};
const scenarios=process.argv.length>3?process.argv.slice(3):
  ["vpn","offline","upgrade","revoked","readonly","display","inflight","failed-upgrade","retry","fallback",
    "relay-repair","cancel","signal","twice","downgrade","reject","cancel-first"];
for (const name of scenarios) {
  const noPicture=name==="reject" || name==="cancel-first";
  const startsRelay=["upgrade","failed-upgrade","relay-repair","twice"].includes(name);
  const endsRelay=name==="fallback" || name==="relay-repair";
  const relay=startsRelay || name==="fallback"?await startRelay(out):null;
  const ip=name==="vpn"?await parallelIP(out,host,client):null;
  record.viewOnly=name==="readonly";
  let issued=0;
  // Keep one accounting day even if a slow outage test crosses midnight.
  // Actual session durations still use the real monotonic clock.
  const wall=Date.now();
  const meter=new RouteMeter(":memory:",{wall:()=>wall});
  const server=await rendezvous(v4,service,[record],relay ? {
    meter,turn:{udp:relay.ice.urls.slice(5).split("?")[0]},relayIPs:[v4],issue:()=>{ ++issued; return relay.ice; }
  }:{meter});
  const trace=[[],[]],events=[],pids=[],controller=new AbortController();
  const signalGate=name==="signal"?await gate(server.port):null;
  const start=performance.now();
  const options=[host,client].map((self,i)=>({role:i?"client":"host",self,record,service:pub(service),
    signal:controller.signal,binary,recovery:true,server:i && signalGate?signalGate.at:authority(server),
    addresses:startsRelay?[]:[v4],
    watch:change=>{events[i]=change;},onRoute:m=>{
      trace[i].push({...m,ms:Math.round(performance.now()-start)});
      if (name==="inflight" && !i && m.stage==="retrying") queueMicrotask(()=>server.revoke(record.id));
      if (process.env.ODESK_ROUTE_TRACE) console.log(i,m.stage,m.kind??"",m.generation??"",m.reason??"");
    }}));
  const folder=await mkdtemp(join(out,"handoff-"));
  const progress=[[],[]];
  const bytes=1024*1024;
  const files=["vpn","readonly","downgrade","revoked"].includes(name);
  if (files) await writeFile(join(folder,"source"),Buffer.alloc(bytes));
  const runs=Promise.allSettled(options.map((o,i)=>connectID(o,async ep=>{
    assert.equal(pids[i],undefined);
    pids[i]=ep.process.pid;
    const modes={display:"migrate-display",twice:"migrate-twice",downgrade:"migrate-view"};
    const transfers=files?new Transfers([i?{id:1,receive:join(folder,"sink"),limit:bytes}:
      {id:1,send:join(folder,"source")}],e=>progress[i].push(e)):undefined;
    return stream(ep,noPicture?name:modes[name]??"migrate",{audio:3,transfers});
  })));
  const waitFor=async(pred,ms=10000,allowEnded=false)=>{
    const deadline=performance.now()+ms;
    while (!pred()) {
      if (performance.now()>deadline || (!allowEnded && trace.every(t=>t.some(m=>m.stage==="ended"))))
        throw new Error("missing recovery event");
      await sleep(30);
    }
  };
  const counts=(stage,n)=>trace.every(t=>t.filter(m=>m.stage===stage).length===n);
  async function verifyMeter() {
    await waitFor(()=>server.stats().active===0,3000,true);
    const {today,by_kind}=meter.report();
    const admitted=Number(name!=="reject");
    const expected={sessions:admitted,closed:admitted,unknown:Number(name==="cancel-first"),
      initial_direct:Number(!noPicture && !startsRelay),initial_relay:Number(startsRelay),
      relay_to_direct:Number(name==="upgrade" || name==="twice"),
      fallbacks:Number(name==="fallback" || name==="twice")};
    for (const [key,value] of Object.entries(expected)) {
      assert.equal(today[key],value,name+" "+key);
      assert.equal(by_kind.pc.today[key],value,name+" pc "+key);
    }
    assert.equal(today.duration_ms,by_kind.pc.today.duration_ms);
    assert.ok(today.active_ms<=today.duration_ms);
    if (noPicture) assert.equal(today.active_ms,0);
    else assert.ok(today.active_ms>0);
    // 18 s with only signaling interrupted is active. A media pause is not.
    if (name==="signal") assert.ok(today.active_ms>=18000);
    if (name==="offline") assert.ok(today.duration_ms-today.active_ms>=17500);
  }
  try {
    if (noPicture) {
      const results=await runs;
      for (const result of results) {
        if (result.status==="rejected") throw result.reason;
        assert.equal(result.value.frames,0);
      }
      assert.ok(counts("ready",0));
      assert.equal(results[0].value.opens,Number(name==="cancel-first"));
      await verifyMeter();
      console.log("07C",name,"before first picture passed");
      continue;
    }
    await waitFor(()=>counts("ready",1));
    if (name==="vpn" || name==="revoked") await waitFor(()=>progress.every(p=>p.some(e=>e.offset>0)));
    await sleep(350);
    if (signalGate) {
      signalGate.block(true);
      await sleep(18000);
      assert.ok(signalGate.count()>=3 && signalGate.count()<=4);
      assert.ok(counts("recovering",0) && counts("ended",0) && counts("ready",1));
      signalGate.block(false);
      events[1]("changed",[v4]);
      await waitFor(()=>trace[1].some(m=>m.stage==="relogged"));
      assert.ok(counts("recovering",0) && counts("switched",0));
      events[0]("lost");
    } else if (name==="vpn") {
      await ip.check();
      events[1]("changed",[v4]);
      await waitFor(()=>trace[1].some(m=>m.stage==="relogged"));
      assert.ok(counts("ready",1) && counts("retrying",0));
      assert.equal(server.stats().active,1);
      events[0]("lost");
    } else if (name==="offline") {
      events[1]("offline");
      await sleep(18000);
      assert.ok(counts("retrying",0));
      events[1]("online",[v4]);
    } else if (name==="cancel") {
      events[0]("lost");
      events[0]("cancel");
    } else if (name==="relay-repair") {
      events[1]("lost");
    } else if (startsRelay) {
      assert.equal(server.stats().relays,1);
      if (name==="upgrade" || name==="twice") {
        events[0]("online",[v4]);
        events[1]("online",[v4]); // automatic direct probe after 5 s
      } else {
        events[1]("upgrade",[]);
        await waitFor(()=>counts("path-failed",1));
        assert.ok(trace.every(t=>t.some(m=>m.stage==="path-failed" && m.retained)));
        assert.equal(server.stats().relays,1);
        assert.ok(counts("released",0));
        events[0]("cancel");
      }
    } else if (name==="revoked") {
      events[1]("offline");
      await sleep(200);
      assert.ok(server.revoke(record.id));
      events[1]("online",[v4]);
      await assert.rejects(probe(options[1]),/revoked/);
    } else if (name==="readonly") {
      server.dropSignal(record.id,"host");
      await waitFor(()=>trace[0].some(m=>m.stage==="relogged"));
      events[0]("lost");
    } else if (name==="retry") {
      events[0]("lost",[]);
      await waitFor(()=>counts("path-failed",1));
      events[0]("online",[v4]);
    } else if (name==="fallback") events[0]("lost",[]);
    else events[0]("lost");
    const began=performance.now();
    const terminal=["revoked","display","inflight","failed-upgrade","cancel"].includes(name);
    if (!terminal) {
      await waitFor(()=>counts("ready",2));
      assert.ok(performance.now()-began<=10000);
      assert.equal(server.stats().relays,endsRelay?1:0);
      await ip?.check();
      if (name==="twice") {
        await sleep(350);
        events[1]("lost",[]);
        await waitFor(()=>counts("ready",3));
        assert.equal(server.stats().relays,1);
      }
    }
    await waitFor(()=>counts("ended",1),6000);
    const results=await runs;
    for (const [i,result] of results.entries()) {
      if (result.status==="rejected") throw result.reason;
      const {lifecycle}=result.value;
      assert.equal(lifecycle.pid,pids[i]);
      if (files) {
        const events=progress[i];
        if (name==="readonly" || name==="downgrade") assert.deepEqual(events.map(e=>e.state),["cancelled"]);
        else {
          const before=events.filter(e=>e.generation===1).at(-1)?.offset;
          assert(before>0 && before<bytes);
          if (name==="vpn") {
            const resume=events.find(e=>e.generation===2 && e.state===(i?"receiving":"sending"));
            assert(resume && resume.offset>=before && events.at(-1).offset>before);
          } else assert(!events.some(e=>e.generation===2));
        }
        assert.deepEqual(await readdir(folder),["source"]);
      }
      const sound=result.value.sound;
      if (record.viewOnly || name==="downgrade") assert.equal(sound.sent+sound.played,0);
      else if (!terminal) assert.equal(sound.generation,name==="twice"?3:2,name+" restored audio");
      const ready=trace[i].filter(m=>m.stage==="ready");
      assert.equal(trace[i].filter(m=>m.stage==="connected").length,1);
      if (terminal) {
        assert.equal(ready.length,1);
        assert.equal(result.value.frames,1);
        if (name==="display") {
          assert.equal(result.value.opens,i?0:2);
          // Capture may reject the display before the switch ACK reaches JS.
          assert.ok(counts("retrying",1));
        } else {
          assert.ok(counts("switched",0));
          if (name==="revoked") assert.ok(counts("retrying",0));
        }
        continue;
      }
      const [a,b]=ready;
      assert.deepEqual([a.generation,b.generation,a.route,b.route],[1,2,1,2]);
      for (const k of ["session","permission","display","access"]) assert.equal(a[k],b[k]);
      assert.equal(b.kind,endsRelay?"udp":"direct");
      if (endsRelay) assert.equal(b.budgetBps,2200000);
      if (name==="retry") assert.ok(counts("retrying",2));
      assert.equal(b.access,record.viewOnly || name==="downgrade"?1:2);
      if (name==="twice") {
        assert.deepEqual(ready.map(m=>m.kind),["udp","direct","udp"]);
        assert.deepEqual(ready.map(m=>m.generation),[1,2,3]);
        assert.deepEqual(ready.map(m=>m.route),[1,2,3]);
        for (const k of ["session","permission","display","access"]) assert.equal(a[k],ready[2][k]);
        assert.equal(ready[2].budgetBps,2200000);
      }
      assert.equal(lifecycle.reason,"stopped");
      assert.ok(result.value.frames>=2);
      if (startsRelay) {
        assert.equal(a.kind,"udp");
        assert.equal(a.budgetBps,2200000);
        const releases=name==="twice"?[1,3]:endsRelay?[1,2]:[1];
        assert.deepEqual(trace[i].filter(m=>m.stage==="released").map(m=>m.route),releases);
      }
    }
    if (relay) {
      assert.equal(issued,["relay-repair","twice"].includes(name)?4:2);
      assert.equal(relay.stats().dropped,0);
    }
    await verifyMeter();
    console.log("07B/C",name,trace[1].map(m=>m.stage+"@"+m.ms).join(" "));
  } catch (e) {
    console.error(name,trace);
    throw e;
  } finally {
    controller.abort();
    signalGate?.close();
    await ip?.close();
    await server.close();
    await runs;
    await rm(folder,{recursive:true,force:true});
    meter.close();
    await relay?.close();
  }
}
