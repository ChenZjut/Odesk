import assert from "node:assert/strict";
import {createSocket} from "node:dgram";
import {once} from "node:events";
import {resolve,join} from "node:path";
import {fixture} from "../tools/fixture.mjs";
import {stream} from "../tools/screen.mjs";
import {rendezvous} from "../tools/rendezvous.mjs";
import {connectID,probe} from "../tools/connect.mjs";
import {authority} from "../tools/network.mjs";
import {startRelay} from "./relay.mjs";
import {mapping} from "./mapping.mjs";
import {streamTurn,proxy} from "./streams.mjs";

const out = resolve(process.argv[2]);
const v4 = "127.0.0.1", v6 = "::1";
const binary = join(out,process.platform === "win32" ? "screen_test.exe":"screen_test");
const host = await fixture("device",out),client = await fixture("viewer",out);
const service = await fixture("service",out);
const pub = ({pin,cert}) => ({pin,cert});
const record = {id:"003123456",mode:"id",pin:service.pin,actor:"darwin",screen:true,
                host:pub(host),client:pub(client)};
async function exercise(deployment,options,expected,mode="control",ports) {
  const second = {...record,id:"003123457"};
  const site = await rendezvous(v4,service,[record,second],deployment);
  ports?.add(site.port);
  try {
    const traces = [[],[]];
    const pair = [host,client].map((self,i)=>({binary,record,self,role:i?"client":"host",
      service:pub(service),server:authority(site),addresses:[v4],onRoute:m=>traces[i].push(m),...options}));
    await probe(pair[1]);
    const results = await Promise.allSettled(pair.map(p => connectID(p,async(ep,detail)=>{
      assert.equal(detail.kind,expected);
      assert.equal(detail.peerTransport,"udp");
      assert.equal(site.stats().relays,expected==="direct" ? 0:1);
      if (expected==="udp" && options.forceRelay && p.role==="client") {
        const blocked=await Promise.allSettled(pair.map(o=>connectID({...o,record:second},
          ()=>assert.fail("second relay admitted"))));
        for (const item of blocked) assert.match(item.reason.message,/relay-busy/);
      }
      return stream(ep,mode);
    })));
    for (const result of results) if (result.status==="rejected") {
      console.error(traces);
      throw result.reason;
    }
    for (const {value} of results) {
      assert.equal(value.frames,mode==="reject" ? 0:7);
      if (mode==="reject") assert.equal(value.packets+value.opens+value.keys,0);
    }
    for (const trace of traces) assert.equal(trace.filter(t=>t.stage==="connected").length,1);
    console.log(expected,mode,traces[0].map(t=>[t.kind,t.family,t.stage,t.local,t.remote].filter(Boolean).join("/")));
    return traces;
  } finally { await site.close(); }
}
await exercise({},{},"direct");
await exercise({},{addresses:[v6]},"direct");
const silent=createSocket("udp6");
silent.bind(0,v6);
await once(silent,"listening");
try {
  const traces=await exercise({stun:{6:"[::1]:"+silent.address().port},mappedOnly:true},
    {addresses:[v6,v4]},"direct");
  for (const trace of traces) assert.deepEqual(trace.filter(t=>t.stage==="trying").map(t=>t.family),[6,4]);
} finally { silent.close(); }
const relay = await startRelay(out);
try {
  let tickets=0;
  const deployment = {turn:{udp:relay.ice.urls.split("?")[0].slice(5)},relayIPs:[v4],
    issue:()=>{ ++tickets; return relay.ice; }};
  await exercise(deployment,{addresses:[v6,v4]},"direct","reject");
  assert.equal(tickets,0);
  await exercise(deployment,{forceRelay:true},"udp");
  for (const blocked of [false,true]) {
    const nat = await mapping(blocked);
    try {
      const traces = await exercise({...deployment,stun:nat.stun,mappedOnly:true},
        {directWait:1000},blocked ? "udp":"direct");
      assert.ok(nat.traffic()>0);
      for (const trace of traces) assert.deepEqual(trace.filter(t=>t.stage==="trying").map(t=>t.kind),
        blocked ? ["direct","udp"]:["direct"]);
    } finally { nat.close(); }
  }
  const tls = await fixture("localhost",out);
  for (const kind of ["tcp","tls"]) {
    const stream = await streamTurn(Number(deployment.turn.udp.split(":")[1]),kind==="tls"?tls:undefined);
    const ports = new Set([stream.port]);
    const gateway = await proxy(kind==="tcp"?"http":"socks5",ports);
    try {
      const traces = await exercise({...deployment,turn:{...deployment.turn,[kind]:stream.at}},
        {proxy:gateway.config,turnCA:tls.cert},kind,"control",ports);
      assert.equal(gateway.accepted(),5);
      assert.ok(traces.every(t=>t.length===2));
    } finally { await gateway.close(); await stream.close(); }
  }
  assert.equal(tickets,8);
  console.log(relay.stats());
} finally { await relay.close(); }
