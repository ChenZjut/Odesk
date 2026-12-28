import assert from "node:assert/strict";
import {mkdtemp,readFile,readdir,writeFile,rm,truncate} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {createHash,randomBytes} from "node:crypto";
import {Transfers,filesActive} from "../tools/files.mjs";
import {fileOnly} from "../tools/file-only.mjs";
import {screenActive,stageUpdate} from "../tools/background.mjs";
import {fixture} from "../tools/fixture.mjs";

const digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const sizes=[0,4097,16777216,33554432,65536];
const expected=["e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "d476a4731833178393a56a59f25f11442e20a36b024e7da10526be88080e2976",
  "c5fcbf0ee4cb1d44aaa6ffc8b694d7fee588f437c7256c34a82542cbd81aa8b3",
  "49846c53391e0e04d2878b739410bf86a55458a1f6ab3094df9432df3cc60a13",
  "f6bcf5e5c2563c6c4fe77b0e848ab1b8433f395ff9198b335485677a08a8bcff"];
const folder=await mkdtemp(join(tmpdir(),"资料 01-")),path=name=>join(folder,String(name));
const owner={};
function make(id,limit=sizes[id]) {
  const kind=id===4?"clipboard":"file";
  return [{id:id+1,kind,send:path(id)},{id:id+1,kind,receive:path("样本"+id),limit}];
}
async function exchange(a,b,g) {
  for (const [src,dst] of [[a,b],[b,a]]) {
    const msg=await src.next(g);
    if (msg) await dst.accept(g,msg);
  }
}
async function drain(a,b,g) {
  for (let i=0;i<10000 && (!a.done || !b.done);i++) await exchange(a,b,g);
  assert(a.done && b.done);
  await Promise.all([a.close(),b.close()]);
  assert(!filesActive());
}
try {
  for (let i=0;i<5;i++) {
    const bytes=Buffer.alloc(sizes[i]);
    for (let n=0;32*n<bytes.length;n++)
      createHash("sha256").update("02C-v1/F"+i+"/"+String(n).padStart(8,"0")).digest().copy(bytes,32*n);
    assert.equal(digest(bytes),expected[i]);
    await writeFile(path(i),bytes);
  }
  const trace=[];
  const [a,b]=[0,1].map(k=>new Transfers([0,1,2,3,4].map(i=>make(i)[i===3?1-k:k]),
    e=>trace.push(e)));
  for (const t of [a,b]) { t.claim(true); await t.begin(owner,1); }
  for (let i=0;i<30;i++) await exchange(a,b,1);
  for (const t of [a,b]) assert(t.results.slice(2,4).every(j=>j.offset>0));
  const lost=await a.next(1);
  await b.accept(1,lost);
  const stale=await b.next(1);
  for (const t of [a,b]) {
    t.pause();
    assert.throws(()=>t.begin({},2));
    await t.begin(owner,2);
    assert.throws(()=>t.begin(owner,2));
  }
  assert.equal(await a.accept(1,stale),false);
  await drain(a,b,2);
  for (const t of [a,b]) assert(t.results.every(j=>j.state==="complete" && !j.cleanup));
  for (let i=0;i<5;i++) assert.equal(digest(await readFile(path("样本"+i))),expected[i]);
  assert(trace.some(e=>e.state==="sending" && e.generation===2 && e.offset>0));
  console.log("12B F0–F4 simultaneous disk transfers, durable prefix, lost and stale receipts passed");

  for (const test of ["conflict","limit","truncate","corrupt","cancel","source","final"]) {
    const [send,receive]=make(4,test==="limit"?1:sizes[4]);
    send.send=path("send");
    if (test!=="conflict") receive.receive=path(test);
    await writeFile(send.send,await readFile(path(4)));
    const a=new Transfers([send]),b=new Transfers([receive]);
    for (const t of [a,b]) await t.begin(owner,1);
    await exchange(a,b,1);
    await exchange(a,b,1);
    let g=1;
    if (test==="truncate") await truncate(send.send,sizes[4]-1);
    if (test==="source") await writeFile(send.send,randomBytes(sizes[4]));
    if (test==="corrupt") {
      const tmp=(await readdir(folder)).find(n=>n.endsWith(".part"));
      await writeFile(path(tmp),randomBytes(720));
    }
    if (test==="cancel") assert(b.cancel(5) && !b.cancel(5));
    if (test==="final") {
      for (let i=0;i<100 && !b.results[0].state.includes("complete");i++) {
        await b.accept(1,await a.next(1));
        if (b.results[0].state!=="complete") await a.accept(1,await b.next(1));
      }
      assert.equal(b.results[0].state,"complete");
      await b.next(1); // final receipt lost
    }
    if (["source","corrupt","cancel","final"].includes(test)) {
      g=2;
      for (const t of [a,b]) { t.pause(); await t.begin(owner,g); }
    }
    await drain(a,b,g);
    for (const t of [a,b]) assert.equal(t.results[0].state==="complete",test==="final",test);
    if (test==="conflict" || test==="final") assert.equal(digest(await readFile(receive.receive)),expected[4]);
    else await assert.rejects(readFile(receive.receive),{code:"ENOENT"});
  }
  const update=await readFile(path(1)),leave=screenActive(),calls=[];
  const download=stageUpdate({size:update.length,sha256:expected[1],receive:path("download"),
    async readRange(pos,n) { calls.push(pos); return update.subarray(pos,pos+n); }});
  await sleep(125);
  assert.deepEqual(calls,[]);
  leave();
  assert.equal((await download).state,"complete");
  assert.deepEqual(calls,[0,4096]);
  await assert.rejects(stageUpdate({size:1,sha256:expected[1],receive:path("bad"),
    readRange:()=>Buffer.from([1])}));
  await assert.rejects(readFile(path("bad")),{code:"ENOENT"});

  const out=resolve(process.argv[2]),ip="127.0.0.1";
  const keys=await Promise.all(["left","right"].map(s=>fixture(s,out)));
  for (const mode of ["deny","mismatch","resume"]) {
    const invitation=randomBytes(16).toString("hex");
    let interrupted=false;
    const events=[];
    const batches=keys.map((_,k)=>new Transfers([1,4].map((id,i)=>k===i?make(id)[0]:
      {...make(id)[1],receive:path("direct"+id),...mode==="mismatch" && k===1?{id:7}:{}}),
      e=>{
        events.push(e);
        if (mode==="resume" && k===0 && !interrupted && e.state==="receiving" && e.offset>0) {
          interrupted=true;
          peers[0].pause();
        }
      }));
    const peers=keys.map((self,k)=>fileOnly({self,peer:keys[1-k],invitation,batch:batches[k],
      approve:()=>k===1 || mode!=="deny"}));
    const listener=await peers[0].listen(ip);
    try {
      const done=peers[1].connect({address:ip,port:listener.port});
      if (mode!=="resume") {
        await assert.rejects(done);
        await assert.rejects(readFile(path("direct1")),{code:"ENOENT"});
      } else {
        await assert.rejects(done);
        assert(interrupted);
        for (let i=0;i<100 && batches[0].generation;i++) await sleep(20);
        const result=await peers[1].connect({address:ip,port:listener.port});
        assert(result.every(t=>t.state==="complete"));
        assert(events.some(e=>e.generation===2 && e.state==="sending" && e.offset>0));
        for (const id of [1,4]) assert.equal(digest(await readFile(path("direct"+id))),expected[id]);
      }
    } finally {
      await listener.close();
      await Promise.all(peers.map(p=>p.stop()));
    }
  }
  assert(!(await readdir(folder)).some(n=>n.endsWith(".part")));
  console.log("12B conflict, disk integrity, cancellation, update deferral and mutual TLS file-only passed");
} finally {
  await rm(folder,{force:true,recursive:true});
}
