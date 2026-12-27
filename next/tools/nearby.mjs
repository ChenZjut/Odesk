import {createSocket} from "node:dgram";
import {isIPv4} from "node:net";
import {once} from "node:events";
import {randomBytes} from "node:crypto";
import {requireRoute as check,target} from "./network.mjs";

const group = "239.255.52.88", discoveryPort = 52889;
const ttl = 1;
function allowed(options,action) {
  const {network,address,permitted,signal} = options;
  return (network==="ip" || network==="both") && options[action]===true &&
    isIPv4(address) && !signal?.aborted && permitted?.(address)===true;
}
export async function publish(options,port) {
  if (!allowed(options,"publish")) return;
  target(options.address,port);
  const socket=createSocket({type:"udp4",reuseAddr:true});
  let closed=false, next=0;
  const close=()=>{
    if (closed) return;
    closed=true;
    options.signal?.removeEventListener("abort",close);
    socket.close();
  };
  try {
    socket.bind(discoveryPort);
    await once(socket,"listening");
    socket.on("error",close);
    socket.addMembership(group,options.address);
    socket.setTTL(ttl);
    socket.on("message",(data,peer)=>{
      if (!allowed(options,"publish")) return close();
      if (data.length!==39 || performance.now()<next || !/^OD07A\? [a-f0-9]{32}$/.test(data.toString("latin1"))) return;
      next=performance.now()+250;
      socket.send("OD07A! "+data.toString().slice(7)+" "+port,peer.port,peer.address);
    });
    if (!allowed(options,"publish")) { close(); return; }
    options.signal?.addEventListener("abort",close,{once:true});
    return {close};
  } catch (e) { close(); throw e; }
}
export async function nearby(options) {
  check(allowed(options,"find"),"discovery-disabled");
  const socket=createSocket("udp4"),found=new Map(),tag=randomBytes(16).toString("hex");
  let finish,timer;
  const stopped=new Promise(resolve=>{ finish=resolve; });
  try {
    socket.bind(0,options.address);
    await once(socket,"listening");
    socket.on("error",finish);
    socket.setMulticastInterface(options.address);
    socket.setMulticastTTL(ttl);
    socket.on("message",(data,peer)=>{
      if (!allowed(options,"find")) return finish();
      if (found.size>=32 || data.length>45) return;
      const match=/^OD07A! ([a-f0-9]{32}) (\d{1,5})$/.exec(data.toString("latin1"));
      if (match?.[1]===tag && +match[2]>0 && +match[2]<=65535)
        found.set(peer.address,{address:peer.address,port:+match[2]});
    });
    check(allowed(options,"find"),"discovery-disabled");
    options.signal?.addEventListener("abort",finish,{once:true});
    socket.send("OD07A? "+tag,discoveryPort,group);
    timer=setTimeout(finish,850);
    await stopped;
    return allowed(options,"find") ? [...found.values()]:[];
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort",finish);
    socket.close();
  }
}
