// B02 companion. Reuse the two public identities in an independent LAN realm.
// Only the synthetic endpoint handles keys. No cloud service or TURN is used.
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {join} from "node:path";
import {Endpoint,hostListener,connectByIP} from "../tools/path.mjs";

export async function parallelIP(out,host,client) {
  const binary=join(out,process.platform==="win32" ? "endpoint.exe":"endpoint");
  const address="127.0.0.1";
  const pub=({pin,cert})=>({pin,cert});
  const record={mode:"ip",network:"ip",actor:process.platform,pin:randomBytes(32),
    host:pub(host),client:pub(client)};
  const h=new Endpoint(binary,"host"),c=new Endpoint(binary,"client");
  const waiting=2,connecting=3,ready=5,ended=7;
  let count=0,closed=false;
  async function step(ep,cmd,expected) {
    const [status,...fields]=(await ep.command(cmd)).split(" ");
    const [state,,,,,keys,acks]=fields.map(Number);
    assert.equal(status,"ok",ep.role+" "+cmd);
    if (expected!==undefined) assert.equal(state,expected,ep.role+" "+cmd);
    return {keys,acks};
  }
  const release=()=>Promise.all([h.close(),c.close()]);
  try {
    const listener=await hostListener(address,h,host,record);
    try {
      await connectByIP(c,{...client,address},record,listener);
      await listener.settled();
    } finally { await listener.close(); }
    await step(c,"join");
    await step(h,"read",waiting);
    await step(c,"read",waiting);
    for (const action of ["approve","input","sample"]) {
      await step(h,action,connecting);
      await step(c,"read",connecting);
    }
    await step(c,"present",ready);
    await step(h,"read",ready);
  } catch (error) { await release(); throw error; }

  return {
    async check() {
      await step(c,"key",ready);
      ++count;
      assert.equal((await step(h,"read",ready)).keys,count);
      assert.equal((await step(c,"read",ready)).acks,count);
    },
    async close() {
      if (closed) return;
      closed=true;
      try {
        await step(c,"cancel",ended);
        await step(h,"read",ended);
        await step(c,"read",ended);
        assert.deepEqual(await Promise.all([h.command("close"),c.command("close")]),["closed","closed"]);
      } finally { assert.deepEqual(await release(),[0,0]); }
    }
  };
}
