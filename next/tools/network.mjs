import {isIP,createConnection} from "node:net";
import {once} from "node:events";
import {connect} from "node:tls";

export class NetworkError extends Error {}
export function requireRoute(ok, code) {
  if (!ok) throw new NetworkError(code);
}

export function target(text, fallback=52888) {
  requireRoute(typeof text === "string" && text.length <= 260, "invalid-address");
  const value = text.trim();
  const match = value.match(/^\[([0-9a-f:.]+)\](?::(\d{1,5}))?$/i) ??
    (isIP(value) === 6 ? [value,value] : value.match(/^([a-z0-9.-]+)(?::(\d{1,5}))?$/i));
  requireRoute(match && !value.includes("%"),"invalid-address");
  let address = match[1].toLowerCase();
  const port = match[2] === undefined ? fallback : Number(match[2]);
  requireRoute(Number.isInteger(port) && port > 0 && port <= 65535,"invalid-port");
  if (isIP(address) === 6) {
    address = new URL("http://["+address+"]").hostname.slice(1,-1);
    requireRoute(!/^(?:::$|::ffff:|ff|fe[89ab])/.test(address),"invalid-address");
  } else {
    requireRoute(!value.startsWith("["),"invalid-address");
    if (isIP(address) === 4) {
      const first = Number(address.split(".")[0]);
      requireRoute(first > 0 && first < 224,"invalid-address");
    } else {
      address = address.replace(/\.$/,"");
      requireRoute(address.length <= 253 && !/(^|\.)(\d+|0x[a-f0-9]+)$/.test(address) &&
        address.split(".").every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)),"invalid-address");
    }
  }
  return {address,port};
}
export const authority = ({address,port}) => (isIP(address) === 6 ? "["+address+"]" : address)+":"+port;

export function iceLine(ports=[0,0],wait=2500,url="") {
  requireRoute(Array.isArray(ports) && ports.length === 2 && ports.every(Number.isInteger) &&
    (ports[0] === 0 && ports[1] === 0 ||
     ports[0] > 1024 && ports[1] >= ports[0] && ports[1] <= 65535),"invalid-udp-ports");
  requireRoute(Number.isInteger(wait) && wait >= 300 && wait <= 10000,"invalid-ice-timeout");
  requireRoute(typeof url === "string" && url.length < 960 && !/\s/.test(url),"invalid-ice-server");
  return ["ice",...ports,wait,url].join(" ");
}

// Keep the socket paused. A coalesced post-CONNECT TLS record belongs to TLS.
export async function readProxyReply(socket,n) {
  const result=Buffer.alloc(n);
  let offset=0;
  while (offset<n) {
    // Drain a short prefix before rearming "readable". Leaving one byte
    // queued while waiting for two can re-emit on every nextTick and starve
    // both the rest of the reply and the connection deadline.
    const data=socket.read(Math.min(n-offset,socket.readableLength || 1));
    if (data) {
      offset+=data.copy(result,offset);
      continue;
    }
    requireRoute(!socket.destroyed && !socket.readableEnded,"proxy-closed");
    await new Promise((resolve,reject) => {
      const cleanup = () => {
        socket.off("readable",ready).off("end",closed).off("close",closed);
      };
      function ready() { cleanup(); resolve(); }
      function closed() { cleanup(); reject(new NetworkError("proxy-closed")); }
      socket.once("readable",ready).once("end",closed).once("close",closed);
    });
  }
  return result;
}
async function tunnel(socket,to,{type,user="",password=""}) {
  requireRoute(typeof user==="string" && typeof password==="string","proxy-auth");
  const name = Buffer.from(user), pass = Buffer.from(password);
  requireRoute((!name.length && !pass.length) ||
    (name.length && name.length <= 255 && pass.length && pass.length <= 255),"proxy-auth");
  if (type === "http") {
    requireRoute(!user.includes(":"),"proxy-auth");
    const dest = authority(to);
    const auth = name.length ? "Proxy-Authorization: Basic "+Buffer.from(user+":"+password).toString("base64")+"\r\n":"";
    socket.write("CONNECT "+dest+" HTTP/1.1\r\nHost: "+dest+"\r\n"+auth+"\r\n");
    let head = "";
    while (!head.endsWith("\r\n\r\n")) {
      requireRoute(head.length < 8192,"proxy-response");
      head += (await readProxyReply(socket,1)).toString("latin1");
    }
    requireRoute(!/^HTTP\/1\.[01] 407\b/.test(head),"proxy-auth");
    requireRoute(/^HTTP\/1\.[01] 200\b/.test(head),"proxy-connect");
    return;
  }
  const method = name.length ? 2 : 0;
  socket.write(Buffer.from([5,1,method]));
  requireRoute((await readProxyReply(socket,2)).equals(Buffer.from([5,method])),"proxy-auth");
  if (method) {
    socket.write(Buffer.concat([Buffer.from([1,name.length]),name,Buffer.from([pass.length]),pass]));
    requireRoute((await readProxyReply(socket,2)).equals(Buffer.from([1,0])),"proxy-auth");
  }
  const host = to.address;
  let dest;
  if (isIP(host) === 4) dest = [1,...host.split(".").map(Number)];
  else if (isIP(host) === 6) {
    const parts = host.split("::").map(chunk => chunk ? chunk.split(":") : []);
    const words = [...parts[0],...Array(8-parts.flat().length).fill("0"),...(parts[1]??[])];
    dest = [4,...words.flatMap(x => [parseInt(x,16)>>8,parseInt(x,16)&255])];
  } else dest = [3,host.length,...Buffer.from(host)];
  socket.write(Buffer.from([5,1,0,...dest,to.port>>8,to.port&255]));
  const [version,status,reserved,kind] = await readProxyReply(socket,4);
  requireRoute(version===5 && !status && !reserved && [1,3,4].includes(kind),"proxy-connect");
  await readProxyReply(socket,2+(kind===1 ? 4 : kind===4 ? 16 : (await readProxyReply(socket,1))[0]));
}

export async function openSocket(to,{proxy,localAddress,signal,tls}={}) {
  signal?.throwIfAborted();
  const dest = target(authority(to));
  requireRoute(!proxy || ["http","socks5"].includes(proxy.type),"invalid-proxy");
  const endpoint = proxy ? target(proxy.at,proxy.type === "http" ? 8080:1080) : dest;
  requireRoute(!localAddress || isIP(localAddress),"invalid-interface");
  let stage = proxy ? "proxy-connect" : "tcp-connect";
  let socket = createConnection({host:endpoint.address,port:endpoint.port,localAddress,
    family:localAddress ? isIP(localAddress) : 0,autoSelectFamily:!localAddress,autoSelectFamilyAttemptTimeout:200});
  const deadline = AbortSignal.timeout(5500);
  const guard = signal ? AbortSignal.any([deadline,signal]) : deadline;
  const abort = () => socket.destroy();
  guard.addEventListener("abort",abort,{once:true});
  try {
    socket.on("error",()=>{});
    await once(socket,"connect",{signal:guard});
    socket.setNoDelay(true);
    if (proxy) await tunnel(socket,dest,proxy);
    if (tls) {
      stage = "tls-identity";
      socket = connect({socket,host:dest.address,servername:isIP(dest.address) ? undefined:dest.address,...tls});
      socket.on("error",()=>{});
      await once(socket,"secureConnect",{signal:guard});
      requireRoute(socket.authorized,stage);
    }
    signal?.throwIfAborted();
    return socket;
  } catch (error) {
    socket.destroy();
    signal?.throwIfAborted();
    // A transport reset before ServerHello can happen during a route change.
    // Authentication and certificate errors remain terminal.
    if (stage==="tls-identity" && !(error instanceof NetworkError) &&
        (deadline.aborted || ["ECONNRESET","ECONNABORTED","EPIPE","ETIMEDOUT"].includes(error.code)))
      throw new NetworkError("tcp-connect");
    throw error instanceof NetworkError ? error : new NetworkError(stage);
  } finally {
    guard.removeEventListener("abort",abort);
  }
}

// A late test result must not overwrite the most recent change.
export class NetworkSettings {
  #revision = 0;
  #active;
  get current() { return structuredClone(this.#active); }
  async apply(profile,verify) {
    const revision = ++this.#revision, next = structuredClone(profile);
    requireRoute(["both","ip","id"].includes(next.network),"invalid-network");
    iceLine(next.udpPorts);
    if (next.network !== "ip") {
      target(next.server);
      await verify(next);
    }
    requireRoute(revision === this.#revision,"superseded");
    this.#active = next;
  }
}
