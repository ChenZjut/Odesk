// 06C native. Persistent endpoint processes, fresh authenticated attempts and ICE allocations.
import assert from "node:assert/strict";
import {writeFileSync} from "node:fs";
import {resolve,join} from "node:path";
import {pair} from "../tools/screen.mjs";
import {startRelay} from "./relay.mjs";

const out = resolve(process.argv[2]), count = Number(process.argv[3] ?? 20);
assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 20);
const binary = join(out,process.platform === "win32" ? "screen_test.exe" : "screen_test");
const report = {platform:process.platform,arch:process.arch,synthetic:true,rows:[]};
function save() {
  writeFileSync(join(out,"integration-native.json"),JSON.stringify(report,null,2)+"\n");
}
for (const route of ["direct","turn-udp"]) {
  let relay;
  const rows = [];
  const pids = new Set();
  try {
    await pair(out,binary,Array.from({length:count},()=>["bench",true,true]),(_,h,c,timing) => {
      const row = {route,round:rows.length+1,...timing,relay:relay?.stats()};
      for (const [side,e] of [["host",h],["viewer",c]]) {
        const {pid,...life} = e.lifecycle;
        pids.add(pid);
        row[side] = {frames:e.frames,...life,...e.probe};
      }
      report.rows.push(row);
      rows.push(row);
      save();
      for (const e of [h,c]) {
        assert.equal(e.frames,2);
        assert.equal(e.lifecycle.reason,"cancelled");
        const {received,acknowledged,sent,played,decoded,done} = e.probe;
        assert.deepEqual([received,acknowledged,sent,played,decoded,done],[1,1,8,8,1,1]);
      }
      assert.equal(h.opens,1);
      assert.equal(c.opens,0);
      assert.equal(h.lifecycle.confirmed,1);
      const {admit,first,click,ack,feedback} = c.probe;
      assert.ok(admit > 0 && first >= admit && click >= first && ack >= click && feedback > click);
      row.firstMs = timing.setup+first;
      row.ackMs = ack-click;
      row.visibleMs = feedback-click;
      console.log(route,row.round,"submit to frame, click to ack, click to feedback (ms)",
                  row.firstMs,row.ackMs,row.visibleMs,"egress B",row.relay?.bytes ?? 0);
    },{route:async()=>{
      if (relay) { await relay.close(); relay = undefined; }
      if (route === "turn-udp") relay = await startRelay(out);
      return relay?.uri;
    }});
    assert.equal(rows.length,count);
    assert.equal(pids.size,2);
    if (count === 20) {
      for (const side of ["host","viewer"]) {
        for (const [key,limit] of [["handles",8],["kib",65536]]) {
          const data = rows.map(r=>r[side][key]);
          assert.ok(data.every(v=>Number.isInteger(v) && v>0));
          assert.ok(Math.max(...data.slice(-5))-Math.max(...data.slice(3,8)) <= limit,side+" "+key);
        }
      }
    }
    save();
  } catch (error) {
    report.failure = {route,completed:rows.filter(r=>r.visibleMs).length};
    save();
    throw error;
  } finally {
    if (relay) await relay.close();
  }
}
