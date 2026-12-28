// 05A/B development pair. The live executable only accepts "watch". It requires
// physical approval on the source desktop. Test builds cannot capture a desktop.
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {createHash,randomBytes} from "node:crypto";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {isIP} from "node:net";
import {target} from "./network.mjs";
import {Endpoint,hostListener,bindLAN,connectByIP,connectById,directory,identity,peerIdentity} from "./path.mjs";
import {fixture} from "./fixture.mjs";
import {screenActive} from "./background.mjs";
import {attachFiles} from "./file-link.mjs";
import {codecPrefix} from "./codecs.mjs";
import {pictureStore,scenes} from "./picture.mjs";

export async function stream(ep,mode,options) {
  const leave=screenActive();
  try { return await runScreen(ep,mode,options); }
  finally { leave(); }
}

async function runScreen(ep,mode,{requestedFps=60,deviceFps=60,codecs,wall=false,
                                     scene,preferences,sceneMask=7,onWeakReady,audio=0,transfers}={}) {
  if (ep.state !== "connected") throw new Error("not connected");
  if (typeof wall!=="boolean" || (wall && ep.role!=="client")) throw new RangeError("invalid preview");
  if (![requestedFps,deviceFps].every(v=>Number.isInteger(v) && v>=1 && (v<=60 || v===120)))
    throw new RangeError("invalid frame limit");
  const requested=ep.role==="host"?60:requestedFps;
  const rate=requested===60 && deviceFps===60 ? "" : `rate ${requested} ${deviceFps} `;
  const index=scenes.indexOf(scene??preferences?.scene??"office");
  if (index<0 || ![1,3,5,7].includes(sceneMask)) throw new RangeError("invalid picture settings");
  ep.picture=!wall && ep.role==="client" ? preferences : undefined;
  const setting=ep.role==="host" ? sceneMask : wall ? 0 : index+(ep.picture?4:0);
  const prefix=setting===(ep.role==="host"?7:0) ? "" : "picture "+setting+" ";
  if (![0,1,2,3,5,7].includes(audio) || (wall && audio)) throw new RangeError("invalid audio policy");
  const sound=audio ? "sound "+audio+" " : "";
  if (transfers) {
    if (!ep.manage || wall) throw new Error("file attachment unavailable");
    ep.files=attachFiles(ep,transfers);
  }
  ep.io.send((ep.manage ? "managed "+ep.shareBps+" " : "")+(transfers?"files ":"")+sound+prefix+codecPrefix(codecs)+rate+(wall?"wall ":"")+mode);
  let result = (await ep.io.read(200000)).split(" ");
  let probe,cadence,format,presentation,office,game,weak,soundStats;
  if (mode==="audio" && result[0]==="audio-ready") {
    onWeakReady?.();
    result=(await ep.io.read()).split(" ");
  }
  if (result[0]==="sound" && result.length===6) {
    const [sent,received,played,reserved,generation]=result.slice(1).map(Number);
    soundStats={sent,received,played,reserved,generation};
    result=(await ep.io.read()).split(" ");
  }
  const impaired=mode==="weak" || mode==="weak-long" || mode==="weak-av1";
  if (impaired && ep.role==="client" && result[0]==="weak-ready") {
    onWeakReady?.();
    result=(await ep.io.read(125000)).split(" ");
  }
  if (["game","v3"].includes(mode) && ep.role==="client" && result[0]==="game" && result.length===5) {
    const [inputs,feedbackP95,intervalP95,samples]=result.slice(1).map(Number);
    game={inputs,feedbackP95,intervalP95,samples};
    result=(await ep.io.read()).split(" ");
  }
  if (ep.role==="host" && result[0]==="office" && result.length===9) {
    const [duplicates,refinements,pointers,wakes,idle,bytes,format,encoder]=result.slice(1).map(Number);
    office={duplicates,refinements,pointers,wakes,idle,bytes,format,encoder};
    result=(await ep.io.read()).split(" ");
  }
  if (ep.role==="client" && result[0]==="presentation" && result.length===7) {
    const [decoded,presented,depth,epochs,resumes,freezeMs]=result.slice(1).map(Number);
    presentation={decoded,presented,depth,epochs,resumes,freezeMs};
    result=(await ep.io.read()).split(" ");
  }
  if (["formats","codec-repair","texture","lost-release"].includes(mode) && result[0]==="formats") {
    format={codec:Number(result[1]),backend:Number(result[2])};
    const [copies,native,readbacks,converted,uploads,fallbacks,resets]=result.slice(3).map(Number);
    format.transfer={copies,native,readbacks,converted,uploads,fallbacks,resets};
    result=(await ep.io.read()).split(" ");
  }
  if (["cadence","game","v3","weak","weak-long","weak-av1"].includes(mode) && ep.role==="host" && result[0]==="cadence" && result.length===13) {
    const [requested,negotiated,target,capture,acquired,encoded,presented,idle,elapsed,
      minimumTarget,minimumBudgetTarget,finalBudgetTarget]=result.slice(1).map(Number);
    cadence={requested,negotiated,target,capture,acquired,encoded,presented,idle,elapsed,
      minimumTarget,minimumBudgetTarget,finalBudgetTarget};
    result=(await ep.io.read()).split(" ");
  }
  if (impaired && result[0]==="path") {
    weak={format:Number(result[1]),backend:Number(result[2])};
    result=(await ep.io.read()).split(" ");
    if (ep.role==="client" && result[0]==="weak" && result.length===92+Number(result[1])) {
      weak.frames=result.slice(2,92).map(Number);
      weak.feedback=result.slice(92).map(Number);
      result=(await ep.io.read()).split(" ");
    }
  }
  if (mode.startsWith("bench") && result[0] === "probe") {
    const [admit,first,click,ack,feedback,received,acknowledged,sent,played,decoded,done] = result.slice(1).map(Number);
    probe = {admit,first,click,ack,feedback,received,acknowledged,sent,played,decoded,done};
    result = (await ep.io.read()).split(" ");
  }
  const [closed,handles,kib] = (await ep.io.read()).split(" ");
  if (result.length !== 11 || result.shift() !== "screen" || closed !== "closed")
    throw new Error("invalid media result");
  ep.state = "idle";
  const [opens,frames,packets,keys,changes,clean,,requests,freezes,confirmed] = result.map(Number);
  const reason = result[6];
  if (clean !== 1) throw new Error("resources not released or invalid lifecycle: "+mode+" "+ep.role+" "+reason);
  const lifecycle = {reason,requests,freezes,confirmed,handles:Number(handles),kib:Number(kib),pid:ep.process.pid};
  const counts = {opens,frames,packets,keys,changes};
  if (soundStats) counts.sound=soundStats;
  if (weak) counts.weak=weak;
  if (game) counts.game=game;
  if (cadence) counts.cadence = cadence;
  if (format) counts.format = format;
  if (presentation) counts.presentation = presentation;
  if (office) counts.office = office;
  if (probe) counts.probe = probe;
  if (!handles) return {...counts,reason,requests};
  return {...counts,lifecycle};
}

export async function pair(out, binary, scenarios, check, options={}) {
  const host = await fixture("screen-source",out), client = await fixture("screen-viewer",out);
  const site = await fixture("screen-directory",out);
  const pub = ({cert,pin}) => ({cert,pin});
  const h = new Endpoint(binary,"host"), c = new Endpoint(binary,"client");
  const address = "127.0.0.1";
  try {
    for (const [mode,useId,control=false] of scenarios) {
      const r = {mode:useId ? "id":"ip",id:"001234567",screen:true,viewOnly:!control,
                 udpRelay:await options.route?.(), probe:mode.startsWith("bench"),
                 actor:control ? "darwin" : process.platform,
                 pin:useId ? site.pin:randomBytes(32),host:pub(host),client:pub(client)};
      const device = await hostListener(address,h,host,r);
      let lookup, start = performance.now();
      try {
        if (useId) {
          lookup = await directory(address,site,[{...r,to:device}]);
          start = performance.now();
          await connectById(c,client,r,{...pub(site),to:lookup});
        } else await connectByIP(c,client,r,device);
        await device.settled();
      } finally {
        if (lookup) await lookup.close();
        await device.close();
      }
      const connected = performance.now();
      const [sent,received] = await Promise.all([stream(h,mode,options.host),stream(c,mode,options.client)]);
      check(mode,sent,received,{setup:Math.round(connected-start),total:Math.round(performance.now()-start)});
    }
  } finally {
    const codes = await Promise.all([c.close(),h.close()]);
    if (codes.some(v => v !== 0)) {
      console.error("screen endpoints exited",codes);
      process.exitCode = 1;
    }
  }
}

// Explicit LAN test. Only the public certificate goes to the other computer.
export async function provision(out, folder) {
  const self = await fixture("odesk-lan",out);
  mkdirSync(folder,{mode:0o700});
  writeFileSync(join(folder,"private.pem"),self.key,{flag:"wx",mode:0o600});
  writeFileSync(join(folder,"public.crt"),self.cert,{flag:"wx"});
  return self.pin.toString("hex");
}

export async function single(out, binary, mode, folder, host, address, port, report,
                             actor=process.platform, control=false, udpPorts,interfaces,advertise,limits) {
  const to = target(address,host && port===0 ? 52888 : port);
  if (host && !isIP(to.address)) throw new Error("Choose a local address");
  const {signLogin} = await import(pathToFileURL(join(out,"web/login.mjs")));
  const self = await identity(readFileSync(join(folder,"public.crt")),
                              readFileSync(join(folder,"private.pem")),signLogin);
  const peer = peerIdentity(readFileSync(join(folder,"peer.crt")));
  if (self.pin.equals(peer.pin)) throw new Error("Two different device identities required");
  const local = {cert:self.cert,pin:self.pin};
  const r = {mode:"ip",network:"ip",screen:true,viewOnly:!control,actor,udpPorts,
             port:host && port ? to.port : 0,
             host:host ? local:peer,client:host ? peer:local};
  r.pin = createHash("sha256").update("odesk-screen-lab").update(r.host.pin).update(r.client.pin).digest();
  const ep = new Endpoint(binary,host ? "host":"client");
  try {
    if (host) {
      let done, timer;
      const bound = new Promise(resolve => { done = resolve; });
      const listeners = await bindLAN([],interfaces??[{address:to.address,port:r.port}],ep,self,r,done);
      const publishers = [];
      try {
        for (const listener of listeners) {
          report(listener.port,listener.address);
          if (advertise) publishers.push(await advertise(listener));
        }
        await Promise.race([bound,new Promise((_,reject) => {
          timer = setTimeout(() => reject(new Error("No viewer")),90000);
        })]);
      } finally {
        clearTimeout(timer);
        for (const publisher of publishers) publisher?.close();
        await Promise.all(listeners.map(l=>l.close()));
      }
    } else await connectByIP(ep,self,r,to);
    if (!host && limits && !limits.wall && !limits.temporary)
      limits.preferences=pictureStore(folder,r,limits.report);
    return await stream(ep,mode,limits);
  } finally {
    if (await ep.close() !== 0) process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [base,action,folder,address,port] = process.argv.slice(2);
  const mac = process.platform === "darwin";
  if (!base || (action!=="--prepare" && !mac && process.platform!=="win32"))
    throw new Error("Live mode requires Windows or macOS and OUTPUT");
  const out = resolve(base), binary = join(out,mac ? "screen" : "screen.exe");
  if (!mac && action === "--local") {
    await pair(out,binary,[["watch",false]],(_mode,sent,received) => {
      console.log("Local preview ended", {sent,received});
    });
  } else if (action === "--prepare") {
    console.log("Public key fingerprint",await provision(out,folder));
  } else if (action === "--view" || (mac && action === "--control") ||
             (!mac && ["--host","--host-mac","--host-control"].includes(action))) {
    const actor = mac || ["--host-mac","--host-control"].includes(action) ? "darwin" : "win32";
    console.log("Session ended",await single(out,binary,"watch",folder,action.startsWith("--host"),
        address,port===undefined ? undefined:Number(port),n => console.log("Listening port",n),actor,action.endsWith("control")));
  } else throw new Error(mac ? "Select --prepare, --view or --control" :
    "Select --local, --prepare, --host, --host-mac, --host-control or --view");
}
