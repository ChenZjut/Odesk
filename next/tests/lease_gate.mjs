// Keep TURN and the native SCTP channels up while the controller cannot
// renew. No simulated time or real user input. The source holds one mouse
// button until expiry, then the viewer must be able to make another click.
import assert from "node:assert/strict";
import {once} from "node:events";
import {createConnection,createServer} from "node:net";
import {resolve,join} from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {fixture} from "../tools/fixture.mjs";
import {authority} from "../tools/network.mjs";
import {connectID} from "../tools/connect.mjs";
import {rendezvous} from "../tools/rendezvous.mjs";
import {stream} from "../tools/screen.mjs";
import {startRelay} from "./relay.mjs";

const out=resolve(process.argv[2]),ip="127.0.0.1";
const binary=join(out,process.platform==="win32"?"screen_test.exe":"screen_test");
const [service,host,client]=await Promise.all(["site","host","viewer"].map(n=>fixture(n,out)));
const pub=({cert,pin})=>({cert,pin});
const record={mode:"id",id:"800000105",pin:service.pin,host:pub(host),client:pub(client),
  actor:"darwin",synthetic:true,screen:true};
const relay=await startRelay(out),controller=new AbortController();
let site,blocked=false,signal,change,done,tickets=0;
const proxy=createServer(socket=>{
  socket.on("error",()=>socket.destroy());
  if (blocked) return socket.destroy();
  signal=socket;
  const target=createConnection(site.port,ip);
  target.on("error",()=>socket.destroy()).once("close",()=>socket.destroy());
  socket.once("close",()=>target.destroy());
  socket.pipe(target).pipe(socket);
});
const trace=[[],[]],observed=[];
const seen=name=>trace.every(rows=>rows.some(r=>r.stage===name));
async function wait(label,ready,timeout=12000) {
  const end=performance.now()+timeout;
  while (!ready()) {
    if (performance.now()>=end) throw new Error("lease timeout: "+label);
    await sleep(25);
  }
}
try {
  site=await rendezvous(ip,service,[record],{turn:{udp:relay.ice.urls.slice(5).split("?")[0]},
    relayIPs:[ip],issue:()=>{ ++tickets; return relay.ice; }});
  proxy.listen(0,ip);
  await once(proxy,"listening");
  let results;
  done=Promise.allSettled([host,client].map((self,i)=>connectID({
    role:i?"client":"host",self,record,service:pub(service),binary,recovery:true,
    server:authority(i?proxy.address():site),signal:controller.signal,addresses:[],
    forceRelay:true,allow:["udp"],watch:fn=>{ if (i) change=fn; },onRoute:m=>trace[i].push(m)
  },ep=>{
    const handle=ep.manage;
    ep.manage=line=>{
      if (!line.startsWith("@hold-")) return handle(line);
      observed.push(line.slice(6));
      return true;
    };
    return stream(ep,"lease-hold");
  }))).then(r=>{results=r;});
  await wait("button held",()=>observed.includes("pressed") && seen("ready"));
  blocked=true;
  signal.destroy();
  await wait("both grants expired",()=>seen("quota-expired") && observed.includes("released") &&
    observed.includes("paused") && !site.quota().reservedBps,21000);
  await sleep(800);
  // Neither a heartbeat nor the still-open signaling leg can issue its own grant.
  assert.deepEqual([...observed].sort(),["paused","pressed","released"]);
  assert.equal(site.stats().active,1);
  blocked=false;
  change("changed",[]);
  await wait("post-renewal click",()=>results);
  for (const r of results) {
    if (r.status==="rejected") throw r.reason;
    assert.equal(r.value.frames,2);
    assert.equal(r.value.opens,r===results[0]?1:0);
  }
  assert.equal(observed.at(-1),"capture");
  assert.ok(trace[1].some(m=>m.stage==="relogged"));
  for (const events of trace) {
    const expired=events.findIndex(m=>m.stage==="quota-expired");
    assert.ok(events.slice(expired+1).some(m=>m.stage==="quota" && m.generation===1 && m.videoBps>0));
    assert.equal(events.filter(m=>m.stage==="ready").length,1);
    assert.ok(!events.some(m=>m.stage==="switched" || m.stage==="recovering"));
  }
  assert.equal(tickets,2);
  await wait("quota release",()=>!site.stats().active && !site.quota().reservedBps);
  console.log("08A live lease expiry, held-button release, suspended capture and same-generation renewal passed");
} catch (e) {
  console.error(observed,trace.map(t=>t.map(m=>m.stage)));
  throw e;
} finally {
  controller.abort();
  signal?.destroy();
  proxy.close();
  await site?.close();
  await done;
  await relay.close();
}
