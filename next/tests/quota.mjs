import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,rmSync,rmdirSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {RelayPool,MIN_PAIR_BPS} from "../tools/quota.mjs";
import {LeaseReceiver} from "../tools/lease.mjs";
import {ProcessBudget} from "../tools/traffic.mjs";

let t=0;
const clock=()=>t;
const options={maxRelays:4,clock};
const book=pool=>{
  const seat=pool.reserve();
  seat.bind(1,()=>{});
  return seat;
};
const rate=s=>s.issue(1).budgetBps;
if (process.argv[2]==="worker") {
  const pool=new RelayPool({...options,relayState:process.argv[3]});
  assert.equal(pool.stats().leases,1);
  const seat=book(pool);
  assert.equal(rate(seat),1100000);
  // Simulate a crashed signaling worker with an outstanding hold.
  process.exit(0);
}

{
  const pool=new RelayPool(options);
  const [a,b,c,d]=Array.from({length:4},()=>book(pool));
  assert(!a.prioritize(2,"wall") && !b.prioritize(1,"unknown"));
  assert(b.prioritize(1,"background") && c.prioritize(1,"wall") && d.prioritize(1,"wall"));
  assert.deepEqual([a,b,c,d].map(rate),[1040000,452000,354000,354000]);
  assert(a.prioritize(1,"background") && b.prioritize(1,"active"));
  const shrink=a.issue(1);
  assert.equal(shrink.budgetBps,452000);
  assert(!a.confirm(1,shrink.version-1));
  assert.equal(rate(b),452000);
  assert(a.confirm(1,shrink.version));
  assert.equal(rate(b),1040000);
  assert.equal(pool.stats().reservedBps,2200000);
  for (const p of [a,b,c,d]) p.release();
  pool.close();
}
for (const invalid of [{maxRelays:5},{relayBps:2200001},{relayBps:0},{relayBps:12.5}])
  assert.throws(()=>new RelayPool(invalid),/invalid-capacity/);
for (const limit of [0,1,2,4]) {
  const pool=new RelayPool({...options,maxRelays:limit});
  const pairs=Array.from({length:limit},()=>book(pool));
  assert.throws(()=>book(pool),/relay-busy/);
  for (const p of pairs) assert.equal(rate(p),2200000/limit);
  assert.equal(pool.stats().reservedBps,limit?2200000:0);
  for (const p of pairs) { p.release(); p.release(); assert(!p.issue(1)); }
  assert.equal(pool.stats().leases,0);
  pool.close();
}
{
  const pool=new RelayPool({...options,relayBps:MIN_PAIR_BPS*2+1});
  const a=book(pool),b=book(pool);
  assert.throws(()=>book(pool),/relay-busy/);
  assert.equal(rate(a)+rate(b),MIN_PAIR_BPS*2);
  b.release(false);
  assert.equal(rate(a),MIN_PAIR_BPS+1);
  assert.equal(pool.stats().reservedBps,MIN_PAIR_BPS*2+1);
  t=15000;
  assert.equal(rate(a),MIN_PAIR_BPS*2+1);
  pool.close();
}
for (const ack of [true,false]) {
  t=0;
  const pool=new RelayPool(options);
  const a=book(pool);
  assert.equal(rate(a),2200000);
  const b=book(pool);
  assert.equal(rate(b),0);
  t=10;
  const cut=a.issue(1);
  assert.equal(cut.budgetBps,1100000);
  assert.equal(rate(b),0);
  assert(!a.confirm(2,cut.version) && !a.confirm(1,1));
  if (ack) {
    assert(a.confirm(1,cut.version));
    assert(!a.confirm(1,cut.version));
  } else {
    // Lower renewals must not renew the unacknowledged higher ceiling.
    for (t of [5010,10010,14999]) {
      assert.equal(rate(a),1100000);
      assert.equal(rate(b),0);
      assert.equal(pool.stats().reservedBps,2200000);
    }
    t=15000;
  }
  assert.equal(rate(b),1100000);
  assert.equal(pool.stats().reservedBps,2200000);
  b.prepare();
  b.bind(2,()=>{});
  assert(!b.issue(1) && !b.confirm(1,cut.version));
  assert.equal(b.issue(2).budgetBps,1100000);
  a.release();
  assert.equal(b.issue(2).budgetBps,2200000);
  b.release();
  pool.close();
}
{
  t=0;
  const pool=new RelayPool({clock});
  const a=book(pool);
  rate(a);
  t=18000;
  const b=book(pool);
  assert.throws(()=>a.prepare(),/relay-busy/);
  assert.equal(rate(b),2200000);
  b.release();
  a.prepare();
  a.bind(2,()=>{});
  assert.equal(a.issue(2).budgetBps,2200000);
  pool.close();
}

// Real, independent SQLite connections and a worker that exits without close.
const folder=mkdtempSync(join(tmpdir(),"odesk-node-"));
const file=join(folder,"node.sqlite");
const config={...options,relayState:file};
let pool;
try {
  t=0;
  pool=new RelayPool(config);
  const a=book(pool);
  const child=spawnSync(process.execPath,[process.argv[1],"worker",file],
    {timeout:10000,windowsHide:true,encoding:"utf8"});
  assert.equal(child.status,0,child.error?.message??child.stderr);
  assert.equal(rate(a),1100000);
  assert.throws(()=>new RelayPool({...config,relayBps:900000}),/invalid-capacity/);
  pool.close();
  t=1234;
  pool=new RelayPool(config);
  assert.deepEqual(pool.stats(),{capacityBps:2200000,reservedBps:2200000,leases:2});
  const newcomer=book(pool);
  assert.equal(rate(newcomer),0);
  t=14999;
  assert.equal(rate(newcomer),0);
  t=15000;
  assert.equal(rate(newcomer),2200000);
  assert.equal(pool.stats().leases,1);
  pool.close();
  // A reset of the machine monotonic epoch must not erase a recent grant.
  t=0;
  pool=new RelayPool(config);
  assert.equal(pool.stats().reservedBps,2200000);
  t=15000;
  assert.equal(pool.stats().reservedBps,0);
} finally {
  pool?.close();
  for (const suffix of ["","-wal","-shm","-journal"]) rmSync(file+suffix,{force:true});
  rmdirSync(folder);
}

// Match outstanding challenges even when a rebalance and a response cross.
// Never use receipt time to extend a lease or accept a response for another S.
{
  t=0;
  const requests=[],commands=[],events=[];
  const budget=new ProcessBudget(700000);
  const receiver=new LeaseReceiver({service:"a",key:"binding",role:"host",clock,wall:()=>1700000000000+t,
    processBudget:budget,report:stage=>events.push(stage),onRate:()=>{},
    emit:(op,m)=>requests.push({op,...m}),local:s=>commands.push(s)});
  receiver.switchTo(1,"udp");
  receiver.need(1);
  t=25;
  receiver.request();
  const g={...requests[0],version:1,budgetBps:2200000};
  for (const patch of [{generation:2},{route:2},{key:"other"},{budgetBps:-1},{budgetBps:2200001}])
    assert(!receiver.accept({...g,...patch}));
  assert(receiver.accept(g));
  assert.equal(commands[0],"lease 1 1 1700000014750 560000");
  assert(!receiver.accept(g));
  receiver.ack(1,1);
  assert.equal(receiver.rate,700000);
  assert.equal(requests.at(-1).op,"quota-ack");
  t=5025;
  receiver.tick();
  assert(receiver.accept({...requests[1],version:2,budgetBps:550000}));
  receiver.ack(1,2);
  assert.equal(receiver.rate,550000);
  t=14775;
  receiver.tick();
  assert.equal(receiver.rate,0);
  assert.equal(events.at(-1),"quota-expired");
  t=20025;
  assert(!receiver.accept({...requests[3],version:3,budgetBps:550000}));
  receiver.pause();
  receiver.switchTo(2,"direct");
  assert(!receiver.accept(g));
  receiver.close();
  assert.equal(budget.size,0);
}
{
  t=0;
  const processBudget=new ProcessBudget(1000000);
  const make=service=>{
    const commands=[];
    const receiver=new LeaseReceiver({service,key:"same",role:"host",clock,wall:()=>100000+t,
      processBudget,report:()=>{},onRate:()=>{},local:s=>commands.push(s),
      emit:()=>assert.fail("direct flow consumed node quota")});
    receiver.switchTo(1,"direct");
    receiver.need(1);
    receiver.ack(1,1);
    return {receiver,commands};
  };
  const a=make("a"),b=make("b");
  assert.deepEqual([a.receiver.rate,b.receiver.rate],[1000000,0]);
  a.receiver.tick();
  b.receiver.tick();
  assert.equal(b.commands.length,1);
  a.receiver.ack(1,2);
  b.receiver.tick();
  b.receiver.ack(1,2);
  assert.deepEqual([a.receiver.rate,b.receiver.rate],[500000,500000]);
  b.receiver.close();
  a.receiver.tick();
  a.receiver.ack(1,3);
  assert.equal(a.receiver.rate,1000000);
  a.receiver.close();
}
console.log("08A grants, lost ACK, expiry, contention, process restart, device caps and stale replies passed");
