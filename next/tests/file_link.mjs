// Drive real managed SCTP and disk writes alongside synthetic audio/video.
import assert from "node:assert/strict";
import {join,resolve} from "node:path";
import {mkdtemp,readFile,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {randomBytes} from "node:crypto";
import {fixture} from "../tools/fixture.mjs";
import {connectID} from "../tools/connect.mjs";
import {authority} from "../tools/network.mjs";
import {rendezvous} from "../tools/rendezvous.mjs";
import {stream} from "../tools/screen.mjs";
import {Transfers} from "../tools/files.mjs";
import {startRelay} from "./relay.mjs";

const out=resolve(process.argv[2]),ip="127.0.0.1";
const binary=join(out,process.platform==="win32"?"screen_test.exe":"screen_test");
const pub=({cert,pin})=>({cert,pin});
const [service,client,...hosts]=await Promise.all(["site","viewer","a","b","c","d"].map(n=>fixture(n,out)));
const records=hosts.map((host,i)=>({mode:"id",id:String(800000201+i),pin:service.pin,
  host:pub(host),client:pub(client),actor:"darwin",synthetic:true,screen:true}));

for (const n of (process.argv.length>3?process.argv.slice(3).map(Number):[1,2,4])) {
  const folder=await mkdtemp(join(tmpdir(),"odesk-files-"));
  const relay=await startRelay(out),controller=new AbortController();
  const payload=randomBytes(n===4?1000:4800);
  const src=join(folder,"来源");
  const batches=[];
  let site;
  try {
    await writeFile(src,payload);
    site=await rendezvous(ip,service,records,{maxRelays:4,
      turn:{udp:relay.ice.urls.slice(5).split("?")[0]},relayIPs:[ip],issue:()=>relay.ice});
    const tasks=records.slice(0,n).flatMap((record,i)=>[hosts[i],client].map((self,k)=>{
      const dest=join(folder,"接收"+i+"-"+k);
      const transfers=new Transfers([1,2].map((id,j)=>({id,kind:j?"clipboard":"file",
        ...k===j ? {send:src}:{receive:dest,limit:payload.length}})),
        event=>{if (process.env.ODESK_FILE_TRACE) console.log(i,k,event.id,event.state,event.offset);});
      batches.push({transfers,dest});
      return connectID({role:k?"client":"host",self,record,service:pub(service),
        server:authority(site),binary,recovery:true,addresses:[],forceRelay:true,allow:["udp"],
        signal:controller.signal},ep=>stream(ep,"audio",{audio:3,transfers}));
    }));
    const results=await Promise.allSettled(tasks);
    for (const result of results) {
      if (result.status==="rejected") throw result.reason;
      assert.equal(result.value.frames,7);
      assert.ok(result.value.sound.played>=100);
    }
    for (const {transfers,dest} of batches) {
      assert.deepEqual(transfers.results.map(j=>j.state),["complete","complete"]);
      assert.deepEqual(await readFile(dest),payload);
    }
    console.log("12B TURN",n,"pairs",payload.length,"bytes/direction, played",results.map(r=>r.value.sound.played),relay.stats());
  } catch (e) {
    console.error(batches.map(({transfers})=>transfers.results));
    throw e;
  } finally {
    controller.abort();
    await site?.close();
    await relay.close();
    await rm(folder,{force:true,recursive:true});
  }
}
