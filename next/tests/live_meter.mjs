// Exercise the rendezvous state machine directly. These synthetic peers stand
// in for already authenticated sockets; handoff.mjs covers the actual mTLS path.
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,rmdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setImmediate as tick,setTimeout as wait} from "node:timers/promises";
import {LiveSession} from "../tools/live.mjs";
import {RouteMeter} from "../tools/meter.mjs";

const initial=Buffer.alloc(32,9);
const owner={session:3,generation:1,display:1,permission:1,access:2};

function peer(role,key) {
  const messages=[];
  let read;
  const end=()=>read?.reject(new Error("closed"));
  const io={
    read:()=>new Promise((resolve,reject)=>{ read={resolve,reject}; }),
    send:line=>messages.push(JSON.parse(line)[1])
  };
  return {io,role,key,messages,socket:{setTimeout(){},end,destroy:end},async post(op,fields={}) {
    assert.ok(read,"no active reader");
    read.resolve(JSON.stringify(["control",{op,...fields}]));
    read=undefined;
    await tick();
  }};
}

async function exercise(meter,body,slot) {
  const live=new LiveSession(initial,"udp",async()=>"direct",meter,slot);
  const host=peer("host",live.key),client=peer("client",live.key);
  const done=live.run([host,client]);
  try { await body(host,client,live); }
  finally { live.stop("closed"); await done; }
}

// Only the current, synchronized host can yield relay priority. A new
// signaling login must be able to replace a pending focus update.
{
  const applied=[];
  await exercise(undefined,async(host,client,live)=>{
    const hint={owner,tier:"background"};
    await host.post("attention",hint);
    await host.post("ready",{owner});
    await host.post("attention",hint);
    await client.post("ready",{owner});
    await client.post("attention",hint);
    await host.post("attention",{...hint,owner:{...owner,permission:2}});
    await host.post("attention",{...hint,owner:{...owner,generation:2}});
    await host.post("attention",{owner,tier:"invalid"});
    assert.deepEqual(applied,[]);
    await host.post("attention",hint);
    await host.post("attention",{owner,tier:"wall"});
    const next=peer("host",live.key);
    const done=live.attach(next);
    await next.post("ready",{owner});
    await next.post("attention",{owner,tier:"active"});
    await wait(380);
    assert.deepEqual(applied,[[1,"background"],[1,"active"]]);
    await next.post("pause",{owner});
    await next.post("attention",hint);
    await next.post("revoke");
    await done;
    assert.equal(applied.length,2);
  },{seat:{bind(){},prioritize(g,t){ applied.push([g,t]); return true; }}});
}

// The source has final authority over admission. A validated paint can
// precede control readiness. Repeated reports cannot reopen paused routes.
const calls=[];
const sink={session({binding,kind}) {
  calls.push([binding.equals(initial),kind]);
  return {
    ready:(g,path)=>calls.push([g,path]),
    pause:()=>calls.push("pause"),
    close:()=>calls.push("close")
  };
}};
await exercise(sink,async(host,client,live)=>{
  await client.post("admit");
  await client.post("paint",{generation:1});
  await host.post("paint",{generation:2});
  assert.deepEqual(calls,[]);
  await host.post("admit");
  await host.post("admit");
  await host.post("paint",{generation:1});
  assert.deepEqual(calls,[[true,"pc"],[1,"udp"]]);
  await client.post("ready",{owner});
  await host.post("ready",{owner});
  await host.post("pause",{owner});
  const replacement=peer("host",live.key);
  const rejoined=live.attach(replacement);
  await replacement.post("admit");
  await replacement.post("paint",{generation:1});
  await replacement.post("ready",{owner});
  await client.post("ready",{owner});
  assert.deepEqual(calls,[[true,"pc"],[1,"udp"],"pause"]);
  for (const p of [client,replacement]) await p.post("available",{owner});
  const {id}=client.messages.find(m=>m.op==="move");
  await Promise.all(["client","host"].map(role=>live.stage(peer(role,live.key),id)));
  await client.post("ready",{owner});
  await replacement.post("paint",{generation:1});
  assert.equal(calls.length,3);
  await replacement.post("paint",{generation:2});
  const next={...owner,generation:2};
  for (const p of [client,replacement]) await p.post("ready",{owner:next});
  await client.post("done");
  await rejoined;
});
assert.deepEqual(calls,[[true,"pc"],[1,"udp"],"pause",[2,"direct"],"close"]);

// Compatibility: two matching ready reports substitute for missing telemetry.
calls.length=0;
await exercise(sink,async(host,client)=>{
  await host.post("ready",{owner});
  await host.post("ready",{owner});
  assert.deepEqual(calls,[]);
  await client.post("ready",{owner});
  await client.post("ready",{owner});
  await host.post("revoke");
});
assert.deepEqual(calls,[[true,"pc"],[1,"udp"],"close"]);

// A stats storage failure must not turn a successful connection into an error.
const fail=()=>{ throw new Error("meter unavailable"); };
for (const meter of [{session:fail},{session:()=>({ready:fail,close:fail})}]) {
  await exercise(meter,async(host,client)=>{
    await host.post("admit");
    await host.post("paint",{generation:1});
    await host.post("ready",{owner});
    await client.post("ready",{owner});
    assert.ok(client.messages.some(m=>m.op==="synced"));
    await client.post("ping");
    assert.ok(client.messages.some(m=>m.op==="pong"));
  });
}

// Unchanged binding and S after a service restart: a delayed duplicate of
// either peer must not add another session or extend the closed interval.
const dir=mkdtempSync(join(tmpdir(),"odesk-live-meter-"));
const file=join(dir,"sessions.sqlite");
try {
  for (let pass=0;pass<2;pass++) {
    let time=0;
    const meter=new RouteMeter(file,{wall:()=>Date.UTC(2026,0,1),mono:()=>time});
    try {
      await exercise(meter,async(host,client)=>{
        await host.post("admit");
        time=100;
        await host.post("paint",{generation:1});
        await host.post("ready",{owner});
        await client.post("ready",{owner});
        await host.post("admit");
        time=pass?2000:1000;
        await client.post("done");
      });
      const {today}=meter.report();
      assert.deepEqual([today.sessions,today.closed,today.initial_relay,today.unknown],[1,1,1,0]);
      assert.deepEqual([today.duration_ms,today.active_ms],[1000,900]);
    } finally { meter.close(); }
  }
} finally {
  for (const suffix of ["","-shm","-wal","-journal"]) rmSync(file+suffix,{force:true});
  rmdirSync(dir);
}
console.log("07C ID admission, presentation, duplicate signals, late reports, sink failure and restart passed");
