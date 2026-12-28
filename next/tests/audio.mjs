import assert from "node:assert/strict";
import {resolve,join} from "node:path";
import {pair} from "../tools/screen.mjs";
import {startRelay} from "./relay.mjs";

const out=resolve(process.argv[2]);
const binary=join(out,process.platform==="win32"?"screen_test.exe":"screen_test");
const enabled={host:{audio:3},client:{audio:3}};
await pair(out,binary,[["reject",true,true],["normal",false,false],["downgrade",true,true]],
  (mode,h,c)=>{
    for (const peer of [h,c]) assert.deepEqual(peer.sound,{sent:0,received:0,played:0,reserved:0,generation:0},mode);
  },enabled);

for (const mask of [1,2]) {
  await pair(out,binary,[["audio",false,true]],(_,h,c)=>{
    const [source,sink]=mask===1?[h,c]:[c,h];
    assert.ok(source.sound.sent>=180 && sink.sound.played>=160);
    assert.equal(source.sound.received+source.sound.played+sink.sound.sent,0);
    assert.equal(source.sound.reserved,mask===1?120000:92000);
  },{host:{audio:mask},client:{audio:3}});
}
for (const link of ["direct","TURN","loss"]) {
  const turn=link!=="direct";
  const profile=link==="loss"?{kind:"L",phase:1800,round:1}:undefined;
  const relay=turn?await startRelay(out,profile):null;
  try {
    await pair(out,binary,[["audio",turn,true]],(mode,h,c)=>{
      console.log("12A",link,h.sound,c.sound);
      for (const peer of [h,c]) {
        assert.equal(peer.frames,7);
        assert.ok(peer.sound.sent>=180 && peer.sound.played>=160);
        assert.ok(peer.sound.received>=90 && peer.sound.reserved===212000);
      }
      assert.ok(h.sound.received<=c.sound.sent && c.sound.received<=h.sound.sent);
    },{...enabled,client:{audio:3,onWeakReady:profile?()=>relay.ready():undefined},route:()=>relay?.uri});
    if (turn) console.log("12A relay",relay.stats());
    if (profile) assert.ok(relay.stats().lost>0 && relay.stats().affected>50);
  } finally { await relay?.close(); }
}
