// B02. Explicit monotonic milliseconds make every failure boundary repeatable.
import assert from "node:assert/strict";
import {Recovery,SignalLogins,RouteCache} from "../tools/recovery.mjs";

const jitter=()=>0;
const owner={session:29,display:17,permission:2,target:"site/host/client"};
const direct={...owner,kind:"direct"};
const relay={...owner,kind:"udp",shareBps:1100000};
const fresh=(options={})=>new Recovery({...relay,deviceBps:5000000,jitter,...options});
const scope=(generation=2,route=generation)=>({...owner,generation,route});
const picture={...scope(),frame:true,input:true};
const loginKey="site/local-device";
const logins=new SignalLogins({jitter});
{
  const test=new SignalLogins({jitter});
  test.lost(loginKey,0);
  const first=test.begin(loginKey,1000);
  assert(!test.reachable(loginKey,1200));
  test.finish(loginKey,1400,first,false);
  assert.equal(test.due(loginKey),3400);
  assert(test.reachable(loginKey,1600));
  assert(test.begin(loginKey,1600));
  test.stop(loginKey);
}

{
  const released=[];
  const id=fresh({release:o=>released.push(o.route)});
  const ip=fresh({mode:"ip",kind:"direct",target:"lan/host:52888"});
  const ipAtStart=ip.state;
  assert.equal(id.state.budgetBps,1100000);
  assert(id.report(0,{...scope(1),bps:500000,until:10000}));
  assert.equal(id.state.budgetBps,500000);

  // 1000: VPN changes signaling only. One login even with two subscribers.
  const before=id.state;
  assert(logins.lost(loginKey,1000));
  assert(!logins.lost(loginKey,1001));
  assert.equal(logins.begin(loginKey,1999),null);
  const login=logins.begin(loginKey,2000);
  assert.equal(logins.begin(loginKey,2100),null);
  assert(logins.finish(loginKey,3500,login,true));
  assert.equal(logins.due(loginKey),Infinity);
  assert.deepEqual(id.tick(3500),before);
  assert.deepEqual(released,[]);

  // 5000: authenticated SCTP replacement. 5500: stale quota and callbacks.
  const upgrade=id.begin(4900,true);
  assert.equal(id.state.status,"ready");
  assert.equal(id.begin(4901,true),null);
  assert(id.commit(5000,upgrade,direct));
  assert.equal(id.state.budgetBps,5000000);
  assert.deepEqual(released,[1]);
  assert(!id.ready(5100,{...scope(),input:true}));
  assert(!id.ready(5200,{...picture,display:18}));
  assert(!id.ready(5300,{...picture,generation:1}));
  assert(!id.ready(5400,{...picture,permission:1}));
  assert(!id.report(5500,{...scope(2,1),bps:500000,until:15000}));
  assert(!id.commit(5500,upgrade,relay));
  assert.equal(id.state.status,"connecting");
  assert(id.ready(5600,{...scope(),frame:true}));

  // 18 seconds offline consume no attempts. A fresh frame and control must
  // belong to the original display before the 10 second target can count.
  assert(id.lost(10000));
  assert.equal(id.state.deadline,55000);
  assert.equal(id.begin(27000),null);
  assert.equal(id.state.tries,0);
  assert(id.network(28000,true));
  const reconnect=id.begin(28000);
  assert.equal(reconnect.deadline,36000);
  assert.equal(id.begin(28001),null);
  assert(id.commit(35000,reconnect,{...direct,generation:3,route:3}));
  assert(!id.ready(36000,picture));
  assert(!id.ready(37000,{...scope(3),frame:true}));
  assert(id.ready(38000,{...scope(3),input:true}));
  assert.equal(id.state.status,"ready");
  assert.equal(id.state.session,owner.session);
  assert.equal(id.state.display,owner.display);
  assert.equal(id.tick(47999).tries,1);
  assert.equal(id.tick(48000).tries,0);
  assert.deepEqual(ip.tick(48000),ipAtStart);
  id.stop("revoked");
  assert.deepEqual(released,[1]);
}

for (const delta of [-1,0,1]) {
  const permit=fresh({expires:22000});
  permit.lost(10000);
  assert.equal(permit.tick(22000+delta).status,delta<0 ? "recovering":"ended");
  permit.network(28000,true);
  assert.equal(permit.begin(28000),null);
  assert.equal(permit.state.reason,"expired");

  const short=fresh();
  short.lost(5000,{online:true});
  const token=short.begin(5000);
  assert.equal(short.commit(13000+delta,token,direct),delta<0);
  assert.equal(token.signal.aborted,delta>=0);

  const late=fresh();
  late.lost(5000,{since:0});
  late.network(43000,true);
  const last=late.begin(43000);
  assert.equal(last.deadline,45000);
  assert.equal(late.commit(45000+delta,last,direct),delta<0);
  if (delta<0) assert(!late.ready(45000,picture));
  assert.equal(late.state.reason,"timeout");
}

for (const reason of ["cancelled","revoked","identity","authentication","denied"]) {
  const r=fresh();
  r.lost(0,{online:true});
  const active=r.begin(0);
  if (reason==="revoked" || reason==="cancelled") assert(r.stop(reason));
  else assert(r.fail(400,active,reason));
  assert(active.signal.aborted);
  assert(!r.commit(400,active,direct));
  assert(!r.network(500,true));
  assert(!r.begin(600));
  assert(!r.stop("timeout"));
  assert.equal(r.state.reason,reason);
}
{
  const r=fresh();
  r.lost(0,{online:true});
  const attempt=r.begin(0);
  assert(r.fail(attempt.deadline,attempt,"revoked"));
  assert.equal(r.state.reason,"revoked");
  assert(!r.begin(9000));
}
for (const delta of [-1,0,1]) {
  const r=fresh({expires:10000});
  r.lost(0,{online:true});
  const attempt=r.begin(3000);
  assert.equal(attempt.deadline,10000);
  assert.equal(r.commit(10000+delta,attempt,direct),delta<0);
  if (delta<0) assert(!r.ready(10000,picture));
  assert.equal(r.state.reason,"expired");
}
for (const patch of [{session:1},{permission:3},{display:4},{generation:1},{route:1},{target:"other/site"}]) {
  const r=fresh();
  assert(!r.commit(0,r.begin(0,true),{...direct,...patch}));
  assert.equal(r.state.status,"ended");
}
{
  // The old 45s window expires while the recovered relay is working. Leave
  // the route in place until upgrading cannot consume that elapsed window.
  const r=fresh();
  r.lost(0);
  r.network(42000,true);
  assert(r.commit(42500,r.begin(42000),relay));
  assert(r.ready(43000,picture));
  assert(!r.canUpgrade(44999));
  assert(!r.begin(45000,true));
  assert.equal(r.tick(52999).status,"ready");
  assert(r.canUpgrade(53000));
  assert(r.commit(53001,r.begin(53000,true),direct));
  assert(r.ready(53002,{...scope(3),frame:true,input:true}));
  assert.equal(r.state.tries,0);
}
for (const delta of [-1,0,1]) {
  // The transport confirms an interruption *after* the stability timer fired.
  const r=fresh();
  r.lost(10000);
  r.network(28000,true);
  const attempt=r.begin(28000);
  assert.equal(attempt.deadline,36000);
  assert(r.commit(28050,attempt,direct));
  assert(r.ready(28100,picture));
  assert.equal(r.tick(38100).tries,0);
  const since=38100+delta;
  r.lost(39000,{since});
  assert.equal(r.state.tries,delta<0 ? 1:0);
  assert.equal(r.state.deadline,delta<0 ? 55000:since+45000);
}
{
  const r=fresh({viewOnly:true});
  r.lost(0,{online:true});
  const one=r.begin(0);
  assert(r.fail(100,one));
  assert.equal(r.state.due,1100);
  assert(!r.begin(1099));
  const two=r.begin(1100);
  assert(!r.commit(1101,one,direct));
  assert(r.fail(1102,two));
  assert(!r.begin(3101));
  const three=r.begin(3102);
  assert(r.fail(3102,three));
  assert(!r.begin(7101));
  const four=r.begin(7102);
  assert(r.commit(7103,four,direct));
  assert(r.ready(7104,{...scope(),frame:true}));
  r.lost(17103);
  assert.equal(r.state.status,"ended");
  assert(!r.begin(17104));
}
{
  const r=fresh({jitter:()=>125});
  r.lost(100,{online:true});
  const first=r.begin(100);
  assert(!r.lost(101));
  r.network(200,false);
  assert(first.signal.aborted);
  assert.equal(r.state.due,Infinity);
  r.network(400,true);
  assert.equal(r.state.due,1325);
  assert(!r.begin(1324));
  assert.equal(r.begin(1325).id,2);
  assert.equal(r.tick(1324).reason,"clock");
}
{
  // A replacement that fails again before the stable interval must still
  // respect the original recovery window.
  const r=fresh();
  r.lost(0);
  r.network(41000,true);
  assert(r.commit(42000,r.begin(41000),direct));
  assert(r.ready(43000,picture));
  r.lost(44000);
  assert.equal(r.state.deadline,45000);
  r.network(45000,true);
  assert.equal(r.state.reason,"timeout");
}
{
  const r=fresh({resumable:false});
  r.lost(0);
  assert.equal(r.state.status,"ended");
  const lan=fresh({mode:"ip",kind:"direct",target:"lan:52888"});
  lan.lost(1,{online:true});
  assert(!lan.commit(2,lan.begin(1),{...relay,target:"lan:52888"}));
}
{
  const released=[];
  const r=fresh({release:o=>released.push(o.route)});
  const upgrade=r.begin(1,true);
  r.fail(2,upgrade);
  assert.equal(r.state.status,"ready");
  assert(!r.begin(30001,true));
  assert.deepEqual(released,[]);
  const again=r.begin(30002,true);
  r.lost(30003);
  assert(again.signal.aborted);
  assert(!r.commit(30004,again,direct));
  assert.deepEqual(released,[1]);
  r.network(30005,true);
  assert(r.commit(30006,r.begin(30005),{...relay,shareBps:3000000}));
  assert.equal(r.state.budgetBps,2200000);
  assert(r.report(30007,{...scope(),bps:400000,until:31000}));
  assert.equal(r.tick(30999).budgetBps,400000);
  assert.equal(r.tick(31000).budgetBps,2200000);
  r.stop();
  r.stop();
  assert.deepEqual(released,[1,2]);
}

{
  let now=0;
  logins.lost(loginKey,now);
  for (const delay of [1000,2000,4000,8000,30000,30000]) {
    now+=delay;
    assert.equal(logins.due(loginKey),now);
    const current=logins.begin(loginKey,now);
    assert(current);
    logins.finish(loginKey,now,current,false);
    assert(current.signal.aborted);
  }
  const late=logins.begin(loginKey,now+30000);
  assert(!logins.finish(loginKey,late.deadline,late,true));
  logins.stop(loginKey);
  assert(!logins.begin(loginKey,late.deadline+30000));
}
{
  for (const delta of [-1,0,1]) {
    logins.lost(loginKey,0);
    const attempt=logins.begin(loginKey,1000);
    assert.equal(logins.finish(loginKey,9000+delta,attempt,true),delta<0);
    logins.stop(loginKey);
  }
  logins.lost(loginKey,0);
  const old=logins.begin(loginKey,1000);
  logins.stop(loginKey);
  assert(old.signal.aborted);
  logins.lost(loginKey,1000);
  const current=logins.begin(loginKey,2000);
  assert(!logins.finish(loginKey,2001,old,true));
  assert(logins.finish(loginKey,2002,current,true));
}

{
  const cache=new RouteCache();
  const paths=[{kind:"direct",family:6},{kind:"direct",family:4},{kind:"udp"},{kind:"tls"}];
  const key="site/host/client/network";
  cache.remember(key,"direct",4,100,2000);
  assert.equal(cache.prefer(key,paths,2099)[0],paths[1]);
  assert.equal(cache.prefer(key+"-vpn",paths,2099)[0],paths[0]);
  assert.equal(cache.prefer(key,paths,2100)[0],paths[0]);
  cache.remember(key,"tls",undefined,2200);
  assert(!cache.remember(key,"direct",4,2000));
  assert.deepEqual(cache.prefer(key,paths,2300),paths);
  assert(!cache.prefer(key,[paths[2]],2300).includes(paths[3]));
  cache.forget(key);
  assert.deepEqual(cache.prefer(key,paths,2500),paths);
  for (let i=0;i<65;i++) cache.remember(String(i),"direct",4,2600+i);
  assert.equal(cache.prefer("0",paths,2700)[0],paths[0]);
  assert.equal(cache.prefer("64",paths,2700)[0],paths[1]);
}
console.log("07B B02: signaling, VPN, upgrade, 18s offline, stale routes, authorization, retry bounds and cache passed");
