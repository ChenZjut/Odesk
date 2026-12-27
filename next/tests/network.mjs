import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {PassThrough} from "node:stream";
import {join,resolve} from "node:path";
import {mkdirSync,mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {setTimeout as sleep} from "node:timers/promises";
import {fixture} from "../tools/fixture.mjs";
import {Endpoint,connectByIP,bindLAN} from "../tools/path.mjs";
import {target,authority,iceLine,NetworkSettings,readProxyReply} from "../tools/network.mjs";
import {policy,routes,description,selected} from "../tools/routes.mjs";
import {publish,nearby} from "../tools/nearby.mjs";
import {frame,packets,turnTicket,turnLink} from "../tools/turn-link.mjs";
import {rendezvous} from "../tools/rendezvous.mjs";
import {connectID,probe} from "../tools/connect.mjs";
import {launch} from "../tools/route.mjs";
import {proxy,streamTurn} from "./streams.mjs";

const out=resolve(process.argv[2]),v4="127.0.0.1",v6="::1";
const binary=join(out,process.platform==="win32"?"endpoint.exe":"endpoint");
// Deterministic fragmentation independent of platform TCP coalescing. Bound
// listener churn so a nextTick loop fails this test instead of hanging CI.
{
  const reply=new PassThrough();
  let reads=0;
  reply.on("newListener",name=>{
    if (name==="readable") assert.ok(++reads<16,"proxy read made no progress");
  });
  reply.write(Buffer.from([5]));
  setImmediate(()=>reply.end(Buffer.from([2,22,3,3])));
  assert.deepEqual(await readProxyReply(reply,2),Buffer.from([5,2]));
  assert.deepEqual(reply.read(),Buffer.from([22,3,3]));
  const short=new PassThrough();
  short.end(Buffer.from([5]));
  await assert.rejects(readProxyReply(short,2),/proxy-closed/);
}
for (const [name,expected] of [[" EXAMPLE.org. ","example.org:52888"],["[::1]:3","[::1]:3"],
  ["2001:0db8::1","[2001:db8::1]:52888"],[v4,v4+":52888"]])
  assert.equal(authority(target(name)),expected);
for (const bad of ["","http://a","a:","a:0","a:65536","a:not-port","::","[::1]8","0.0.0.0","255.1.2.3",
  "[localhost]","::ffff:127.0.0.1","fe80::1%eth0","[::1]:123456","a@b","1.2.3","127.1","0x7f000001",
  "1.1.1.01","bad..host","-bad","bad-","abc\r\nx"]) assert.throws(()=>target(bad),/invalid/);
for (const range of [[1,2],[0,30000],[45000,44000],[35000,65536],[35000]])
  assert.throws(()=>iceLine(range));
assert.throws(()=>policy({network:"ip"}),/id-disabled/);
assert.throws(()=>policy({proxy:{},allow:["udp"]}),/no-permitted-route/);
const dual=policy({addresses:[v4,v6]});
const deployment={turn:{udp:"a",tcp:"b",tls:"c"}};
assert.deepEqual(routes([dual,dual],deployment).map(r=>r.family??r.kind),[6,4,"udp","tcp","tls"]);
assert.deepEqual(routes([dual,policy({proxy:{}})],deployment).map(r=>r.kind),["tcp","tls"]);
assert.equal(selected("selected host relay","udp"),false);
const sdp=type=>Buffer.from("a=fingerprint:dummy\r\na=candidate:1 1 UDP 1 127.0.0.1 6000 typ "+type+"\r\n").toString("hex");
assert.throws(()=>description(sdp("host"),{kind:"udp",relayIPs:[v4]},1),/candidate-policy/);
assert.throws(()=>description(sdp("relay"),{kind:"udp",relayIPs:[v6]},1),/candidate-policy/);
assert.throws(()=>description(sdp("srflx"),{kind:"direct",bind:[v4,v4]},0),/candidate-policy/);
const samples=[Buffer.from([64,1,0,1,7]),Buffer.alloc(20),Buffer.from([64,2,0,3,4,5,6])];
const raw=Buffer.concat(samples.map(frame)),decoded=[];
const feed=packets(d=>decoded.push(d));
for (const byte of raw) feed(Buffer.from([byte]));
feed(raw);
assert.deepEqual(decoded,[...samples,...samples]);
assert.throws(()=>feed(Buffer.from([255,255,0,1])));
assert.throws(()=>frame(Buffer.from([64,1,0,7,0])));
const secret=randomBytes(32).toString("hex");
const ticket=turnTicket(secret,1000);
assert.match(ticket.username,/^601:/);
assert.notEqual(ticket.username,turnTicket(secret,1000).username);
assert.ok(!JSON.stringify(ticket).includes(secret));
assert.throws(()=>turnTicket(""));
await assert.rejects(turnLink("udp",v4,ticket,{proxy:{}}),/proxy-udp/);

const unknown={network:"both",address:v4,permitted:()=>false,publish:true,find:true};
await assert.rejects(nearby(unknown),/disabled/);
assert.equal(await publish(unknown,52888),undefined);
const trusted={...unknown,permitted:()=>true};
assert.equal(await publish({...trusted,publish:false},52888),undefined);
await assert.rejects(nearby({...trusted,network:"id"}));
const leave=new AbortController();
const ad=await publish({...trusted,signal:leave.signal},52888);
try {
  const hints=await nearby(trusted);
  assert.deepEqual(hints,[{address:v4,port:52888}]);
  leave.abort();
  assert.equal((await nearby(trusted)).length,0);
} finally { ad.close(); }

const service=await fixture("server",out),host=await fixture("host",out),client=await fixture("client",out);
const pub=({cert,pin})=>({cert,pin});
const r={mode:"id",id:"009000123",actor:"darwin",pin:service.pin,host:pub(host),client:pub(client)};
const site=await rendezvous([v4,v6],service,[r]);
const opts={self:client,role:"client",server:authority(site),service:pub(service),record:r,addresses:[v4],binary};
const source={...opts,self:host,role:"host"};
const forbidden=()=>assert.fail("unexpected Join");
const active=new NetworkSettings();
const capped=await rendezvous(v4,service,[r],{maxRelays:0,turn:{udp:v4},relayIPs:[v4],secret});
try {
  const blocked = await Promise.allSettled([opts,source].map(o=>
    connectID({...o,server:authority(capped),forceRelay:true},forbidden)));
  for (const item of blocked) assert.match(item.reason.message,/relay-busy/);
  assert.equal(capped.stats().relays,0);
} finally { await capped.close(); }
const folder=mkdtempSync(join(out,"profile-"));
try {
  await active.apply({network:"both",server:opts.server},()=>probe(opts));
  await probe({...opts,server:"[::1]:"+site.port});
  await probe({...opts,server:"localhost:"+site.port});
  await assert.rejects(probe({...opts,record:{...r,id:"100123456"}}),/identity/);
  await assert.rejects(probe({...opts,record:{...r,viewOnly:true}}),/identity/);
  await assert.rejects(probe({...opts,service:pub(host)}),/identity/);
  await assert.rejects(connectID({...opts,network:"ip"},forbidden),/id-disabled/);
  const other=await fixture("other",out);
  await assert.rejects(probe({...opts,service:pub(other),record:{...r,pin:other.pin}}),/tls-identity/);
  for (const type of ["http","socks5"]) {
    const gw=await proxy(type,new Set([site.port]));
    try {
      const proxy={...gw.config,password:"oops"};
      await assert.rejects(active.apply({network:"id",server:opts.server,proxy},()=>probe({...opts,proxy})),/proxy-auth/);
      assert.equal(active.current.network,"both");
      assert.equal(gw.accepted(),0);
    } finally { await gw.close(); }
  }
  const wrong=await streamTurn(site.port,other);
  try { await assert.rejects(turnLink("tls",wrong.at,ticket,{ca:service.cert}),/tls-identity/); }
  finally { await wrong.close(); }
  const late=active.apply({network:"both",server:opts.server},()=>sleep(50));
  await active.apply({network:"ip"},forbidden);
  await assert.rejects(late,/superseded/);
  assert.deepEqual(active.current,{network:"ip"});
  const controller=new AbortController();
  const cancelled=connectID({...source,signal:controller.signal},forbidden);
  for(let i=0;i<100 && site.stats().pending!==1;i++) await sleep(10);
  assert.equal(site.stats().pending,1);
  await assert.rejects(connectID(source,forbidden),/busy/);
  controller.abort();
  await assert.rejects(cancelled,{name:"AbortError"});
  for(let i=0;i<100 && site.stats().pending;i++) await sleep(10);
  assert.equal(site.stats().pending,0);
  const pair=await Promise.allSettled([source,opts].map(o=>connectID({...o,forceRelay:true},forbidden)));
  for (const item of pair) assert.match(item.reason.message,/no-route/);
  const path=join(folder,"profile.json");
  for (const [name,data] of Object.entries({"private.pem":client.key,"public.crt":client.cert,
    "host.crt":host.cert,"service.crt":service.cert})) writeFileSync(join(folder,name),data,{mode:0o600});
  const profile={role:"client",server:opts.server,id:r.id,viewOnly:false,addresses:[v4]};
  writeFileSync(path,JSON.stringify(profile));
  assert.equal(await launch(out,"check",path),"verified");
  const dir=join(folder,"service");
  mkdirSync(dir);
  for (const [name,data] of Object.entries({"private.pem":service.key,"public.crt":service.cert,
    "host.crt":host.cert,"client.crt":client.cert})) writeFileSync(join(dir,name),data,{mode:0o600});
  const config=join(dir,"server.json");
  writeFileSync(config,JSON.stringify({bind:v4,port:0,id:r.id,actor:r.actor,viewOnly:false}));
  const real=await launch(out,"server",config,undefined,()=>{});
  try {
    writeFileSync(path,JSON.stringify({...profile,server:authority(real)}));
    assert.equal(await launch(out,"check",path),"verified");
    assert.equal((await launch(out,"stats",config)).today.sessions,0);
  } finally { await real.close(); }
  const started=(await launch(out,"stats",config)).started_ms;
  const restarted=await launch(out,"server",config,undefined,()=>{});
  try { assert.equal((await launch(out,"stats",config)).started_ms,started); }
  finally { await restarted.close(); }
  await assert.rejects(launch(out,"replay",path),/profile-mismatch/);
  const sourceDir=join(folder,"host");
  mkdirSync(sourceDir);
  for (const [name,data] of Object.entries({"private.pem":host.key,"public.crt":host.cert,
    "client.crt":client.cert,"service.crt":service.cert})) writeFileSync(join(sourceDir,name),data,{mode:0o600});
  writeFileSync(config,JSON.stringify({bind:v4,port:0,id:r.id,actor:r.actor,viewOnly:false,synthetic:true}));
  const lab=await launch(out,"server",config,undefined,()=>{});
  try {
    await assert.rejects(launch(out,"stats",config),/stats-disabled/);
    await assert.rejects(probe({...opts,server:authority(lab)}),/identity/);
    const paths=[join(sourceDir,"host.json"),path];
    paths.forEach((file,i)=>writeFileSync(file,JSON.stringify({...profile,role:i?"client":"host",
      synthetic:true,server:authority(lab)})));
    await assert.rejects(launch(out,"connect",path),/profile-mismatch/);
    const runs=await Promise.all(paths.map(file=>launch(out,"replay",file,undefined,()=>{})));
    for (const run of runs) assert.ok(run.synthetic && run.setupMs>0 && run.frames===7 && run.route.kind==="direct");
  } finally { await lab.close(); }
  writeFileSync(path,JSON.stringify({...profile,network:"ip"}));
  await assert.rejects(launch(out,"check",path),/id-disabled/);
} finally {
  await site.close();
  rmSync(folder,{recursive:true,force:true});
}

const ip={...r,mode:"ip",network:"ip",pin:randomBytes(32),udpPorts:[40000,46000]};
const h=new Endpoint(binary,"host"),c=new Endpoint(binary,"client");
let listeners=[];
try {
  const bind=(list,config=ip)=>bindLAN(listeners,list,h,host,config);
  listeners=await bind([{address:v4,port:0},{address:v6,port:0}]);
  await assert.rejects(bind([],{...ip,network:"id"}),/direct IP/);
  await assert.rejects(bindLAN([],[listeners[0]],h,host,ip),{code:"EADDRINUSE"});
  for (const override of [{network:"id"},{forceRelay:true},{proxy:{}},{stun:"example.com"}])
    assert.throws(()=>connectByIP(c,client,{...ip,...override},listeners[0]),/direct IP/);
  const offline=await rendezvous(v4,service,[r]);
  await connectByIP(c,client,ip,{address:"localhost",port:listeners[0].port});
  await offline.close();
  for (const l of listeners) await l.settled();
  assert.match(await c.command("join"),/^ok/);
  assert.match(await h.command("read"),/^ok 2 1 0 0 0 0/);
  assert.match(await c.command("read"),/^ok 2/);
  assert.match(await h.command("deny"),/^ok 7/);
  assert.match(await c.command("read"),/^ok 7/);
  assert.deepEqual(await Promise.all([h.command("close"),c.command("close")]),["closed","closed"]);
  await connectByIP(c,client,ip,listeners[1]);
  await listeners[1].settled();
  assert.deepEqual(await Promise.all([h.command("close"),c.command("close")]),["closed","closed"]);
  const old=listeners[0];
  listeners=await bind([]);
  await assert.rejects(connectByIP(c,client,ip,old),/tcp-connect/);
} finally {
  await Promise.all(listeners.map(l=>l.close()));
  await Promise.all([h.close(),c.close()]);
}
console.log("07A settings, pin isolation, proxy refusal, discovery, cancellation, multi-interface rollback and offline IP passed");
