// 04C lab signaling adapter. The two endpoint processes own ICE, DTLS, SCTP and all effects.
// Peer data can never become a local command. Only setup fields are exchanged over TLS.
import {spawn} from "node:child_process";
import {createHash, X509Certificate, createPrivateKey} from "node:crypto";
import {isIP} from "node:net";
import {createServer} from "node:tls";
import {openSocket,iceLine,authority} from "./network.mjs";
import {once} from "node:events";

const digest = (...fields) => {
  const hash = createHash("sha256");
  for (const field of fields) hash.update(field);
  return hash.digest();
};
const hex = bytes => Buffer.from(bytes).toString("hex");
function fail(message) { throw new Error(message); }
function rawKey(cert) {
  const key = new X509Certificate(cert).publicKey.export({format:"jwk"});
  if (key.kty !== "EC" || key.crv !== "P-256") fail("unexpected key type");
  return Buffer.concat([Buffer.from([4]), Buffer.from(key.x,"base64url"), Buffer.from(key.y,"base64url")]);
}
export function peerIdentity(cert) {
  return {cert,pin:digest(rawKey(cert))};
}
export async function identity(cert, key, signLogin) {
  const raw = rawKey(cert);
  const signer = await crypto.subtle.importKey("pkcs8", createPrivateKey(key).export({type:"pkcs8",format:"der"}),
                                               {name:"ECDSA",namedCurve:"P-256"}, false, ["sign"]);
  return {cert, key, signer, signLogin, raw, pin:digest(raw)};
}
function lines(input, output, event) {
  let tail = "", ended = false, waiting = null;
  const queue = [];
  function stop() {
    ended = true;
    if (waiting) waiting(null);
  }
  input.setEncoding("ascii");
  input.on("data", part => {
    if (ended) return;
    tail += part;
    while (tail.includes("\n")) {
      const i = tail.indexOf("\n");
      if (i > 40000 || queue.length >= 8) { stop(); input.destroy(); return; }
      const value = tail.slice(0,i).replace(/\r$/, "");
      tail = tail.slice(i+1);
      if (value.startsWith("@") && event?.(value)) continue;
      if (waiting) waiting(value);
      else queue.push(value);
    }
    if (tail.length > 40000) { stop(); input.destroy(); }
  });
  input.on("end",stop).on("close",stop).on("error",stop);
  output.on("error",stop);
  return {
    send(value) {
      if (ended || value.length > 40000 || /[\r\n]/.test(value)) fail("closed or oversized setup");
      output.write(value+"\n");
    },
    async read(timeout = 15000) {
      if (queue.length) return queue.shift();
      if (waiting || ended) fail("setup closed");
      const value = await new Promise(resolve => {
        const timer = setTimeout(stop, timeout);
        waiting = v => { waiting = null; clearTimeout(timer); resolve(v); };
      });
      if (value === null) fail("setup interrupted");
      return value;
    }
  };
}

function tlsOptions(self, peers) {
  return {key:self.key, cert:self.cert, ca:peers.map(p => p.cert), minVersion:"TLSv1.3",
          requestCert:true, rejectUnauthorized:true};
}
export async function listen(address, self, peers, serve, port=0, timeout=25000, maxConnections=8) {
  if (!isIP(address)) fail("numeric bind address required");
  const sockets = new Set();
  const server = createServer({...tlsOptions(self, peers),handshakeTimeout:5000}, socket => {
    const peer = peers.find(p => digest(rawKey(socket.getPeerCertificate().raw)).equals(p.pin));
    if (!socket.authorized || !peer) return socket.destroy();
    const io = lines(socket,socket);
    serve(io,socket,peer).then(() => socket.end(), () => socket.destroy());
  });
  server.maxConnections = maxConnections;
  server.on("connection", socket => {
    sockets.add(socket);
    socket.setTimeout(timeout, () => socket.destroy());
    socket.on("error", () => {}).once("close", () => sockets.delete(socket));
  });
  server.listen({host:address,port,exclusive:true,ipv6Only:true});
  await once(server,"listening");
  return {
    address, port:server.address().port,
    close:async () => {
      const done = new Promise(resolve => server.close(resolve));
      for (const socket of sockets) socket.destroy();
      await done;
    }
  };
}

export async function dial(to, self, peer, use, signal, proxy) {
  signal?.throwIfAborted();
  if (!Number.isInteger(to.port) || to.port < 1 || to.port > 65535)
    fail("invalid endpoint");
  const socket = await openSocket(to,{signal,proxy,localAddress:self.address,tls:{...tlsOptions(self,[peer]),
    checkServerIdentity:(_name,cert) => digest(rawKey(cert.raw)).equals(peer.pin) ?
      undefined : new Error("unexpected peer")}});
  const abort = () => socket.destroy();
  signal?.addEventListener("abort",abort,{once:true});
  socket.setTimeout(20000, () => socket.destroy());
  const io = lines(socket,socket);
  try {
    if (!socket.authorized || !digest(rawKey(socket.getPeerCertificate().raw)).equals(peer.pin))
      fail("unverified signaling peer");
    signal?.throwIfAborted();
    return await use(io,socket);
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener("abort",abort);
    socket.end();
    socket.destroySoon();
  }
}
export async function signature(self, msg, expected) {
  return hex(self.raw)+hex(await self.signLogin(self.signer, Buffer.from(msg,"hex"), expected));
}
export function scope(record, binding) {
  const actor = {win32:0, darwin:1, linux:2}[record.actor];
  return {channel:binding, service:record.pin, host:record.host.pin, client:record.client.pin,
    realm:record.mode === "ip" ? 2 : 1, actor, visit:0, access:record.viewOnly ? 1 : 2, credential:1n,
    hostInstance:binding.readBigUInt64BE(0), instance:binding.readBigUInt64BE(8),
    attempt:binding.readBigUInt64BE(16), session:0n, generation:0, permission:0, minor:1, caps:8191};
}
export function directory(address, service, records) {
  // Provisioned ID -> LAN locator and two enrolled device keys. No user-provided redirect.
  const guests = [...new Map(records.map(r => [hex(r.client.pin), r.client])).values()];
  const table = new Map(records.map(record => [record.id,record]));
  if (table.size !== records.length || records.some(r => !/^\d{9}$/.test(r.id) ||
      r.mode !== "id" || !r.pin.equals(service.pin))) fail("bad directory");
  return listen(address, service, guests, async (io, _socket, caller) => {
    const r = table.get(await io.read());
    if (!r || !r.client.pin.equals(caller.pin)) fail("no such device");
    io.send(JSON.stringify([r.to.address, r.to.port, hex(r.host.pin)]));
    const binding = await io.read();
    if (!/^[0-9a-f]{64}$/.test(binding)) fail("invalid binding");
    const expected = scope(r, Buffer.from(binding,"hex"));
    for (let i = 0; i < 2; ++i) io.send(await signature(service, await io.read(), expected));
  });
}
export class Endpoint {
  constructor(binary, role) {
    this.role = role;
    this.binary = binary;
    this.open();
  }
  open() {
    this.state = "idle";
    this.process = spawn(this.binary,[this.role],{stdio:["pipe","pipe","inherit"]});
    this.exit = new Promise((res,rej) => {
      this.process.once("error",rej);
      this.process.once("exit",res);
    });
    this.io = lines(this.process.stdout,this.process.stdin,value=>{
      if (this.picture && /^@picture (clear|[012])$/.test(value)) {
        this.picture.commit(value.slice(9));
        return true;
      }
      return this.manage?.(value);
    });
  }
  async command(command) {
    if (this.state !== "connected") fail("endpoint unavailable");
    this.io.send(command);
    const response = await this.io.read();
    if (command === "close" && response === "closed") this.state = "idle";
    return response;
  }
  async close() {
    const child = this.process;
    this.state = "closed";
    if (child.exitCode === null) child.stdin.end();
    const killer = setTimeout(() => child.kill(), 3000);
    try { return await this.exit; } finally { clearTimeout(killer); }
  }
}

function validateSdp(text, address, relay) {
  if (!/^(?:[a-f0-9]{2}){1,16383}$/.test(text)) fail("bad description");
  const sdp = Buffer.from(text, "hex").toString("ascii");
  const candidates = sdp.split(/\r?\n/).filter(line => line.startsWith("a=candidate:"));
  if (!candidates.length || candidates.some(line => {
    const fields = line.trim().split(/\s+/);
    return fields[2]?.toLowerCase() !== "udp" || (relay ? fields[7] !== "relay" :
        fields[4] !== address || fields[7] !== "host");
  })) fail("unexpected network candidate");
  return text;
}
async function negotiate(ep, tls, socket, self, record, locator, serviceIO, signal) {
  if (ep.state !== "idle") fail("endpoint occupied");
  ep.state = "negotiating";
  // An interrupted worker may be reading SDP or a proof. Never put another start
  // into its input stream. A fresh worker can only be used after the old one exits.
  const child = ep.process;
  const interrupt = () => child.stdin.end();
  socket.once("close", interrupt);
  try {
    await handshake(ep, tls, socket, self, record, locator, serviceIO);
    signal?.throwIfAborted();
    ep.state = "connected";
    // Publish the final acknowledgement only after the host can accept Join.
    if (ep.role === "host") tls.send("bound");
  } catch (error) {
    socket.destroy();
    await ep.close();
    ep.open();
    throw error;
  } finally {
    socket.off("close", interrupt);
  }
}
async function handshake(ep, tls, socket, self, record, locator, serviceIO) {
  const host = ep.role === "host", native = ep.io;
  const address = socket.localAddress;
  // Only a local 06C fixture may supply a short-lived UDP TURN URI. Never send it to the peer.
  const relay = record.udpRelay ?? "";
  const manual = record.mode === "ip" && record.udpPorts;
  if (relay && (record.mode !== "id" || relay.length > 1000 ||
      !/^turn:[^@\s?:]+:[^@\s?]+@[^@\s?]+\?transport=udp$/.test(relay))) fail("invalid relay fixture");
  for (const line of ["start", address, locator, record.mode, hex(record.pin),
                      hex(record.host.pin),hex(record.client.pin),manual ? iceLine(record.udpPorts) :
                      record.probe ? "probe "+relay : relay]) native.send(line);
  let offer, answer;
  if (host) {
    offer = validateSdp(await tls.read(), socket.remoteAddress, relay);
    native.send(offer);
    answer = validateSdp(await native.read(), address, relay);
    tls.send(answer);
  } else {
    offer = validateSdp(await native.read(), address, relay);
    tls.send(offer);
    answer = validateSdp(await tls.read(), socket.remoteAddress, relay);
    native.send(answer);
  }
  if (manual && !(await native.read()).startsWith("selected ")) fail("direct ICE failed");
  const binding = socket.exportKeyingMaterial(32, "EXPORTER-Odesk-04C",
      digest("OD04C", record.mode, locator, Buffer.from(offer,"hex"),Buffer.from(answer,"hex")));
  native.send(hex(binding));
  native.send(record.actor);
  if (record.screen) native.send(record.viewOnly ? "view" : "control");
  const expected = scope(record,binding);
  const local = await native.read();
  tls.send(local);
  const remote = await tls.read();
  if (local === remote) fail("challenge collision");
  const own = await signature(self, local, expected);
  tls.send(await signature(self,remote,expected));
  const peer = await tls.read();
  if (!/^[0-9a-f]{258}$/.test(peer)) fail("bad peer proof");
  let approval = "0".repeat(258);
  if (serviceIO) {
    serviceIO.send(hex(binding));
    serviceIO.send(local);
    serviceIO.send(remote);
    approval = await serviceIO.read();
    tls.send(await serviceIO.read());
  } else if (record.mode === "id") approval = await tls.read();
  if (!/^[0-9a-f]{258}$/.test(approval)) fail("bad service proof");
  native.send(approval + (host ? own + peer : peer + own));
  if (await native.read() !== "authenticated") fail("native login rejected");
  if (!host) tls.send("bound");
  if (await tls.read() !== "bound") fail("peer login rejected");
}

export const ipLocator = authority;
function manualAllowed(r) {
  if (r.mode !== "ip" || r.network === "id" || r.udpRelay || r.forceRelay || r.proxy || r.stun)
    fail("direct IP scope required");
  iceLine(r.udpPorts);
}
export function hostListener(address, ep, self, record, onBound) {
  if (record.mode === "ip") manualAllowed(record);
  else if (record.network === "ip") fail("ID disabled");
  let pending;
  return listen(address,self,[record.client],async (io,socket) => {
    if (pending || ep.state !== "idle") fail("occupied");
    const locator = record.mode === "ip" ? ipLocator({address:socket.localAddress,port:socket.localPort}) : record.id;
    pending = negotiate(ep,io,socket,self,record,locator);
    try { await pending; onBound?.(); } finally { pending = null; }
  },record.port).then(listener => ({
    ...listener,
    async settled() { if (pending) await pending.catch(() => {}); },
    async close() { await listener.close(); await this.settled(); }
  }));
}
// Bind new interfaces first. A single conflict leaves all previous listeners intact.
export async function bindLAN(current,interfaces,ep,self,record,onBound) {
  manualAllowed(record);
  if (!Array.isArray(interfaces) || interfaces.length > 32) fail("invalid interfaces");
  const next = [], opened = [];
  try {
    for (const {address,port=52888} of interfaces) {
      if (!isIP(address) || !Number.isInteger(port) || port<0 || port>65535 ||
          next.some(l=>l.address===address)) fail("invalid LAN listener");
      const keep = current.find(l=>l.address===address && l.port===port);
      if (keep) { next.push(keep); continue; }
      const listener = await hostListener(address,ep,self,{...record,port},onBound);
      opened.push(listener);
      next.push(listener);
    }
  } catch (e) {
    await Promise.all(opened.map(l=>l.close()));
    throw e;
  }
  await Promise.all(current.filter(l=>!next.includes(l)).map(l=>l.close()));
  return next;
}
export function connectById(ep,self,record,service,signal) {
  if (record.network === "ip" || record.mode !== "id" || !/^\d{9}$/.test(record.id) || !record.pin.equals(service.pin))
    fail("wrong service");
  return dial(service.to,self,service,async directoryIO => {
    directoryIO.send(record.id);
    const [address,port,pin] = JSON.parse(await directoryIO.read());
    if (!isIP(address)) fail("invalid numeric endpoint");
    if (pin !== hex(record.host.pin)) fail("device changed");
    return dial({address,port}, self, record.host, (io,socket) =>
      negotiate(ep,io,socket,self,record,record.id,directoryIO,signal),signal);
  },signal);
}
export function connectByIP(ep,self,record,to,signal) {
  manualAllowed(record);
  return dial(to,self,record.host,(io,socket) => negotiate(ep,io,socket,self,record,
    ipLocator({address:socket.remoteAddress,port:socket.remotePort}),null,signal),signal);
}
