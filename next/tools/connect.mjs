import {isIP} from "node:net";
import {Endpoint,dial,scope,signature} from "./path.mjs";
import {NetworkError,target,authority,iceLine,requireRoute as check} from "./network.mjs";
import {turnLink} from "./turn-link.mjs";
import {policy,hex,nonce,selected,description,binding,receive,send} from "./routes.mjs";

const roles = ["host","client"];
const peer = i => roles[1-i];
function hello(options,probe) {
  const {role,self,record:r,service} = options;
  const i = roles.indexOf(role);
  const allowed = policy(options);
  check(i >= 0 && r.mode === "id" && /^\d{9}$/.test(r.id) && service.pin.equals(r.pin) &&
    self.pin.equals(r[role].pin) && !self.pin.equals(r[peer(i)].pin),"identity");
  return {id:r.id,role,other:hex(r[peer(i)].pin),view:!!r.viewOnly,actor:r.actor,
    synthetic:!!r.synthetic,nonce:nonce(),probe,...allowed};
}
export async function probe(options) {
  const msg = hello(options,true);
  return dial(target(options.server),options.self,options.service,async io => {
    send(io,"hello",msg);
    check(await receive(io,"verified") === true,"identity");
  },options.signal,options.proxy);
}

function permitted(msg,i,{route,nonces}) {
  check(nonces.length===2 && nonces[i]===msg.nonce && nonces[0]!==nonces[1] &&
        /^[a-f0-9]{64}$/.test(nonces[1-i]),"identity");
  if (route.kind === "direct") {
    check(msg.direct.includes(route.bind[i]) && route.bind.length===2 &&
      route.bind.every(ip => isIP(ip) && isIP(ip)===route.family && target(ip).address===ip) &&
      (!route.stun || isIP(target(route.stun,3478).address)===route.family),"direct-policy");
  } else {
    check(msg.relays.includes(route.kind) && Array.isArray(route.relayIPs) &&
      route.relayIPs.length && route.relayIPs.every(ip => isIP(ip)),"relay-policy");
  }
}

async function authenticate(io,ep,options,channel) {
  const {self,record:r,signal} = options;
  const expected = scope(r,channel);
  ep.io.send(hex(channel));
  ep.io.send(r.actor);
  if (r.screen) ep.io.send(r.viewOnly ? "view":"control");
  const challenge = await ep.io.read();
  check(/^[0-9a-f]{456}$/.test(challenge),"authentication");
  send(io,"challenge",challenge);
  const other = await receive(io,"challenge");
  check(other!==challenge && /^[0-9a-f]{456}$/.test(other),"authentication");
  const own = await signature(self,challenge,expected);
  send(io,"proof",await signature(self,other,expected));
  const [service,remote] = await receive(io,"proof");
  check([service,remote].every(v => /^[0-9a-f]{258}$/.test(v)),"authentication");
  signal?.throwIfAborted();
  ep.io.send(service+(ep.role==="host" ? own+remote : remote+own));
  check(await ep.io.read()==="authenticated","authentication");
  send(io,"bound");
  check(await receive(io,"bound")===true,"authentication");
  signal?.throwIfAborted();
  ep.state = "connected";
}

async function attempt(io,socket,options,msg,plan,run) {
  const {role,record:r,proxy,signal,onRoute} = options;
  const {route,nonces,ticket} = plan;
  const host = role==="host", i = host ? 0:1;
  permitted(msg,i,plan);
  const relay = route.kind!=="direct";
  const info = {kind:route.kind,family:route.family,peerTransport:"udp"};
  onRoute?.({...info,stage:"trying"});
  let link,ep,reason;
  const abort = () => {
    if (ep?.state === "connected") ep.process.stdin.end();
    else ep?.process.kill();
    link?.close();
  };
  const exchange = async (step,value) => {
    signal?.throwIfAborted();
    send(io,step,value);
    return receive(io,step);
  };
  async function read(step) {
    try {
      const value = await ep.io.read(12000);
      if (!route.mappedOnly || step === "ice") return value;
      // Do not probe overlapping private subnets across independent NATs.
      const lines = Buffer.from(value,"hex").toString("latin1").split("\r\n")
        .filter(l => !l.startsWith("a=candidate:") || l.includes(" typ srflx"));
      if (lines.some(l => l.startsWith("a=candidate:"))) return hex(Buffer.from(lines.join("\r\n")));
      reason = "no-mapping";
      return false;
    }
    catch (e) {
      signal?.throwIfAborted();
      if (ep.process.exitCode === null && !ep.process.killed) ep.process.kill();
      const code = await ep.exit;
      if (code !== 4 && !ep.process.killed) throw e;
      reason = step;
      return false;
    }
  }
  signal?.addEventListener("abort",abort,{once:true});
  try {
    signal?.throwIfAborted();
    if (relay) {
      try { link = await turnLink(route.kind,route.at,ticket,{proxy,signal,ca:options.turnCA}); }
      catch (e) {
        if (!(e instanceof NetworkError) || !["tcp-connect","proxy-connect","proxy-closed"].includes(e.message))
          throw e;
        reason = e.message;
      }
    }
    if (!reason) {
      const family = relay ? isIP(target(route.at,3478).address):0;
      const preferred = family && family !== isIP(socket.localAddress)
        ? options.addresses?.find(ip=>isIP(ip)===family) : undefined;
      const address = relay ? link.bind ?? options.relayBind ?? preferred ?? socket.localAddress : route.bind[i];
      check(isIP(address) && target(address).address===address,"invalid-interface");
      const url = relay ? link.url : route.stun ? "stun:"+authority(target(route.stun,3478)) : "";
      const line = iceLine(options.udpPorts,relay ? 4500:options.directWait??2500,url);
      ep = new Endpoint(options.binary,role);
      ep.exit.catch(()=>{});
      for (const value of ["start",address,r.id,"id",hex(r.pin),hex(r.host.pin),hex(r.client.pin),line])
        ep.io.send(value);
    }
    let offer = !reason && (host || await read("gather"));
    const first = await exchange("offer",offer);
    if (!first) return;
    if (host) {
      offer = description(first,route,1);
      ep.io.send(offer);
    }
    let answer = !host || await read("answer");
    const second = await exchange("answer",answer);
    if (!second) return;
    if (!host) {
      answer = description(second,route,0);
      ep.io.send(answer);
    }
    const pair = await read("ice");
    check(!pair || selected(pair,route.kind),"candidate-policy");
    if (!await exchange("selected",pair)) return;
    check(pair,"candidate-policy");
    const [,local,remote] = pair.split(" ");
    await authenticate(io,ep,options,binding(r,nonces,route,offer,answer));
    const detail = {...info,stage:"connected",local,remote};
    onRoute?.(detail);
    socket.setTimeout(0);
    try { return {value:await run(ep,detail)}; }
    finally { try { send(io,"done"); } catch { /* signaling lost */ } }
  } finally {
    signal?.removeEventListener("abort",abort);
    try { if (ep) await ep.close(); } finally { link?.close(); }
    if (reason) onRoute?.({...info,stage:reason});
  }
}

export async function connectID(options,run) {
  const msg = hello(options,false);
  return dial(target(options.server),options.self,options.service,async (io,socket) => {
    socket.setTimeout(100000,()=>socket.destroy());
    // Prefer the interface that reached this deployment. Never add an
    // interface excluded by policy or expose one through a proxy.
    if (msg.direct.includes(socket.localAddress))
      msg.direct=[socket.localAddress,...msg.direct.filter(ip=>ip!==socket.localAddress)];
    send(io,"hello",msg);
    for (let n=0;n<=7;n++) {
      const plan = await receive(io,"route",n===0 ? 95000:20000);
      check(n<7,"route-limit");
      const outcome = await attempt(io,socket,options,msg,plan,run);
      if (outcome) return outcome.value;
    }
  },options.signal,options.proxy);
}
