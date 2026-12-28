// No screen process, control grant, or broker recovery credential.
import {setTimeout as delay} from "node:timers/promises";
import {listen,dial} from "./path.mjs";
import {background} from "./background.mjs";

export function fileOnly({self,peer,invitation,batch,approve,signal}) {
  if (!/^[a-f0-9]{32}$/.test(invitation) || typeof approve!=="function")
    throw new Error("file invitation required");
  batch.claim(true);
  const owner=Object.freeze({}),pin=peer.pin.toString("hex");
  const life=new AbortController();
  let active,revision=0,closed=false;
  const manifest=invert=>JSON.stringify(batch.results.sort((a,b)=>a.id-b.id)
    .map(({id,kind,direction})=>[id,kind,(direction==="send")!==invert]));
  function pause() {
    batch.pause();
    active?.destroy();
  }
  const stop=async()=>{
    closed=true;
    life.abort();
    active?.destroy();
    signal?.removeEventListener("abort",stop);
    await batch.close();
  };
  signal?.throwIfAborted();
  signal?.addEventListener("abort",stop,{once:true});
  async function run(io,socket) {
    if (active || closed || peer.pin.toString("hex")!==pin) throw new Error("inactive invitation");
    active=socket;
    const g=++revision;
    try {
      io.send("files-v1 "+invitation);
      if (await io.read()!=="files-v1 "+invitation ||
          await approve({pin,tasks:batch.results,resume:g>1,signal:life.signal})!==true || closed) {
        await stop();
        throw new Error("files denied");
      }
      io.send("approved "+manifest(false));
      if (await io.read()!=="approved "+manifest(true) || closed) {
        await stop();
        throw new Error("incompatible manifests");
      }
      await batch.begin(owner,g);
      while (!closed && batch.generation===g) {
        const data=await batch.next(g);
        const packet=data?data.toString("ascii"):batch.done?"done":"wait";
        await background(packet.length,life.signal);
        if (batch.generation!==g || closed) break;
        io.send(packet);
        const remote=await io.read();
        if (packet==="done" && remote==="done") {
          closed=true;
          signal?.removeEventListener("abort",stop);
          await batch.close();
          return batch.results;
        }
        if (remote!=="done" && remote!=="wait") await batch.accept(g,Buffer.from(remote));
        if (packet==="wait" && remote==="wait")
          await delay(100,undefined,{signal:life.signal}); // background work yielded to a foreground task
      }
      throw new Error("file connection interrupted");
    } finally {
      active=undefined;
      batch.pause();
    }
  }
  return {
    stop,pause,
    listen:(address,port=0)=>listen(address,self,[peer],run,port,30000,1),
    connect:to=>dial(to,self,peer,run,life.signal)
  };
}
