// 05A/B development pair. The live executable only accepts "watch". It requires
// physical approval on the source desktop. Test builds cannot capture a desktop.
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {createHash,randomBytes} from "node:crypto";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {isIPv4} from "node:net";
import {Endpoint,hostListener,connectByIP,connectById,directory,identity,peerIdentity} from "./path.mjs";
import {fixture} from "./fixture.mjs";

export async function stream(ep, mode) {
  if (ep.state !== "connected") throw new Error("not connected");
  ep.io.send(mode);
  let result = (await ep.io.read(200000)).split(" ");
  let probe;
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
      const [sent,received] = await Promise.all([stream(h,mode),stream(c,mode)]);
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
                             actor=process.platform, control=false) {
  if (!isIPv4(address) || address === "0.0.0.0") throw new Error("Choose one IPv4 address");
  const {signLogin} = await import(pathToFileURL(join(out,"web/login.mjs")));
  const self = await identity(readFileSync(join(folder,"public.crt")),
                              readFileSync(join(folder,"private.pem")),signLogin);
  const peer = peerIdentity(readFileSync(join(folder,"peer.crt")));
  if (self.pin.equals(peer.pin)) throw new Error("Two different device identities required");
  const local = {cert:self.cert,pin:self.pin};
  const r = {mode:"ip",screen:true,viewOnly:!control,actor,
             host:host ? local:peer,client:host ? peer:local};
  r.pin = createHash("sha256").update("odesk-screen-lab").update(r.host.pin).update(r.client.pin).digest();
  const ep = new Endpoint(binary,host ? "host":"client");
  try {
    if (host) {
      let done, timer;
      const bound = new Promise(resolve => { done = resolve; });
      const listener = await hostListener(address,ep,self,r,done);
      try {
        report(listener.port);
        await Promise.race([bound,new Promise((_,reject) => {
          timer = setTimeout(() => reject(new Error("No viewer")),90000);
        })]);
      } finally {
        clearTimeout(timer);
        await listener.close();
      }
    } else await connectByIP(ep,self,r,{address,port});
    return await stream(ep,mode);
  } finally {
    if (await ep.close() !== 0) process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [base,action,folder,address,port] = process.argv.slice(2);
  const mac = process.platform === "darwin";
  if ((!mac && process.platform !== "win32") || !base) throw new Error("Requires Windows or macOS and OUTPUT");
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
        address,Number(port),n => console.log("Listening port",n),actor,action.endsWith("control")));
  } else throw new Error(mac ? "Select --prepare, --view or --control" :
    "Select --local, --prepare, --host, --host-mac, --host-control or --view");
}
