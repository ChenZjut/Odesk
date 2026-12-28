// Test-only. The browser cannot set or change the decision over HTTP.
import {serve} from "../tools/browser.mjs";
import assert from "node:assert/strict";
import {RouteMeter} from "../tools/meter.mjs";
import {SimulatedNode} from "../tools/wake.mjs";
import {createInterface} from "node:readline";
import {startRelay} from "./relay.mjs";
const modes = process.argv.slice(3);
const type = modes[0]?.startsWith("--") ? modes.shift().slice(2) : undefined;
const temporary = ["assist","pair"].includes(type) ? type : undefined;
const probe = type === "direct" || type === "turn";
const relay = type === "turn" ? await startRelay(process.argv[2]) : undefined;
const node = type && !temporary && !probe ? new SimulatedNode(type) : undefined;
// Keep all admissions in one report day, even if the suite crosses midnight.
const day = Date.now();
const meter = new RouteMeter(":memory:",{wall:()=>day});
let sessions=0,painted=0;
function event(line) {
  if (line.startsWith("screen ")) {
    const [,opens,frames] = line.split(" ").map(Number);
    if (opens) ++sessions;
    if (frames) ++painted;
  }
  if (line === "idle") {
    const report = meter.report(), web = report.by_kind.web.today;
    assert.equal(report.write_errors,0);
    assert.equal(report.today.sessions,sessions);
    assert.equal(web.sessions,sessions);
    assert.equal(web.closed,sessions);
    assert.equal(web.initial_direct,relay ? 0:painted);
    assert.equal(web.initial_relay,relay ? painted:0);
    assert.equal(web.unknown,sessions-painted);
    if (sessions) assert.ok(web.duration_ms > 0);
  }
  console.log(line);
}
const {url,id,password,pairCode,server} = await serve(process.argv[2],{node,temporary,meter,systemAudio:modes.includes('web-sound'),fixture:{
  probe,relay,event,
  mode:() => modes.shift() ?? "web-reject"
}});
console.log(JSON.stringify({url,id,password,pairCode}));
createInterface({input:process.stdin}).on("close",async () => {
  if (node) console.log("sends "+node.sent);
  server.closeAllConnections();
  server.close();
  // A failed browser assertion can close stdin before the last native
  // release has reported its final counters.
  process.once("beforeExit",()=>meter.close());
  if (relay) {
    try { console.log(JSON.stringify(relay.stats())); }
    finally { await relay.close(); }
  }
});
