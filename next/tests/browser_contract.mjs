// 06A. Only localhost fixtures, including the failure paths before an RTC handshake.
import assert from "node:assert/strict";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {serve} from "../tools/browser.mjs";

const out = resolve(process.argv[2]);
const asset = name => import(pathToFileURL(resolve(out,"web",name+".mjs")));
const {point} = await asset("session");
const {identity,scope,verify,unhex} = await asset("binding");
const rect = {left:5,top:8,width:640,height:480};
const pic = {w:640,h:360,width:639,height:359};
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
  await status(409,"offer",data);
  await status(403,"cancel",{token:"other"});
  await status(409,"prove",{token,signature:"00".repeat(64)});
  await status(400,"answer",{token,answer:"v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n"});
  await status(403,"cancel",{token});
  const second = await status(200,"offer",data);
  assert.notEqual(token,second.token);
  await status(403,"cancel",{token});
  await status(200,"cancel",{token:second.token});
  assert.deepEqual(messages,["failed /api/answer invalid negotiation","idle","idle"]);
  for (let i=0;i<6;i++) await status(403,"offer",{...data,id:"000000000"});
  await status(429,"offer",data);
  console.log("06A boundaries passed: geometry, scope, same origin, limits, SDP, cancellation, stale attempts");
} finally {
  server.closeAllConnections();
  server.close();
}
