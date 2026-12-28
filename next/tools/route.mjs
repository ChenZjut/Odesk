// 07A development launcher. Never accept commands or key paths over the wire.
import {networkInterfaces} from "node:os";
import {readFileSync} from "node:fs";
import {resolve,dirname,join} from "node:path";
import {pathToFileURL} from "node:url";
import {identity,peerIdentity} from "./path.mjs";
import {target,NetworkError,NetworkSettings,requireRoute as check} from "./network.mjs";
import {connectID,probe} from "./connect.mjs";
import {rendezvous} from "./rendezvous.mjs";
import {Transfers} from "./files.mjs";
import {single,stream} from "./screen.mjs";
import {pictureStore,scenes} from "./picture.mjs";
import {inspect} from "./codecs.mjs";
import {nearby,publish} from "./nearby.mjs";
import {openMeter,readMeter} from "./meter.mjs";

function interfaces() {
  const all = Object.values(networkInterfaces()).flat().filter(n=>!n.internal && !n.scopeid);
  const addresses = [];
  for (const {address} of all) {
    try { addresses.push(target(address).address); } catch { /* link-local */ }
  }
  return [...new Set(addresses)].slice(0,4);
}

// Interface changes can invalidate signaling without invalidating ICE.
// An explicitly selected NIC must never be replaced by an unselected one.
function watchNetwork(profile,initial,change) {
  let last=initial;
  const timer=setInterval(()=>{
    let values;
    try {
      const local=Object.values(networkInterfaces()).flat().map(n=>n.address);
      values=profile.addresses ? profile.addresses.filter(ip=>local.includes(ip)):interfaces();
    } catch { return; }
    if (JSON.stringify(values)===JSON.stringify(last)) return;
    change(!values.length?"offline":last.length?"changed":"online",values);
    last=values;
  },1000);
  return ()=>clearInterval(timer);
}

export async function launch(out,action,file,signal,report=console.log) {
  const profile=JSON.parse(readFileSync(file,"utf8"));
  const root=dirname(resolve(file)),folder=resolve(root,profile.folder??".");
  // Keep each deployment independent. A local report never loads the keys,
  // opens a listener or creates an empty database when the path is wrong.
  const statsFile=()=>profile.statsFile===undefined ? resolve(file)+".routes.sqlite" :
    resolve(root,profile.statsFile);
  if (action==="stats") {
    check(profile.statsFile!==false && !profile.synthetic,"stats-disabled");
    try { return readMeter(statsFile()); }
    catch { throw new NetworkError("stats-unavailable"); }
  }
  const {network="both",id,actor="darwin",viewOnly=true,role}=profile;
  check(["ip","both","id"].includes(network) && typeof viewOnly==="boolean","invalid-profile");
  const replay=action==="replay";
  // Only production native profiles auto-probe the high-refresh tier.
  // Keep older/replay profiles and explicitly limited devices unchanged.
  const autoFast=!replay && !profile.wall && ((profile.sceneMask??7)&4) &&
    (profile.codecFps??120)===120;
  const {deviceFps=autoFast?120:60,requestedFps=deviceFps===120?120:60}=profile;
  check([requestedFps,deviceFps].every(v=>Number.isInteger(v) && v>=1 && (v<=60 || v===120)),"invalid-profile");
  const limits={requestedFps,deviceFps};
  if (["ip-client","ip-host","connect"].includes(action)) {
    const side=action==="connect" ? role : action==="ip-host" ? "host" : "client";
    check(profile.wall===undefined || profile.wall===false ||
      (profile.wall===true && side==="client" && viewOnly),"invalid-profile");
    limits.wall=profile.wall===true;
    if (profile.transfers!==undefined) {
      check(action==="connect" && !viewOnly && !limits.wall,"files-disabled");
      limits.transfers=new Transfers(profile.transfers,event=>report("file",event));
    }
    for (const k of ["systemAudio","allowMicrophone","muteHost"])
      check(profile[k]===undefined || typeof profile[k]==="boolean","invalid-profile");
    check(!profile.muteHost || profile.systemAudio,"invalid-profile");
    if (!viewOnly && !limits.wall) limits.audio=side==="host" ?
      (profile.systemAudio?1:0)+(profile.allowMicrophone?2:0)+(profile.muteHost?4:0) :
      actor==="darwin"?3:0;
    check(profile.scene===undefined || scenes.includes(profile.scene),"invalid-profile");
    check(profile.sceneMask===undefined || [1,3,5,7].includes(profile.sceneMask),"invalid-profile");
    check(profile.temporary===undefined || typeof profile.temporary==="boolean","invalid-profile");
    limits.scene=profile.scene;
    limits.sceneMask=profile.sceneMask;
    limits.temporary=profile.temporary;
    limits.report=report;
    limits.codecs=await inspect(out,side,{codec:profile.videoCodec,width:profile.codecWidth,
      height:profile.codecHeight,fps:profile.codecFps??deviceFps},result=>report("codec",result));
    if (profile.deviceFps===undefined && limits.codecs?.fps!==120) {
      limits.deviceFps=60;
      if (profile.requestedFps===undefined) limits.requestedFps=60;
    }
    signal?.throwIfAborted();
  }
  const binary=join(out,(replay ? "screen_test":"screen")+(process.platform==="win32"?".exe":""));
  if (["find","ip-client","ip-host"].includes(action)) {
    check(network!=="id","ip-disabled");
    const discovery = address=>({network,address,signal,publish:profile.publish,find:action==="find",
      permitted:ip=>profile.trustedAddress===ip &&
        Object.values(networkInterfaces()).flat().some(n=>n.address===ip)});
    if (action==="find") return nearby(discovery(profile.trustedAddress));
    const host=action==="ip-host";
    const listeners=profile.listeners;
    const to=host ? listeners?.[0] : target(profile.destination);
    check(to && (!host || Array.isArray(listeners)),"invalid-interface");
    return single(out,binary,"watch",folder,host,to.address,to.port,
      port=>report("listening",port),actor,!viewOnly,profile.udpPorts,host?listeners:undefined,
      async l=>publish(discovery(l.address),l.port).catch(()=>report("discovery-unavailable")),limits);
  }
  check(network!=="ip","id-disabled");
  check(["server","check","connect","replay"].includes(action),"invalid-action");
  const synthetic=profile.synthetic===true;
  if (action==="connect" || replay) check(replay===synthetic,"profile-mismatch");
  const {signLogin} = await import(pathToFileURL(join(out,"web/login.mjs")));
  const self=await identity(readFileSync(join(folder,"public.crt")),readFileSync(join(folder,"private.pem")),signLogin);
  const readPeer=name=>peerIdentity(readFileSync(join(folder,name+".crt")));
  const service=action==="server"?self:readPeer("service");
  const enrollment=({id,actor="darwin",viewOnly=true,host="host",client="client",traffic})=>{
    check(typeof viewOnly==="boolean" && ["darwin","win32"].includes(actor),"invalid-profile");
    return {id,mode:"id",pin:service.pin,actor,viewOnly,screen:true,synthetic,traffic,
      host:action!=="server" && role==="host" ? self:readPeer(host),
      client:action!=="server" && role==="client" ? self:readPeer(client)};
  };
  if (action==="server") {
    const {bind,port=52888,turn,relayIPs,stun,maxRelays,relayBps,mappedOnly}=profile;
    check(!turn || typeof profile.secretFile==="string","turn-secret");
    const secret=turn ? readFileSync(resolve(root,profile.secretFile),"utf8").trim():undefined;
    const records=(profile.devices??[profile]).map(enrollment);
    const relayState=!synthetic && turn ?
      resolve(root,profile.relayState??"odesk-relay.sqlite"):undefined;
    const meter=synthetic || profile.statsFile===false ? undefined : openMeter(statsFile());
    try {
      const server=await rendezvous(bind,self,records,
        {port,turn,relayIPs,stun,maxRelays,relayBps,relayState,mappedOnly,secret,meter});
      report("ready",server.port);
      return {...server,async close() {
        try { await server.close(); } finally { meter?.close(); }
      }};
    } catch (e) { meter?.close(); throw e; }
  }
  const proxy=profile.proxy ? {...profile.proxy}:undefined;
  if (proxy?.passwordFile) proxy.password=readFileSync(resolve(root,proxy.passwordFile),"utf8").trimEnd();
  const opts={role,record:enrollment({id,actor,viewOnly}),self,service,signal,binary,network,
    server:profile.server,addresses:profile.addresses??interfaces(),udpPorts:profile.udpPorts,deviceBps:profile.deviceBps,
    proxy,allow:profile.allow,forceRelay:profile.forceRelay,relayBind:profile.relayBind,
    turnCA:profile.turnCA ? readFileSync(resolve(root,profile.turnCA)):undefined,
    onRoute:({session,display,permission,...safe})=>report("route",safe)};
  if (action==="check") {
    const settings = new NetworkSettings();
    await settings.apply({...profile,network},()=>probe(opts));
    return "verified";
  }
  opts.recovery=true;
  if (replay) {
    const began=performance.now();
    return connectID(opts,async (ep,route)=>{
      const setupMs=Math.round(performance.now()-began);
      const result=await stream(ep,viewOnly ? "normal":"control",limits);
      check(result.frames===7 && result.changes===4 && result.packets>result.frames &&
        result.opens===(role==="host" ? 1:0),"replay-failed");
      return {synthetic:true,route,setupMs,frames:result.frames,packets:result.packets};
    });
  }
  check(role==="host" ? process.platform==="win32" : process.platform===actor,"unsupported-platform");
  opts.watch=change=>watchNetwork(profile,opts.addresses,change);
  return connectID(opts,ep=>{
    if (role==="client" && !limits.wall && !limits.temporary)
      limits.preferences=pictureStore(folder,opts.record,report);
    return stream(ep,"watch",limits);
  });
}

if (import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [base,action,file]=process.argv.slice(2);
  const abort=new AbortController();
  if (action==="server" || action==="find" || action==="check") process.once("SIGINT",()=>abort.abort());
  try {
    const result=await launch(resolve(base),action,file,abort.signal);
    if (action==="server") {
      if (!abort.signal.aborted) await new Promise(resolve=>abort.signal.addEventListener("abort",resolve,{once:true}));
      await result.close();
      } else console.log(action==="stats"?JSON.stringify(result,null,2):result);
  } catch (e) {
    console.error(abort.signal.aborted ? "cancelled" : e instanceof NetworkError ? e.message :
      e.code==="EADDRINUSE" ? "port-in-use":"setup-failed");
    process.exitCode=1;
  }
}
