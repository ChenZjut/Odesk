import assert from "node:assert/strict";
import {ProcessBudget,splitTraffic} from "../tools/traffic.mjs";

const mixed={audio:[64000,64000],files:[true,true],
  screens:[{id:2,weight:3},{id:1},{id:3,preview:true}]};
const grant={generation:1,route:1,version:1,shareBps:2200000,expires:15000};
const session={service:"alpha",session:1,demand:mixed};

function verify(plan) {
  const sum=plan.controlBps+plan.audioBps+plan.fileBps+plan.videoBps+plan.overheadBps;
  assert(sum<=plan.shareBps);
  for (const field of ["controlBps","audioBps","fileBps","videoBps","overheadBps"]) {
    assert(Number.isSafeInteger(plan[field]) && plan[field]>=0);
    if (field!=="videoBps" && field!=="overheadBps")
      assert.equal(plan.host[field]+plan.client[field],plan[field]);
  }
  assert.equal(plan.screens.reduce((n,s)=>n+s.bps,0),plan.videoBps);
}
for (const bps of [0,1,3,19,21,20000,64000,160000,255999,550001,1100000,2200000,10000000]) {
  for (const d of [{},mixed,{files:[true,true],screens:[]},
    {screens:[{id:1,maxBps:50000},{id:2,weight:3},{id:3,maxBps:0}]}]) verify(splitTraffic(bps,d));
}
for (const bad of [-1,NaN,Infinity,4.5]) assert.throws(()=>splitTraffic(bad));
for (const d of [{screens:[{id:3},{id:3}]},{screens:[{id:1,weight:0}]},{audio:[1]},{files:[true,1]}])
  assert.throws(()=>splitTraffic(2200000,d));
assert.deepEqual(splitTraffic(550000,{screens:[{id:1,maxBps:32000},{id:2,weight:3},{id:3}]})
  .screens.map(s=>s.bps),[32000,306000,102000]);
const slow=splitTraffic(280000,mixed);
assert.equal(slow.audioBps,128000);
assert.equal(slow.videoBps,96000);
assert.equal(slow.fileBps+slow.screens[2].bps,0);

{
  const screens=[{id:1},{id:2,tier:"background"},{id:3,tier:"wall"}];
  const rich=splitTraffic(10000000,{screens});
  verify(rich);
  assert.deepEqual(rich.screens.map(s=>s.bps),[7392000,480000,128000]);
  assert.equal(splitTraffic(160000,{screens}).screens[2].bps,0);
  assert.throws(()=>splitTraffic(1,{screens:[{id:1,tier:"invalid"}]}));
  const cap=new ProcessBudget(2200000);
  const rows=[1,2,3].map(session=>cap.open({session,service:"B04"}));
  for (const p of rows) assert(p.update(grant,0));
  rows[1].setTier("background");
  rows[2].setTier("wall");
  assert.deepEqual(rows.map(r=>r.plan(1).videoBps),[1280000,320000,128000]);
  rows[0].setTier("background");
  rows[1].setTier("active");
  assert.deepEqual(rows.map(r=>r.plan(2).videoBps),[320000,1280000,128000]);
  for (const p of rows) p.close();
}
// Fixed seed checks integer rounding, caps and floor protection at odd rates.
let seed=37;
const pick=max=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)%max;
for (let i=0;i<4096;i++) {
  const gross=pick(5000000), audio=[pick(100000),pick(100000)];
  const screens=Array.from({length:pick(17)},(_,j)=>({id:j+1,weight:pick(100)+1,
    preview:!pick(3),maxBps:pick(1000000)}));
  const p=splitTraffic(gross,{audio,files:[!!pick(5),!!pick(5)],screens});
  verify(p);
  assert(p.host.audioBps<=audio[0] && p.client.audioBps<=audio[1]);
  assert(p.screens.every((s,k)=>s.bps>=0 && s.bps<=screens[k].maxBps));
  const floor=screens.reduce((n,s)=>n+(s.preview ? 0:Math.min(s.maxBps,64000)),0);
  if (Math.floor(gross*4/5)-p.audioBps>=floor)
    assert(p.screens.every((s,k)=>s.preview || s.bps>=Math.min(screens[k].maxBps,64000)));
  else assert(!p.fileBps && p.screens.every(s=>!s.preview || !s.bps));
}

// 1/2/4 active pairs and a simultaneous bidirectional file transfer on each.
// Check ordinary PCMU-sized packets, key releases and exact byte accounting
// over 10 seconds, including the five-second renewal boundary.
for (const n of [1,2,4]) {
  const pool=new ProcessBudget(2200000);
  const flows=[];
  for (let i=0;i<n;i++) {
    const h=pool.open({...session,session:i+1});
    assert(h.update(grant,0));
    flows.push({h,host:h.sender("host"),client:h.sender("client")});
  }
  const share=2200000/n;
  assert.equal(splitTraffic(share).videoBps,share*4/5);
  for (const {h,host,client} of flows) {
    const plan=h.plan(0);
    verify(plan);
    assert.equal(plan.shareBps,share);
    assert.equal(plan.audioBps,128000);
    assert.equal(plan.fileBps,share/8);
    assert(plan.screens[2].bps>0 && plan.screens[2].bps<plan.screens[1].bps);
    if (n===4) assert.deepEqual(plan.screens.map(s=>s.bps),[144875,64000,34375]);
    else assert(Math.abs(plan.screens[0].bps-plan.screens[1].bps*3)<=3);
    assert(host.enqueue(1000000) && client.enqueue(1000000));
  }
  let bytes=0;
  for (let t=0;t<10000;t+=10) for (const {h,host,client} of flows) {
    if (t===5000) assert(h.update({...grant,version:2,expires:20000},t));
    for (const sender of [host,client]) {
      if (t%1000===0) {
        assert.equal(sender.next(t,{release:32,control:32,audio:160}).kind,"release");
        assert.equal(sender.next(t,{control:32}).kind,"control");
        assert.equal(sender.next(t,{control:32}),undefined);
      }
      if (t%20===0) assert.equal(sender.next(t,{audio:160,videoBlocked:true,keyframe:true}).kind,"audio");
      if (!t) for (const reason of ["videoBlocked","keyframe","repair"])
        assert.equal(sender.next(t,{[reason]:true}),undefined);
      const block=sender.next(t);
      if (block) {
        bytes+=block.bytes;
        assert(block.bytes<=4096 && sender.confirm(t,block,block.offset+block.bytes));
        assert.equal(sender.next(t),undefined);
      }
    }
  }
  assert(bytes*8<=2200000/8*10 && bytes*8>2200000/8*9);
  for (const {h,host,client} of flows) {
    assert(h.close());
    assert.equal(host.pending+client.pending,0);
    assert(!h.close() && !host.enqueue(1));
  }
  assert.equal(pool.size,0);
}

// One process, independent service identities, plus a direct participant.
{
  const p=new ProcessBudget(5000000);
  const a=p.open(session), b=p.open({...session,service:"beta",deviceBps:600000});
  const d=p.open({...session,session:2,deviceBps:3000000});
  assert.throws(()=>p.open(session));
  assert.equal(a.plan(0).shareBps,0);
  assert(a.update({...grant,shareBps:550000},0) && b.update(grant,0));
  assert(d.update({...grant,direct:true},0));
  const totals=t=>[a,b,d].map(h=>h.plan(t).shareBps);
  assert.deepEqual(totals(0),[550000,600000,3000000]);
  p.setCapacity(2200000);
  assert.deepEqual(totals(1),[550000,600000,1050000]);
  assert(!a.update(grant,1)); // equal revision, conflicting amount
  assert(!a.update({...grant,version:2,expires:20000},2));
  assert(b.update({...grant,version:2,expires:20000},5000));
  assert.deepEqual(totals(15000),[0,600000,1600000]);
  assert(a.update({...grant,version:2,expires:30000},15000));
  assert.deepEqual(totals(15000),[800000,600000,800000]);
  assert(a.update({...grant,generation:2,route:2,direct:true},15100));
  assert(!a.update({...grant,version:9,expires:30000},15100));
  assert(b.close() && a.close());
  const next=p.open(session);
  assert(!a.close() && next.update({...grant,expires:30000},15200));
  assert.equal(d.plan(15200).shareBps,1100000);
  assert.throws(()=>next.plan(15199));
}

// Disconnect without closing a session. Its local share returns immediately.
// Re-login requires a fresh grant and an explicit transfer offset check.
{
  const p=new ProcessBudget(2200000);
  const h=p.open(session), other=p.open({...session,session:2});
  assert(h.update(grant,0) && other.update(grant,0));
  const host=h.sender("host"), token=host.enqueue(65536);
  const first=host.next(0);
  assert(first && h.pause() && !h.pause());
  assert.equal(h.plan(1).shareBps,0);
  assert.equal(other.plan(1).shareBps,2200000);
  assert.equal(host.next(100),undefined);
  assert(!h.update(grant,100));
  assert(h.update({...grant,version:2},101));
  assert.equal(other.plan(101).shareBps,1100000);
  assert(!host.confirm(101,first,first.bytes));
  assert.equal(host.next(101),undefined);
  const check=host.checkpoint(102,token);
  assert(host.confirm(102,check,first.bytes,true));
  assert.equal(host.next(102).offset,first.bytes);
  h.pause();
  assert(host.cancel(token) && h.close() && !h.pause());
}

// B07. Model confirmed receive offsets only. At switch, no old callback
// can supply a recheck, even if the new path still uses the same service.
{
  const h=new ProcessBudget(6000000).open(session);
  assert(h.update({...grant,direct:true},0));
  const host=h.sender("host"), client=h.sender("client");
  const f2=host.enqueue(1000000), f3=client.enqueue(1000000);
  let f4,old,peer;
  for (let t=0;t<=2000;t+=50) {
    if (t===1000) f4=host.enqueue(1000000);
    old=host.next(t);
    peer=client.next(t);
    assert.equal(old.token,t<1000 || (t-1000)%100===0 ? f2:f4);
    assert.equal(peer.token,f3);
    assert(host.confirm(t,old,old.offset+old.bytes));
    if (peer.offset+peer.bytes<=65536) assert(client.confirm(t,peer,peer.offset+peer.bytes));
    else if (peer.offset<65536) assert(client.confirm(t,peer,65536));
    else break;
  }
  assert(h.update({...grant,generation:2,route:2},3000));
  assert.equal(client.next(3000),undefined);
  assert(!client.confirm(3000,peer,65536,true));
  const proof=client.checkpoint(3000,f3);
  assert.equal(proof.confirmed,65536);
  assert(client.confirm(3000,proof,65536,true));
  assert.equal(client.next(3000).offset,65536);
  assert(host.cancel(f2));
  const resumed=host.checkpoint(3100,f4);
  assert(resumed.confirmed>0 && host.confirm(3100,resumed,resumed.confirmed,true));
  assert.equal(host.next(3100).token,f4);
  const download=host.enqueue(65536,{update:true});
  assert(host.cancel(f4));
  assert.equal(host.next(3200),undefined); // F3 still active
  assert(!host.confirm(3300,old,old.offset+old.bytes));
  assert(client.cancel(f3));
  assert.equal(host.next(3300).token,download);
  assert(h.setDemand({}));
  assert.equal(host.pending,0);
  assert(!host.enqueue(30));
  assert.equal(h.plan(3300).videoBps,1760000);
}

// No ACK for 2.5/3 seconds, then a 15-second lease expiry. No burst
// on refresh, no surprise resume from a stale offset, no blocked cancellation.
{
  const h=new ProcessBudget(2200000).open(session);
  assert(h.update(grant,0));
  for (const role of ["host","client"]) {
    const sender=h.sender(role);
    for (let i=0;i<8;i++) assert(sender.enqueue(1000000));
    assert(!sender.enqueue(1));
    assert(sender.next(0));
  }
  const host=h.sender("host"), client=h.sender("client");
  assert(host.next(2499) && client.next(2499));
  assert.equal(host.next(2500),undefined); // still pacing the previous dispatch
  assert(host.next(2550)); // stalled job does not block the third job
  assert(client.next(2550));
  assert(client.next(3000));
  assert.equal(host.next(3000,{control:40}).kind,"control");
  assert.equal(host.next(3000,{release:40}).kind,"release");
  assert.equal(host.next(3000,{audio:160}).kind,"audio");
  assert.equal(host.next(15000,{control:20}),undefined);
  assert(h.update({...grant,version:2,expires:30000},15000));
  assert(client.next(15000)); // unsent jobs remain eligible after renewal
  h.close();
  assert.equal(host.pending+client.pending,0);
}
console.log("08A 1/2/4 traffic, service isolation, priority, B07 file offsets and lease expiry passed");
