import assert from "node:assert/strict";
import {resolve,join} from "node:path";
import {pair} from "../tools/screen.mjs";
import {startRelay} from "./relay.mjs";
const out=resolve(process.argv[2]);
const binary=join(out,process.platform==="win32"?"screen_test.exe":"screen_test");
const relay=await startRelay(out);
try {
  for (const turn of [false,true]) {
    await pair(out,binary,[["restore",turn]],(_,h,c)=>{
      const p=c.presentation;
      console.log("09C restore",turn?"UDP TURN":"direct",p);
      assert.equal(c.lifecycle.reason,"stopped");
      assert.equal(h.lifecycle.reason,"stopped");
      assert.equal(p.resumes,1);
      assert.equal(c.lifecycle.requests,1);
      assert.equal(h.lifecycle.requests,1);
      assert.equal(p.decoded,7);
      assert.equal(p.presented,7);
      assert.equal(h.frames,p.presented);
      assert.ok(p.depth>=1 && p.depth<=2 && p.epochs>=5);
      assert.equal(c.changes,5);
    },{route:()=>turn?relay.uri:undefined,host:{codecs:{}},client:{codecs:{}}});
  }
} finally { await relay.close(); }
