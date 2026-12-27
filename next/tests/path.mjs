import assert from "node:assert/strict";
import {generateKeyPairSync, randomBytes} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {resolve,join} from "node:path";
import {pathToFileURL} from "node:url";
import {identity, Endpoint, directory, hostListener, connectById, connectByIP} from "../tools/path.mjs";

const out = resolve(process.argv[2]);
const {signLogin} = await import(pathToFileURL(join(out,"web/login.mjs")));
const hostIP = process.env.ODESK_TEST_ADDRESS || "127.0.0.1";
const offline = process.env.ODESK_OFFLINE_ONLY === "1";
const binary = join(out, process.platform === "win32" ? "endpoint.exe" : "endpoint");
async function fixture(label) {
  const tmp = mkdtempSync(join(out,"identity-"));
  try {
    const pem = generateKeyPairSync("ec",{namedCurve:"prime256v1"}).privateKey.export({type:"pkcs8",format:"pem"});
    writeFileSync(join(tmp,"key"), pem,{mode:0o600});
    writeFileSync(join(tmp,"req.cnf"),"[req]\ndistinguished_name=dn\n[dn]\nCN=Odesk\n");
    execFileSync("openssl", ["req","-config","req.cnf","-new","-x509","-key","key","-out","cert","-days","1","-subj","/CN="+label],
                 {cwd:tmp,stdio:"pipe"});
    return await identity(readFileSync(join(tmp,"cert")),pem,signLogin);
  } finally { rmSync(tmp,{recursive:true,force:true}); }
}
const client = await fixture("controller"), host = await fixture("device");
client.address = process.env.ODESK_TEST_CLIENT || hostIP;
const pub = ({cert,pin}) => ({cert,pin});
const ip = {mode:"ip",actor:process.platform,pin:randomBytes(32),client:pub(client),host:pub(host)};
const c = new Endpoint(binary,"client"), h = new Endpoint(binary,"host");
assert.notEqual(c.process.pid,h.process.pid);
const waiting=2, connecting=3, viewing=4, ready=5, ended=7;
async function step(ep, cmd, expected, ok = true) {
  const [result, ...raw] = (await ep.command(cmd)).split(" ");
  const [state,cards,markers,streams,frames,keys,acks] = raw.map(Number);
  assert.equal(result,ok ? "ok":"blocked",ep.role+" "+cmd);
  if (expected !== undefined) assert.equal(state,expected,ep.role+" "+cmd);
  return {state,cards,markers,streams,frames,keys,acks};
}
const blocked = (ep,cmd,state) => step(ep,cmd,state,false);
async function cancelHandshake(connect) {
  const abort = new AbortController();
  const pids = [c.process.pid,h.process.pid];
  const interrupted = {...client, async signLogin(...args) {
    // Stop after ICE and hello, before releasing either login proof.
    abort.abort();
    return signLogin(...args);
  }};
  await assert.rejects(connect(interrupted,abort.signal), {name:"AbortError"});
  await device.settled();
  for (const [i,ep] of [c,h].entries()) {
    assert.equal(ep.state,"idle");
    assert.notEqual(ep.process.pid,pids[i]);
    await assert.rejects(ep.command("join"), /unavailable/);
  }
}
async function cycle(connect, scenario) {
  await connect();
  assert.equal(h.state,"connected","login completed before the host was ready for Join");
  assert.equal(c.state,"connected");
  await step(c,"join");
  const card = await step(h,"read",waiting);
  assert.deepEqual(card,{state:waiting,cards:1,markers:0,streams:0,frames:0,keys:0,acks:0});
  await step(c,"read",waiting);
  await blocked(h,"sample",waiting);
  await blocked(h,"input",waiting);
  await blocked(c,"key",waiting);
  if (scenario === "pending") {
    await step(c,"cancel",ended);
    await step(h,"read",ended);
    await step(c,"read",ended);
    await blocked(h,"approve",ended);
  } else if (scenario === "deny") {
    await step(h,"deny",ended);
    await step(c,"read",ended);
  } else if (scenario === "late") {
    await step(h,"approve",connecting);
    await step(h,"input",connecting);
    await step(h,"sample",connecting);
    await step(c,"cancel",ended);
    await step(h,"read",ended);
    for (let i = 0; i < 4; ++i) await step(c,"read",ended);
    await blocked(c,"present",ended);
  } else {
    const notice = await step(h,scenario === "view" ? "view":"approve",connecting);
    assert.equal(notice.markers,1);
    assert.equal(notice.streams,1);
    await step(c,"read",connecting);
    if (scenario !== "frame-first" && scenario !== "view") {
      await step(h,"input",connecting);
      await step(c,"read",connecting);
      await blocked(c,"key",connecting);
    }
    if (scenario !== "cancel") {
      await step(h,"sample",connecting);
      await step(c,"read",connecting);
      await blocked(c,"key",connecting);
      const state = scenario === "view" ? viewing : scenario === "frame-first" ? connecting : ready;
      await step(c,"present",state);
      await step(h,"read",state);
      if (scenario === "frame-first") {
        await blocked(c,"key",connecting);
        await step(h,"input",ready);
        await step(c,"read",ready);
      }
      if (scenario === "view") {
        await blocked(h,"input",viewing);
        await blocked(c,"key",viewing);
      } else {
        for (let i = 1; i <= 32; ++i) await step(c,"key",ready);
        for (let i = 1; i <= 32; ++i) assert.equal((await step(h,"read",ready)).keys,i);
        for (let i = 1; i <= 32; ++i) assert.equal((await step(c,"read",ready)).acks,i);
        await step(c,"repeat",ready);
        assert.equal((await step(h,"read",ready)).keys,32);
        assert.equal((await step(c,"read",ready)).acks,32);
        for (const cmd of ["move","file","display","clip"]) {
          await step(c,cmd,ready);
          assert.equal((await step(h,"read",ready)).keys,32);
          if (cmd !== "move") await step(c,"read",ready);
        }
      }
    }
    if (scenario === "control-first" || scenario === "frame-first") {
      await step(h,"revoke",ended);
      await step(c,"read",ended);
      await step(h,"read",ended);
    } else {
      await step(c,"cancel",ended);
      await step(h,"read",ended);
      await step(c,"read",ended);
    }
  }
  const last = await blocked(h,"sample",ended);
  assert.equal(last.cards+last.markers+last.streams,0);
  await blocked(c,"key",ended);
  await blocked(c,"cancel",ended);
  assert.deepEqual(await Promise.all([c.command("close"),h.command("close")]),["closed","closed"]);
}

let device, site;
try {
  if (!offline) {
    const service = await fixture("site");
    const id = {...ip,mode:"id",id:"001234567",pin:service.pin};
    device = await hostListener(hostIP,h,host,id);
    site = await directory(hostIP,service,[{...id,to:device}]);
    const enrolled = {...pub(service),to:site};
    await assert.rejects(connectById(c,client,{...id,id:"123456789"},enrolled));
    await assert.rejects(connectById(c,client,{...id,host:pub(client)},enrolled), /device changed/);
    await cancelHandshake((self,signal) => connectById(c,self,id,enrolled,signal));
    const byID = () => connectById(c,client,id,enrolled);
    await cycle(byID,"pending");
    await cycle(byID,"control-first");
    await site.close(); site = null;
    await device.close(); device = null;
    await assert.rejects(byID());
  }
  device = await hostListener(hostIP,h,host,ip);
  assert.throws(() => connectByIP(c,client,{...ip,udpRelay:"invalid"},device), /direct IP/);
  await cancelHandshake((self,signal) => connectByIP(c,self,ip,device,signal));
  const byIP = () => connectByIP(c,client,ip,device);
  for (const name of ["deny","cancel","late","view","frame-first"]) await cycle(byIP,name);
} finally {
  if (site) await site.close();
  if (device) await device.close();
  const codes = await Promise.all([h.close(),c.close()]);
  if (codes.some(code => code !== 0)) {
    console.error("endpoint exits",codes);
    process.exitCode = 1;
  }
}
if (!process.exitCode) console.log("04C passed:",offline ? "cold offline IP, 5 attempts, 32 keys" :
  "ID + offline IP, 7 attempts, 64 keys", "pre-login abort, direct ICE, ordered ACKs, duplicate suppressed, clean exit");
