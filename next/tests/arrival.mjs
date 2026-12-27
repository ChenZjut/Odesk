// Deterministic center, node and credential races. No timers need to elapse.
import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
import {Arrival} from "../tools/arrival.mjs";
import {WakeTask,SimulatedNode} from "../tools/wake.mjs";

const asset = name => import(pathToFileURL(resolve(process.argv[2],"web",name+".mjs")));
const wire = await asset("wire");
const {post} = await asset("arrival");
const b = {host:"host",service:"site",source:1n,node:2n,version:3n,task:4n};
const run = newTask => {
  const t = new WakeTask(b,0);
  assert(t.claim(b,7,0));
  newTask(t);
};
const send = (t,now) => {
  assert(t.commit(b,7,now,() => true));
  assert(t.send(b,7,now,() => true));
};
const packet = (kind,extra={}) => wire.encode({kind,minor:1,source:1n,target:2n,t:4n,q:1n,binding:3n,...extra});
// Exact B08 clock: an offline node waking late, and lost acknowledgement at reboot.
for (const withdraw of [false,true]) {
  const task = new WakeTask(b,0);
  assert(task.queryDue(10000));
  if (withdraw) assert.equal(task.cancel(20000),"cancelled");
  assert(!task.claim(b,1,61000) && !task.grant(b,1,61000) && !task.sent);
  assert.equal(task.state,withdraw ? "cancelled" : "nodeTimeout");
}
{
  const task = new WakeTask(b,0);
  assert(task.claim(b,1,1000) && task.grant(b,1,2000));
  assert(task.commit(b,1,3000,() => true));
  let calls = 0;
  assert(!task.send(b,1,3000,() => { calls++; return false; }));
  task.invalidate(4000,true);
  assert(!task.claim(b,2,4000) && !task.send(b,2,4000,() => ++calls));
  assert.equal(calls,1);
  assert.equal(task.state,"unknown");
}
for (const time of [59999,60000,60001]) {
  const t = new WakeTask(b,0);
  assert.equal(t.claim(b,7,time),time < 60000);
  assert.equal(t.grant(b,7,time),time < 60000);
  assert(!t.commit(b,7,60000,() => true));
  assert(!t.sent);
}
for (const time of [4999,5000,5001]) run(t => {
  assert(t.grant(b,7,0));
  assert(t.commit(b,7,0,() => true));
  assert.equal(t.send(b,7,time,() => true),time < 5000);
  if (!t.sent) assert.equal(t.state,"unknown");
});
for (const time of [119999,120000,120001]) run(t => {
  assert(t.grant(b,7,0));
  send(t,1);
  assert(t.observe(b,2,{hostUp:true}) && t.state === "waitingService");
  assert.equal(t.observe(b,time,{serviceReady:true}),time < 120000);
  assert.equal(t.take(b,time),time < 120000);
  assert(!t.take(b,time));
  if (time >= 120000) assert.equal(t.state,"serviceTimeout");
});
run(t => {
  for (const change of [{source:8n},{target:3n},{t:9n},{binding:1n},{q:2n}])
    assert(!t.command(wire,packet(wire.Kind.wakeCancel,change),1));
  for (const change of [{node:1n},{host:"other"},{service:"other"},{version:5n},{source:9n},{task:6n}])
    assert(!t.grant({...b,...change},7,1));
  assert(!t.grant(b,8,1));
  assert(t.command(wire,packet(wire.Kind.wake),2));
  assert(t.command(wire,packet(wire.Kind.wake),2));
  assert(!t.queryDue(9999) && t.queryDue(10000) && !t.queryDue(10001));
  assert.equal(t.command(wire,packet(wire.Kind.wakeCancel),10002),"cancelled");
  assert(!t.grant(b,7,10002) && !t.take(b,10003));
});
run(t => {
  assert.equal(t.cancel(1,false),"cancelPending");
  assert(!t.autoConnect && t.grant(b,7,1));
  assert.equal(t.cancel(2),"stopped");
  send(t,3);
  assert(!t.observe(b,4,{serviceReady:true}) && !t.take(b,4));
});
run(t => {
  assert(t.grant(b,7,0));
  let calls = 0;
  assert(!t.send(b,7,1,() => ++calls));
  assert(t.commit(b,7,2,() => true));
  assert(!t.commit(b,7,2,() => true));
  assert(!t.send(b,8,2,() => ++calls));
  assert(!t.send(b,7,2,() => { ++calls; throw Error("ack lost"); }));
  assert.equal(t.state,"unknown");
  t.invalidate(3,true);
  assert(!t.send(b,7,3,() => ++calls) && calls === 1);
});
run(t => {
  assert(t.grant(b,7,0));
  assert(!t.commit(b,7,2,() => false));
  assert(!t.send(b,7,3,() => true));
});
run(t => {
  t.invalidate(0);
  assert.equal(t.state,"unbound");
  assert(!t.grant(b,7,1));
});
run(t => {
  assert(t.grant(b,7,1));
  assert(t.commit(b,7,2,() => true));
  t.invalidate(3,true);
  assert(!t.send(b,7,4,() => true) && t.state === "unknown");
});
run(t => {
  assert(t.grant(b,7,1));
  send(t,2);
  assert(!t.observe({...b,service:"replaced"},3,{serviceReady:true}));
  assert(!t.take(b,4) && t.state === "changed");
});
for (const [mode,state] of Object.entries({normal:"ready",hostOffline:"hostTimeout",nodeOffline:"nodeTimeout",
  serviceOffline:"serviceTimeout",unknown:"unknown",loginRequired:"loginRequired"})) {
  const node = new SimulatedNode(mode);
  const t = new WakeTask(b,0);
  for (const now of [0,1000,1500,3000,4200,5000]) node.step(t,now);
  if (mode !== "normal") node.step(t,121500);
  assert.equal(t.state,state);
  assert.equal(node.sent,mode === "nodeOffline" ? 0 : 1);
}
let now = 0;
const make = (temporary,node) => new Arrival({service:b.service,host:b.host,wire,temporary,node,clock:()=>now});
for (const temporary of ["pair","assist"]) {
  for (const age of [299999,300000,300001]) {
    now = 0;
    const gate = make(temporary);
    const data = {id:gate.id,entry:temporary,password:gate.pairCode ?? ""};
    now = age;
    assert.equal(gate.offer(data,"peer").status,age < 300000 ? undefined : 410);
    assert.equal(gate.offer(data,"peer").status,410);
  }
}
now = 1;
const gate = make(null,new SimulatedNode());
const valid = {id:gate.id,password:gate.password,viewOnly:true,client:"first"};
assert.equal(gate.offer({...valid,entry:"pair"},"peer").reason,"pairExpired");
assert.equal(gate.offer({...valid,entry:"resume"},"peer").reason,"resumeExpired");
assert.equal(gate.offer({...valid,entry:"assist",password:""},"peer").reason,"assistExpired");
assert.equal(gate.offer({...valid,password:"x"},"peer").status,403);
assert(!gate.pending);
const {token} = gate.offer(valid,"peer");
assert.equal(gate.wake("wake",token,"other").status,410);
assert.equal(gate.wake("wake",token,"peer").state,"waitingNode");
const task = gate.pending.task;
assert.equal(gate.wake("wake",token,"peer").state,"waitingNode");
assert.equal(task,gate.pending.task);
const resume = {...valid,password:"",wakeToken:token};
assert(!gate.offer(resume,"peer").visit);
gate.node.step(task,now=1600);
gate.node.step(task,now=4500);
assert.equal(gate.wake("progress",token,"peer").state,"ready");
for (const change of [{id:"other"},{client:"other"},{viewOnly:false},{entry:"pair"}])
  assert(!gate.offer({...resume,...change},"peer").visit);
assert.equal(gate.offer(resume,"peer").visit,4);
assert.equal(gate.offer(resume,"peer").status,403);
assert.equal(gate.node.sent,1);
const late = make(null,new SimulatedNode());
const start = late.offer({...valid,id:late.id,password:late.password},"peer");
now += 60000;
assert.equal(late.wake("wake",start.token,"peer").reason,"wakeExpired");
assert(!late.pending);
// Error vocabulary comes from the client, never reflect text or a credential.
globalThis.fetch = async () => new Response(JSON.stringify({reason:"resumeExpired"}),{status:410});
let displayed;
await assert.rejects(post("offer",{},new AbortController().signal,text => displayed=text));
assert.match(displayed,/恢复票据已失效/);
console.log("06B passed: wake binding, deadlines, cancellation, lost ack, offline node, service and entry expiry");
