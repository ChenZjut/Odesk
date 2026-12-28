import assert from "node:assert/strict";
import {resolve,join} from "node:path";
import {pair} from "../tools/screen.mjs";
import {startRelay} from "./relay.mjs";
const out=resolve(process.argv[2]);
const binary=join(out,process.platform==="win32"?"screen_test.exe":"screen_test");
const backend=process.argv.find(a=>a.startsWith("--backend="))?.split("=")[1];
const av1=backend==="av1";
const encoder=av1 ? 8 : backend ? ["builtin","nvenc","qsv","amf"].indexOf(backend) : 0;
assert.ok(encoder>=0);
const codec=encoder ? "h265" : "h264";
const soft={codec:"av1",width:640,height:360,fps:15,masks:[0,0,256]};
const host=av1 ? {deviceFps:15,codecs:soft} : encoder ? {deviceFps:30,codecs:{codec,masks:[0,1<<encoder,0]}} : {};
const client=av1 ? {codecs:soft} : encoder ? {codecs:{codec,masks:[0,64,0]}} : {};
const relay=await startRelay(out);
try {
  for (const turn of av1 ? [false] : [true,false]) {
    const mode=process.argv.includes("--quick") ? "office-short" : "office";
    await pair(out,binary,[[mode,turn,true]],(_,h,c)=>{
      console.log("10A",turn?"UDP TURN":"direct",h.office,c.presentation);
      assert.equal(h.lifecycle.reason,"stopped");
      assert.equal(c.lifecycle.reason,"stopped");
      assert.equal(h.office.duplicates,16);
      assert.equal(h.office.refinements,1);
      assert.equal(h.office.encoder,encoder);
      assert.equal(h.office.format,av1 ? 3 : encoder ? 2 : 1);
      assert.ok(h.office.bytes>0);
      assert.equal(h.office.wakes,1);
      assert.equal(h.office.pointers,3);
      assert.equal(h.changes,1);
      assert.equal(h.keys,1);
      assert.ok(h.frames>=4 && h.frames<=11); // a congested sender may supersede intermediate scroll steps
      assert.equal(c.presentation.presented,h.frames);
      assert.equal(c.lifecycle.requests,0);
      assert.equal(c.presentation.freezeMs,0);
    },{host,client,route:()=>turn?relay.uri:undefined});
  }
} finally { await relay.close(); }
