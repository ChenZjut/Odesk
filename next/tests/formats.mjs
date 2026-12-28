import assert from "node:assert/strict";
import {join,resolve} from "node:path";
import {codecPrefix,candidates,inspect,measure} from "../tools/codecs.mjs";
import {pair} from "../tools/screen.mjs";
import {startRelay} from "./relay.mjs";

const out=resolve(process.argv[2]);
const binary=join(out,process.platform==="win32"?"screen_test.exe":"screen_test");
const paths=(masks,codec="auto")=>({codec,masks});
for (const settings of [{codec:"H265"},{codec:"auto\nwatch"},{width:1919},{fps:0},
  {width:4096,height:4096},{masks:[512,0,0]},{masks:[1,2,3]}])
  assert.throws(()=>codecPrefix(settings),RangeError);
for (const os of ["win32","darwin","linux"]) {
  assert.ok(candidates(os,true,2).length);
  assert.ok(candidates(os,false,3).includes(8));
  assert.ok(!candidates(os,true,2).includes(8));
}
assert.equal((await measure(join(out,"absent-09a"),[])).reason,"missing");
assert.equal(await inspect(join(out,"absent-09a"),"client"),undefined);
const trial=(stdout,error)=>measure("fixture",[2,1,1,1920,1080,30],700,async (_,argv,options)=>{
  assert.deepEqual(argv,["trial","2","1","1","1920","1080","30"]);
  assert.equal(options.timeout,700);
  if (error) throw {...error,stdout};
  return {stdout};
});
assert.equal((await trial("ok 100 233")).reason,"ok");
assert.equal((await trial("ok 100 234")).reason,"too_slow");
assert.equal((await trial("ok 1501 1")).reason,"startup_slow");
assert.equal((await trial("ok 0 1 extra")).reason,"invalid_result");
assert.equal((await trial("",{killed:true})).reason,"timeout");
assert.equal((await trial("driver details",{code:99})).reason,"worker_failed");
for (const code of ["init","device","bad_pixels","no_output","invalid_stream"])
  assert.equal((await trial(code,{code:2})).reason,code);

async function session(host,client,expected,{repair=false,relay=false,tx,rx}={}) {
  const turn=relay ? await startRelay(out) : undefined;
  try {
    await pair(out,binary,[[repair?"codec-repair":"formats",relay]],(_,a,b)=>{
      const reason=expected ? "stopped" : "no_common_codec";
      for (const side of [a,b]) {
        assert.equal(side.lifecycle.reason,reason);
        assert.equal(side.frames,expected ? (repair ? 6 : 7) : 0);
        if (expected) assert.equal(side.format.codec,expected);
        else assert.equal(side.packets,0);
      }
      if (expected) assert.equal(b.changes,4);
      if (repair) assert.equal(b.lifecycle.requests,1);
      if (tx!==undefined) assert.equal(a.format.backend,tx);
      if (rx!==undefined) assert.equal(b.format.backend,rx);
      console.log("09A",relay?"TURN":"direct",reason,a.format,b.format,b.frames);
    },{host:{codecs:host,deviceFps:host?.fps},client:{codecs:client},route:()=>turn?.uri});
  } finally { await turn?.close(); }
}
await session({}, {},1);
await session({},undefined,1);
await session(undefined,{codec:"h264"},1);
await session({codec:"h265"},{codec:"av1"},0);
await session({},{codec:"h265"},0);
await session({codec:"av1"},undefined,0);
// D3D11VA is never an encoder. A stale positive must be isolated even if the
// optional executable or device has disappeared since the successful trial.
await session(paths([0,64,0]),paths([0,64,0]),1,{tx:0,rx:0});
await session(paths([0,64,0],"h265"),paths([0,64,0]),0);
await session(paths([0,0,256],"av1"),paths([0,0,256]),0,{relay:true});
await session(paths([0,0,256]),paths([0,0,256]),1);
console.log("09A default, strict pins, missing driver, failed startup and relay caps passed");

if (process.argv.includes("--worker")) {
  const record=result=>console.log("trial",result.format,result.backend,result.reason,
    result.firstMs,result.warmMs);
  const host=await inspect(out,"host",{},record);
  const client=await inspect(out,"client",{},record);
  assert.ok(host && client,"build the optional worker first");
  const has=(plan,f)=>!!(plan.masks[f-1]&254);
  const enabled=f=>has(host,f) && has(client,f);
  await session(host,client,enabled(2)?2:enabled(3)?3:1);
  await session(host,client,enabled(3)?3:enabled(2)?2:1,{relay:true});
  await session(host,{...client,codec:"h264"},1);
  await session(host,{codec:"h264"},1,{rx:0});
  if (enabled(2)) {
    // Remove all working decoders and advertise a stale encode-only backend.
    await session({...host,masks:[host.masks[0],host.masks[1],0]},paths([0,2,0]),1,{repair:true,rx:0});
    if (client.masks[1]&256)
      await session(host,paths([0,258,0],"h265"),2,{repair:true,rx:8});
  }
  const cpu=await inspect(out,"host",{codec:"av1",width:640,height:360,fps:15},record);
  if (cpu.masks[2]&256 && client.masks[2]&256) {
    const plan={...cpu,masks:[0,0,256]};
    await session(plan,paths([0,0,256]),3,{tx:8,rx:8});
  }
}
