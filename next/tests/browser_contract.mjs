// 06A. Only localhost fixtures, including the failure paths before an RTC handshake.
import assert from "node:assert/strict";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {serve} from "../tools/browser.mjs";
import {background} from "../tools/background.mjs";

const out = resolve(process.argv[2]);
const asset = name => import(pathToFileURL(resolve(out,"web",name+".mjs")));
const {point,pointerHint,Pictures,videoFormats,compatibleVideo} = await asset("session");
{
  const p={epoch:2,w:640,h:360,width:640,height:359}, rect={width:640,height:480};
  const hint={mode:1,x:65535,y:65535,epoch:2};
  assert.deepEqual(pointerHint(rect,p,hint,false),{x:639,y:418});
  assert.equal(pointerHint(rect,p,hint,true),undefined);
  assert.equal(pointerHint(rect,p,{...hint,epoch:1},false),undefined);
  assert.deepEqual(pointerHint(rect,p,{...hint,mode:2},true),{embedded:true});
}
assert.equal(videoFormats(),null);
assert.equal(videoFormats({getCapabilities(){throw new Error();}}),null);
assert.deepEqual(videoFormats({getCapabilities:()=>({codecs:["H264","hevc","H265","AV1","VP9"]
  .map(c=>({mimeType:"video/"+c,clockRate:90000}))})}),["h264","h265","av1"]);
const avcAnswer="v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 102\r\na=recvonly\r\na=rtpmap:102 H264/90000\r\n";
assert.ok(compatibleVideo(avcAnswer));
for (const bad of [avcAnswer.replace(" 9 "," 0 "),avcAnswer.replace("H264","AV1"),
  avcAnswer.replace("H264","H265"),avcAnswer.replace("recvonly","inactive"),avcAnswer+avcAnswer])
  assert.ok(!compatibleVideo(bad));
const {identity,scope,verify,unhex} = await asset("binding");
const rect = {left:5,top:8,width:640,height:480};
const pic = {w:640,h:360,width:639,height:359};
{
  const q=new Pictures(),fallback=new Pictures();
  const make=serial=>({...pic,serial,epoch:1,stamp:47721857n+BigInt(serial),key:serial===1});
  const frame=n=>({width:640,height:360,rtpTimestamp:Number(make(n).stamp*90n & 0xffffffffn)});
  for (const p of [q,fallback]) {
    assert.ok(p.add(make(1)));
    assert.equal(p.take(frame(2)),undefined);
  }
  fallback.take({width:640,height:360});
  fallback.add(make(2));
  fallback.take(frame(2));
  assert.equal(fallback.depth,1);
  q.take(frame(1));
  for (let i=2;i<=5;++i) q.add(make(i));
  assert.deepEqual(q.take(frame(4)),{skipped:[make(2),make(3)],picture:make(4)});
  assert.equal(q.take(frame(3)),undefined);
  q.retry();
  assert.equal(q.add(make(6)),false);
  assert.equal(q.head,undefined);
  assert.ok(q.add({...make(7),epoch:2,key:true}));
  assert.throws(()=>q.add({...make(8),epoch:3,key:true}));
}
assert.deepEqual(point(rect,pic,5,68),[0,0]);
assert.deepEqual(point(rect,pic,643,426),[65535,65535]);
for (const [x,y] of [[5,67],[644,100],[10,427],[4,68],[645,428]])
  assert.equal(point(rect,pic,x,y),undefined);

const client = await identity(), host = await identity(), service = await identity();
const local = {client:client.raw,host:host.raw,service:service.raw,token:"fresh",
  id:"123456789",viewOnly:false,offer:"one",answer:"two"};
const expected = await scope(local);
for (const change of [{viewOnly:true},{visit:1},{visit:2},{id:"987654321"},{token:"other"},{offer:"x"},{answer:"y"}])
  assert.notDeepEqual((await scope({...local,...change})).channel,expected.channel);
assert.equal(client.signer.extractable,false);
assert.throws(() => unhex("zz",1));
await assert.rejects(verify(host.raw,"00".repeat(64),expected.channel));
await assert.rejects(serve(out,{address:"0.0.0.0"}));

const messages = [];
const fixture = {event:line => messages.push(line),mode:() => { throw Error("unexpected login"); }};
const {url,id,password,server} = await serve(out,{fixture});
const submit = (action,data,origin=url) => fetch(url+"/api/"+action,{
  method:"POST",headers:{origin,"Content-Type":"application/json"},body:JSON.stringify(data)
});
const data = {id,password,client:client.raw,viewOnly:true};
async function status(want,...args) {
  const response = await submit(...args);
  assert.equal(response.status,want);
  return response.json();
}
try {
  assert.equal((await fetch(url+"/recent.mjs")).status,403);
  await status(403,"offer",data,"https://example.invalid");
  await status(403,"approve",data);
  assert.equal((await status(410,"offer",{...data,entry:"resume"})).reason,"resumeExpired");
  assert.equal((await status(410,"offer",{...data,entry:"pair"})).reason,"pairExpired");
  assert.equal((await status(410,"offer",{...data,entry:"assist"})).reason,"assistExpired");
  await status(410,"wake",{token:"old"});
  await status(400,"offer",{...data,viewOnly:0});
  await status(400,"offer",{...data,client:"x".repeat(25000)});
  const {token} = await status(200,"offer",data);
  assert.equal(await background(4096,undefined,true),false);
  await status(409,"offer",data);
  await status(403,"cancel",{token:"other"});
  await status(409,"prove",{token,signature:"00".repeat(64)});
  await status(400,"answer",{token,answer:"v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n"});
  await status(403,"cancel",{token});
  const second = await status(200,"offer",data);
  assert.notEqual(token,second.token);
  await status(403,"cancel",{token});
  await status(200,"cancel",{token:second.token});
  assert.equal(await background(4096,undefined,true),true);
  assert.deepEqual(messages,["failed /api/answer invalid negotiation","idle","idle"]);
  for (let i=0;i<6;i++) await status(403,"offer",{...data,id:"000000000"});
  await status(429,"offer",data);
  console.log("06A boundaries passed: geometry, scope, same origin, limits, SDP, cancellation, stale attempts");
} finally {
  server.closeAllConnections();
  server.close();
}
