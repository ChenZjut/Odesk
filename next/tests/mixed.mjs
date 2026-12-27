// Actual H.264, PCMU and ordered fileBlock receipts over one shared TURN.
import assert from "node:assert/strict";
import {join,resolve} from "node:path";
import {fixture} from "../tools/fixture.mjs";
import {connectID} from "../tools/connect.mjs";
import {authority} from "../tools/network.mjs";
import {rendezvous} from "../tools/rendezvous.mjs";
import {stream} from "../tools/screen.mjs";
import {startRelay} from "./relay.mjs";
import {splitTraffic} from "../tools/traffic.mjs";

const out=resolve(process.argv[2]),ip="127.0.0.1",size=8192;
const binary=join(out,process.platform==="win32"?"screen_test.exe":"screen_test");
const pub=({cert,pin})=>({cert,pin});
const [service,client,...hosts]=await Promise.all(["shared","viewer","a","b","c","d"].map(n=>fixture(n,out)));
const traffic={audio:[64000,64000],files:[true,true]};
const records=hosts.map((host,i)=>({mode:"id",id:String(800000201+i),pin:service.pin,
  host:pub(host),client:pub(client),actor:"darwin",synthetic:true,screen:true,probe:true,traffic}));

for (const n of [1,2,4]) {
  const relay=await startRelay(out),controller=new AbortController();
  let site,ready=0;
  const amounts=[],traces=[];
  const expected=splitTraffic(2200000/n,traffic);
  async function measure(ep,trace) {
    const sender=ep.traffic,handle=ep.manage;
    let started=false,token,block,offset=0,count=0,samples=0,error;
    ep.manage=line=>{
      if (line==="@payload ready") {
        assert(!started);
        token=sender.enqueue(size);
        assert(token);
        started=true;
        ++ready;
      } else if (line==="@payload ack") {
        assert(block);
        offset+=block.bytes;
        assert(sender.confirm(performance.now(),block,offset));
        block=undefined;
      } else return handle(line);
      return true;
    };
    // Avoid starting a file while another pair is still negotiating. This
    // keeps all n subscriptions active for the first grants of both lanes.
    const timer=setInterval(()=>{
      if (ready!==n*2 || !started || ep.state!=="connected") return;
      try {
        const packet=sender.next(performance.now(),{audio:samples<8?160:0,fileBlocked:!!block});
        if (!packet) return;
        if (packet.kind==="audio") {
          ++samples;
          ep.io.send("payload audio");
        } else {
          assert.equal(packet.kind,"file");
          assert(!block && packet.token===token && packet.offset===offset);
          if (!count) {
            assert(trace.some(q=>q.budgetBps===expected.shareBps && q.videoBps===expected.videoBps));
            assert.equal(packet.bytes,Math.floor(expected.host.fileBps/160));
          }
          ++count;
          block=packet;
          ep.io.send("payload file "+block.bytes);
        }
      } catch(e) { error=e; clearInterval(timer); controller.abort(); }
    },5);
    try {
      const result=await stream(ep,"bench-quota");
      const p=result.probe;
      assert.deepEqual([p.done,p.sent,p.played,p.decoded,p.acknowledged,offset,samples],
        [1,8,8,1,count,size,8]);
      assert.equal(sender.pending,0);
      assert.equal(result.frames,2);
      if (ep.role==="client") assert(p.ack>=p.click && p.feedback>=p.click && p.click>0);
      amounts.push(count);
    } finally {
      clearInterval(timer);
      if (error) throw error;
    }
  }
  try {
    site=await rendezvous(ip,service,records,{maxRelays:4,
      turn:{udp:relay.ice.urls.slice(5).split("?")[0]},relayIPs:[ip],issue:()=>relay.ice});
    const tasks=records.slice(0,n).flatMap((record,i)=>[hosts[i],client].map((self,k)=>{
      const trace=[];
      traces.push(trace);
      return connectID({role:k?"client":"host",self,record,service:pub(service),
        server:authority(site),binary,recovery:true,addresses:[],forceRelay:true,allow:["udp"],
        signal:controller.signal,onRoute:m=>{ if (m.stage==="quota") trace.push(m); }},ep=>measure(ep,trace));
    }));
    const results=await Promise.allSettled(tasks);
    for (const result of results) if (result.status==="rejected") throw result.reason;
    assert.equal(ready,n*2);
    assert.equal(relay.stats().dropped,0);
    console.log("08A duplex",n,"pairs",expected.videoBps,"primary video bps",size*2*n,
      "file bytes",amounts,"blocks per sender",relay.stats());
  } catch (e) {
    console.error("08A duplex",ready,"ready",traces.map(t=>t.map(q=>q.budgetBps)));
    throw e;
  } finally {
    controller.abort();
    await site?.close();
    await relay.close();
  }
}
