import {setTimeout as delay} from "node:timers/promises";
import {Transfers,filesActive} from "./files.mjs";

// Shared by direct file-only TLS sessions and the local updater. Attached
// transfers are already charged to the native lease. Never spend their quota.
let screens=0,next=0,tail=Promise.resolve();
export function screenActive() {
  ++screens;
  let active=true;
  return ()=>{ if (active) --screens; active=false; };
}
export function background(bytes,signal,update=false) {
  const ticket=tail.then(async()=>{
    signal?.throwIfAborted();
    const wait=next-performance.now();
    if (wait>0) await delay(Math.ceil(wait),undefined,{signal});
    if (update && (screens || filesActive())) return false;
    const bps=screens?110000:880000;
    next=performance.now()+(bytes+144)*8000/bps;
    return true;
  });
  tail=ticket.catch(()=>{});
  return ticket;
}

// A release manifest and a bounded range reader are supplied by the local
// updater. No peer can choose a URL, a staging path or trigger installation.
export async function stageUpdate({size,sha256,receive,readRange,signal}) {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error("invalid release");
  const batch=new Transfers([{id:1,kind:"update",receive,limit:size}]);
  batch.claim(true);
  await batch.begin({},1);
  const post=async(...args)=>{
    signal?.throwIfAborted();
    if (!await batch.accept(1,Buffer.from(JSON.stringify([1,...args]))))
      throw new Error("staging failed");
    await batch.next(1);
  };
  const cancel=()=>batch.cancel(1);
  signal?.addEventListener("abort",cancel,{once:true});
  try {
    await post("offer","update",size,sha256);
    for (let pos=0;pos<size;) {
      const n=Math.min(4096,size-pos);
      while (!await background(n,signal,true)) await delay(100,undefined,{signal});
      const data=await readRange(pos,n,signal);
      if (!Buffer.isBuffer(data) || data.length!==n) throw new Error("short range");
      await post("data",pos,data.toString("base64"));
      pos+=n;
    }
    await post("finish");
    return batch.results[0];
  } finally {
    signal?.removeEventListener("abort",cancel);
    await batch.close();
  }
}
