import {createServer,createConnection} from "node:net";
import {createServer as tlsServer} from "node:tls";
import {createSocket} from "node:dgram";
import {once} from "node:events";
import {frame,packets} from "../tools/turn-link.mjs";

const ip = "127.0.0.1";
async function listen(serve,identity) {
  const sockets = new Set();
  const server = identity ? tlsServer({key:identity.key,cert:identity.cert},serve) : createServer(serve);
  server.on("connection",s=>{
    sockets.add(s);
    s.on("error",()=>{}).once("close",()=>sockets.delete(s));
  });
  server.listen(0,ip);
  await once(server,"listening");
  return {at:(identity ? "localhost":ip)+":"+server.address().port,port:server.address().port,
    close:async()=>{
      for (const s of sockets) s.destroy();
      await new Promise(resolve=>server.close(resolve));
    }};
}

// Test the stream hop independently of TURN authentication and allocation.
// Only forwards framed datagrams to the local, temporary TURN fixture.
export function streamTurn(port,identity) {
  return listen(s=>{
    const dgram = createSocket("udp4");
    s.on("error",()=>s.destroy()).once("close",()=>dgram.close());
    dgram.on("error",()=>s.destroy());
    dgram.on("message",(data,remote)=>{
      if (remote.address===ip && remote.port===port) s.write(frame(data));
    });
    const feed = packets(data=>dgram.send(data,port,ip));
    s.on("data",chunk=>feed(chunk));
  },identity);
}

// Allow only the test signaling and TURN stream ports. Send fragmented replies.
export async function proxy(type,ports) {
  let accepted=0;
  const listener = await listen(socket=>{
    let data=Buffer.alloc(0),phase=0;
    socket.setNoDelay(true);
    const reply = buffer=>{
      socket.write(buffer.subarray(0,1));
      // Separate turns even on loopback. A two-byte SOCKS reply must allow
      // timers and the next TCP read to run while only one byte is present.
      setTimeout(()=>{ if (!socket.destroyed) socket.write(buffer.subarray(1)); },12);
    };
    function request(chunk) {
      data=Buffer.concat([data,chunk]);
      if (data.length>1024) return socket.destroy();
      let port;
      if (type==="http") {
        const text=data.toString();
        if (!text.endsWith("\r\n\r\n")) return;
        const match=/^CONNECT (?:127\.0\.0\.1|localhost):(\d+) HTTP\/1.1\r\n/.exec(text);
        if (!match || !text.includes("Proxy-Authorization: Basic "+Buffer.from("lab:pass").toString("base64")+"\r\n"))
          return socket.end("HTTP/1.1 407 Authentication Required\r\n\r\n");
        port=Number(match[1]);
      } else {
        if (phase===0) {
          if (data.length<3) return;
          if (!data.equals(Buffer.from([5,1,2]))) return socket.destroy();
          reply(Buffer.from([5,2]));
        } else if (phase===1) {
          if (data.length<10) return;
          if (!data.equals(Buffer.from("\x01\x03lab\x04pass"))) return socket.end(Buffer.from([1,1]));
          reply(Buffer.from([1,0]));
        } else {
          if (data.length<5 || data.length<(data[3]===1?10:7+data[4])) return;
          if (!data.subarray(0,3).equals(Buffer.from([5,1,0]))) return socket.destroy();
          port=data.readUInt16BE(data.length-2);
        }
        ++phase;
        data=Buffer.alloc(0);
        if (!port) return;
      }
      if (!ports.has(port)) return socket.destroy();
      socket.off("data",request);
      const upstream=createConnection(port,ip,()=>{
        ++accepted;
        reply(type==="http" ? Buffer.from("HTTP/1.1 200 OK\r\n\r\n") : Buffer.from([5,0,0,1,127,0,0,1,0,0]));
        upstream.pipe(socket).pipe(upstream);
      });
      upstream.on("error",()=>socket.destroy());
      socket.once("close",()=>upstream.destroy());
    }
    socket.on("data",request);
  });
  return {config:{type,at:listener.at,user:"lab",password:"pass"},close:listener.close,accepted:()=>accepted};
}
