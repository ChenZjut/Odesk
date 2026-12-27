// Two isolated endpoint-independent UDP port mappings, loopback only.
// STUN reports only the outer sockets. Optionally discard all inter-peer checks.
import {createSocket} from "node:dgram";
import {once} from "node:events";
const ip = "127.0.0.1";
export async function mapping(block) {
  const service = createSocket("udp4"), flows = new Map();
  const timers = new Set();
  let bytes = 0;
  service.on("message",async (request,source)=>{
    if (source.address!==ip || request.length<20 || request.readUInt16BE(0)!==1 ||
        request.readUInt32BE(4)!==0x2112a442) return;
    if (!flows.has(source.port)) {
      if (flows.size>=2) return;
      const outer = createSocket("udp4");
      flows.set(source.port,outer);
      outer.on("message",(payload,from)=>{
        const other = flows.get(from.port);
        if (from.address!==ip || !other || other===outer) return;
        bytes += payload.length;
        if (block) return;
        const timer = setTimeout(()=>{
          timers.delete(timer);
          other.send(payload,source.port,ip);
        },25);
        timers.add(timer);
      });
      outer.bind(0,ip);
      await once(outer,"listening");
    }
    const response = Buffer.alloc(32);
    response.writeUInt16BE(0x101);
    response.writeUInt16BE(12,2);
    request.copy(response,4,4,20);
    response.writeUInt16BE(0x20,20);
    response.writeUInt16BE(8,22);
    response[25]=1;
    response.writeUInt16BE(flows.get(source.port).address().port ^ 0x2112,26);
    response.writeUInt32BE(0x7f000001 ^ 0x2112a442,28);
    service.send(response,source.port,ip);
  });
  service.bind(0,ip);
  await once(service,"listening");
  return {stun:{4:ip+":"+service.address().port},traffic:()=>bytes,
    close(){
      service.close();
      for (const timer of timers) clearTimeout(timer);
      for (const socket of flows.values()) socket.close();
    }};
}
