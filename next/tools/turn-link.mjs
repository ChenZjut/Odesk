import {createSocket} from "node:dgram";
import {once} from "node:events";
import {createHmac,randomBytes} from "node:crypto";
import {target,authority,openSocket,requireRoute as check} from "./network.mjs";

export function turnTicket(secret,now=Date.now()) {
  check(typeof secret === "string" && secret.length >= 32,"turn-secret");
  const username = (Math.floor(now/1000)+600)+":"+randomBytes(12).toString("hex");
  const credential = createHmac("sha1",secret).update(username).digest("base64");
  return {username,credential};
}

// RFC 8656 section 12.4. Only ChannelData needs extra padding on a stream.
function sizes(data) {
  const channel = data[0] >> 6;
  const n = data.readUInt16BE(2)+(channel ? 4:20);
  check(channel <= 1 && n <= 16384 && (channel || !(n%4)),"turn-frame");
  return [n,(n+3)&~3];
}
export function frame(data) {
  check(data.length >= 4,"turn-frame");
  const [n,padded] = sizes(data);
  check(data.length === n || data.length === padded,"turn-size");
  return data.length === padded ? data : Buffer.concat([data,Buffer.alloc(padded-n)]);
}
export function packets(send) {
  let tail = Buffer.alloc(0);
  return chunk => {
    let data = tail.length ? Buffer.concat([tail,chunk]) : chunk;
    while (data.length >= 4) {
      const [n,padded] = sizes(data);
      if (data.length < padded) break;
      send(data.subarray(0,n));
      data = data.subarray(padded);
    }
    tail = Buffer.from(data);
  };
}

// libjuice speaks TURN/UDP. For a stream-only network, adapt just the
// client-to-server hop on loopback. The allocation remains UDP on the peer side.
export async function turnLink(kind,at,ticket,{proxy,signal,ca}={}) {
  const to = target(at,kind === "tls" ? 5349:3478);
  const {username,credential} = ticket;
  for (const value of [username,credential])
    check(typeof value === "string" && /^[a-zA-Z0-9:+/=_-]{1,128}$/.test(value),"turn-credential");
  const uri = dest => "turn:"+encodeURIComponent(username)+":"+encodeURIComponent(credential)+
    "@"+authority(dest)+"?transport=udp";
  if (kind === "udp") {
    check(!proxy,"proxy-udp");
    return {url:uri(to),close(){}};
  }
  check(kind === "tcp" || kind === "tls","turn-transport");
  const upstream = await openSocket(to,{proxy,signal,
    tls:kind === "tls" ? {minVersion:"TLSv1.2",rejectUnauthorized:true,ca}:undefined});
  const local = createSocket("udp4");
  const address = "127.0.0.1";
  let port,closed = false;
  function close() {
    if (closed) return;
    closed = true;
    upstream.destroy();
    try { local.close(); } catch { /* bind failed */ }
  }
  local.on("error",close);
  try {
    local.bind(0,address);
    await once(local,"listening");
    upstream.once("close",close);
    signal?.throwIfAborted();
    check(!closed && !upstream.destroyed,"turn-closed");
    local.on("message",(data,peer) => {
      if (closed || peer.address !== address || (port && port !== peer.port)) return;
      try {
        const payload = frame(data);
        if (!port && (data.length < 20 || data.readUInt32BE(4) !== 0x2112a442)) return;
        port = peer.port;
        if (upstream.writableLength > 65536) return close();
        upstream.write(payload);
      } catch { close(); }
    });
    const feed = packets(data => {
      check(port && local.getSendQueueSize() <= 65536,"turn-queue");
      local.send(data,port,address);
    });
    upstream.on("data",chunk => {
      try { feed(chunk); } catch { close(); }
    });
    return {url:uri({address,port:local.address().port}),bind:address,close};
  } catch (e) { close(); throw e; }
}
