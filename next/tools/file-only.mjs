// No screen process, control grant, or broker recovery credential.
import {listen,dial} from "./path.mjs";
import {background} from "./background.mjs";

export function fileOnly({self,peer,invitation,batch,approve,signal}) {
  if (!/^[a-f0-9]{32}$/.test(invitation) || typeof approve!=="function")
    throw new Error("file invitation required");
  batch.claim(true);
  const owner=Object.freeze({}),pin=peer.pin.toString("hex");
  const life=new AbortController();
  let active,revision=0,closed=false;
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
      io.send("approved");
      if (await io.read()!=="approved" || closed) throw new Error("peer unavailable");
      await batch.begin(owner,g);
      while (!closed) {
        const data=await batch.next(g);
        const packet=data?data.toString("ascii"):batch.done?"done":"wait";
        await background(packet.length,life.signal);
        io.send(packet);
        const remote=await io.read();
        if (packet==="done" && remote==="done") {
          closed=true;
          signal?.removeEventListener("abort",stop);
          await batch.close();
          return batch.results;
        }
        if (remote!=="done" && remote!=="wait") await batch.accept(g,Buffer.from(remote));
        if (packet==="wait" && remote==="wait") throw new Error("incompatible manifests");
      }
    } finally {
      active=undefined;
      batch.pause();
    }
  }
  return {
    stop,
    listen:(address,port=0)=>listen(address,self,[peer],run,port,30000,1),
    connect:to=>dial(to,self,peer,run,life.signal)
  };
}
