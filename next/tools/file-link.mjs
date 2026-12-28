// Private endpoint pipe. No paths or payloads enter the route trace.
export function attachFiles(ep,batch) {
  batch.claim();
  const owner=Object.freeze({});
  let progress=0;
  let outstanding=false,closed=false,reading=false,idle=false;
  const local=(g,text)=>{
    if (closed || !g || batch.generation!==g || ep.state!=="connected") return;
    ep.io.send("bulk "+g+" "+text);
  };
  function pause() {
    batch.pause();
    outstanding=reading=idle=false;
  }
  function close() {
    if (!closed && !idle && batch.generation) {
      try { local(batch.generation,"idle"); } catch { /* child already exited */ }
    }
    closed=true;
    clearInterval(timer);
    return batch.close();
  }
  async function pump() {
    const g=batch.generation;
    if (!g || closed || idle) return;
    // An older or non-participating peer may never bind stream 8.
    if (!reading && performance.now()-progress>=30000) return close();
    if (outstanding || reading) return;
    if (batch.done) {
      idle=true;
      local(g,"idle");
      return;
    }
    outstanding=true;
    const packet=await batch.next(g);
    if (g!==batch.generation) return;
    if (packet) local(g,packet.toString("hex"));
    else outstanding=false;
  }
  async function event(line) {
    if (closed) return;
    const [op,serial,data]=line.split(" "),g=Number(serial);
    if (op==="@bulk-up") {
      pause();
      progress=performance.now();
      await batch.begin(owner,g);
    } else if (g!==batch.generation) return;
    else if (op==="@bulk-sent") {
      outstanding=false;
      progress=performance.now();
    }
    else if (op==="@bulk-data") {
      reading=true;
      await batch.accept(g,Buffer.from(data,"hex"));
      if (g!==batch.generation) return;
      reading=false;
      progress=performance.now();
      local(g,"read");
    }
    await pump();
  }
  const timer=setInterval(()=>pump().catch(close),25);
  return {event:line=>event(line).catch(close),pause,close};
}
