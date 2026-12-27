// Test-only. The browser cannot set or change the decision over HTTP.
import {serve} from "../tools/browser.mjs";
import {SimulatedNode} from "../tools/wake.mjs";
import {createInterface} from "node:readline";
import {startRelay} from "./relay.mjs";
const modes = process.argv.slice(3);
const type = modes[0]?.startsWith("--") ? modes.shift().slice(2) : undefined;
const temporary = ["assist","pair"].includes(type) ? type : undefined;
const probe = type === "direct" || type === "turn";
const relay = type === "turn" ? await startRelay(process.argv[2]) : undefined;
const node = type && !temporary && !probe ? new SimulatedNode(type) : undefined;
const {url,id,password,pairCode,server} = await serve(process.argv[2],{node,temporary,fixture:{
  probe,relay,event:line => console.log(line),
  mode:() => modes.shift() ?? "web-reject"
}});
console.log(JSON.stringify({url,id,password,pairCode}));
createInterface({input:process.stdin}).on("close",async () => {
  if (node) console.log("sends "+node.sent);
  server.closeAllConnections();
  server.close();
  if (relay) {
    try { console.log(JSON.stringify(relay.stats())); }
    finally { await relay.close(); }
  }
});
