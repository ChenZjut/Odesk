import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {pictureStore} from "../tools/picture.mjs";
import {pair} from "../tools/screen.mjs";
import {startRelay} from "./relay.mjs";

const out=resolve(process.argv[2]),asset=name=>import(pathToFileURL(join(out,"web",name+".mjs")));
const {Scenes}=await asset("scene");
const {encode,decode,Kind,Role,Phase,Reason,receipt}=await asset("wire");
const link={minor:1,local:7n,remote:8n,peer:Role.host,caps:8191};
const owner={s:1n,g:1,p:1,d:9n};
const packet=(s,action)=>s.packet(link,owner,action);
function reply(request,kind,mode,revision,serial=1) {
  const m=decode(request);
  const body=encode(receipt(m,kind===1?Phase.rejected:Phase.completed,kind===1?Reason.denied:Reason.ok));
  const bytes=new Uint8Array(24+body.length),v=new DataView(bytes.buffer);
  bytes.set([79,68,83,49,kind,mode,1,25,25]);
  v.setUint32(12,revision); v.setUint32(16,serial); v.setUint32(20,1037963);
  bytes.set(body,24);
  return bytes;
}
for (const early of [true,false]) {
  const s=new Scenes();
  if (early) s.bind(1);
  s.choose(1);
  assert.equal(s.poll(100),early?"set":undefined);
  const a=early?packet(s,"set"):undefined;
  s.choose(2);
  let sent=Number(s.poll(200)==="set");
  for (const ms of [300,400]) { s.bind(1); sent+=Number(s.poll(ms)==="set"); }
  assert.equal(sent,1);
  const b=packet(s,"set");
  assert.equal(decode(b).kind,Kind.video);
  assert.equal(decode(b).mode,2);
  assert(s.receive(500,reply(b,1,+early,+early,2),link,owner));
  assert.equal(s.poll(500),"query");
  assert.equal(s.poll(501),undefined);
  assert.deepEqual(packet(s,"query").slice(4),b);
  if (early) assert(!s.receive(600,reply(a,0,1,1),link,owner));
  assert.equal(s.effect.mode,0);
  const answer=reply(b,2,+early,+early,3);
  for (const key of ["g","s","p","d"]) assert(!s.receive(600,answer,link,{...owner,[key]:0}));
  assert(s.receive(610,answer,link,owner));
  assert.equal(s.state,"refused");
  assert.equal(s.effect.mode,+early);
  assert(!s.receive(611,answer,link,owner));
}
{
  const s=new Scenes();
  for (let i=0;i<1000;++i) s.choose(i%3);
  s.bind(2);
  assert.equal(s.poll(0),"set");
  const b=packet(s,"set"),q=Number(decode(b).q);
  assert.equal(q,1000);
  assert.equal(s.poll(2999),undefined);
  assert.equal(s.poll(3000),"query");
  assert(!s.receive(3001,reply(b,0,0,q),link,owner));
  assert.equal(s.poll(4999),undefined);
  assert.equal(s.poll(5000),undefined);
  assert.equal(s.state,"unknown");
  assert(!s.receive(5001,reply(b,2,0,q),link,owner));
  assert.equal(s.poll(6000,true),"query");
  const fresh=packet(s,"query").slice(4);
  assert(!s.receive(6020,reply(b,2,0,q,2),link,owner));
  assert(s.receive(6050,reply(fresh,2,0,q,2),link,owner));
  assert(s.receive(6100,reply(fresh,3,0,q,4),link,owner));
  assert(!s.receive(6200,reply(fresh,3,0,q,3),link,owner));
  s.bind(3);
  assert(!s.receive(6300,reply(b,3,0,q,5),link,owner));
  assert.equal(s.poll(6400),"query");
  s.choose(1); assert.equal(s.poll(6500),"set");
  const c=packet(s,"set");
  assert(!s.receive(6600,reply(c,0,2,q+2,6),link,owner));
  assert(s.receive(6601,reply(c,0,1,q+2,7),link,owner));
  assert.equal(s.effect.mode,1);
}
const folder=mkdtempSync(join(tmpdir(),"odesk-picture-"));
const identity=n=>({pin:Buffer.alloc(32,n)});
const record={mode:"id",...identity(1),host:identity(2),client:identity(3)};
const store=changes=>pictureStore(folder,{...record,...changes});
try {
  const a=store(),old=store();
  assert.equal(a.scene,undefined);
  assert.equal(store({temporary:true}),undefined);
  assert(a.commit("1"));
  assert(!old.commit("2"));
  assert.equal(store().scene,"performance");
  for (const change of [identity(4),{client:identity(4)},{host:identity(4)},{mode:"ip"}])
    assert.equal(store(change).scene,undefined);
  assert(a.commit("clear"));
  assert.equal(store().scene,undefined);
  const binary=join(out,process.platform==="win32"?"screen_test.exe":"screen_test");
  const relay=await startRelay(out);
  try {
    for (const turn of [false,true]) {
      const commits=[];
      await pair(out,binary,[["scene-switch",true]],(_,h,c)=>{
        assert.equal(h.lifecycle.reason,"stopped");
        assert.equal(c.lifecycle.reason,"stopped");
        assert.equal(h.changes,1);
        assert.equal(c.changes,1);
      },{route:()=>turn?relay.uri:undefined,host:{sceneMask:3},client:{preferences:{
        commit(value) { commits.push(value); assert(a.commit(value)); }
      }}});
      assert.deepEqual(commits,["1"]);
      assert.equal(store().scene,"performance");
      console.log("10C",turn?"UDP TURN":"direct","read-only, latest selection, reject, snapshot, save once passed");
    }
  } finally { await relay.close(); }
} finally { rmSync(folder,{recursive:true,force:true}); }
console.log("10C B03 late capabilities, stale receipts, 3+2 s timeout, recheck and preference isolation passed");
