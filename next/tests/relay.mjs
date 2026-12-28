// A fresh TURN process and a single shared egress queue per isolated case.
// The local network model charges IPv4 + UDP headers, including TURN and ICE.
import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
import {createSocket} from "node:dgram";
import {randomBytes,createHash} from "node:crypto";
import {once} from "node:events";
import {join} from "node:path";

const address = "127.0.0.1", budget = 2200000;
export function lose(round,i) {
  return createHash("sha256").update("02C-v1/L"+round+"/"+String(i).padStart(8,"0"))
    .digest().readUInt32BE()<85899345;
}
export async function startRelay(out,profile) {
  const traffic=new Map();
  let start=Infinity,viewer,index=0,lost=0,affected=0;
  function impaired() {
    const t=performance.now()-start;
    return t>=profile.phase && t<2*profile.phase;
  }
  const delay=port=>profile?.kind==="D" && viewer===port && impaired()?50:0;
  const proc = spawn(join(out,process.platform==="win32" ? "turn_test.exe" : "turn_test"),
    [],{windowsHide:true,stdio:["pipe","pipe","inherit"]});
  const exited = once(proc,"exit");
  const lines = createInterface({input:proc.stdout});
  const password = randomBytes(18).toString("hex");
  const entry = createSocket("udp4"), peers = new Map();
  const queue = [];
  let credit=6000, stamp=performance.now();
  let timer, bound = false, failed = false, next = 0, bytes = 0, peak = 0, queued = 0, dropped = 0;
  const fail = () => { failed = true; };
  const check = () => {
    if (failed || proc.exitCode !== null) throw new Error("TURN fixture failed");
  };
  async function close() {
    clearTimeout(timer);
    lines.close();
    for (const socket of peers.values()) socket.close();
    peers.clear();
    if (bound) entry.close();
    bound = false;
    proc.stdin.end();
    const timeout = setTimeout(()=>proc.kill(),3000);
    try {
      if ((await exited)[0] !== 0 || failed) throw new Error("TURN teardown failed");
    } finally { clearTimeout(timeout); }
  }
  function flush() {
    while (queue.length && queue[0].due <= performance.now()) {
      const {payload,port} = queue.shift();
      queued -= payload.length+28;
      bytes += payload.length+28;
      if (profile) setTimeout(()=>{ if (bound) entry.send(payload,port,address); },12.5+delay(port));
      else entry.send(payload,port,address);
    }
    timer = queue.length ? setTimeout(flush,Math.max(1,queue[0].due-performance.now())) : null;
  }
  try {
    proc.stdin.on("error",fail);
    proc.stdin.write(password+"\n");
    const port = Number((await Promise.race([once(lines,"line"),exited]))[0]);
    check();
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("invalid TURN port");
    entry.on("error",fail);
    entry.on("message",(data,peer) => {
      if (peer.address !== address || data.length > 2048) return fail();
      if (!peers.has(peer.port)) {
        if (peers.size >= 8) return fail();
        const upstream = createSocket("udp4");
        peers.set(peer.port,upstream);
        upstream.on("error",fail);
        upstream.on("message",(payload,from) => {
          if (!bound) return;
          if (from.port !== port || from.address !== address) return fail();
          const size = payload.length+28;
          if (profile) {
            const now=performance.now();
            if (!viewer) traffic.set(peer.port,(traffic.get(peer.port)??0)+size);
            const active=impaired();
            if (active && viewer===peer.port) {
              ++affected;
              if (profile.kind==="L" && lose(profile.round,index++)) { ++lost; return; }
            }
            if (queued+size>37500) { ++dropped; return; }
            const rate=active && profile.kind==="B" ? 125 : 375;
            credit=Math.min(6000,credit+Math.max(0,now-stamp)*rate);
            next=Math.max(stamp,now)+Math.max(0,size-credit)/rate;
            credit=Math.max(0,credit-size);
            stamp=next;
          } else {
            if (queued+size > 128*1024) { dropped++; return; }
            next = Math.max(performance.now(),next) + size*8000/budget;
          }
          queued += size;
          peak = Math.max(peak,queued);
          queue.push({payload,port:peer.port,due:profile ? next : next+12.5});
          if (!timer) flush();
        });
        upstream.bind(0,address);
      }
      const upstream = peers.get(peer.port);
      setTimeout(()=>{ if (peers.has(peer.port)) upstream.send(data,port,address); },13+delay(peer.port));
    });
    entry.bind(0,address);
    await once(entry,"listening");
    bound = true;
    const endpoint = address+":"+entry.address().port+"?transport=udp";
    return {pid:proc.pid,uri:"turn:odesk:"+password+"@"+endpoint,
      ice:{urls:"turn:"+endpoint,username:"odesk",credential:password},close,
      ready() {
        // This single-session fixture has one large downstream (the IDR).
        const endpoints=[...traffic].sort((a,b)=>b[1]-a[1]);
        if (endpoints.length!==2 || endpoints[0][1]<=endpoints[1][1]) throw Error("ambiguous TURN peers");
        viewer=endpoints[0][0];
        start=performance.now();
      },
      stats() {
        check();
        if (peers.size < 2 || bytes === 0 || (!profile && dropped)) throw new Error("TURN traffic incomplete");
        return {bytes,peak,dropped,flows:peers.size,budget,...profile && {affected,lost}};
      }};
  } catch (e) { await close(); throw e; }
}
