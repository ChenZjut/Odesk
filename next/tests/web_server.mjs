// Test-only. The browser cannot set or change the decision over HTTP.
import {serve} from "../tools/browser.mjs";
import {createInterface} from "node:readline";
const modes = process.argv.slice(3);
const {url,id,password,server} = await serve(process.argv[2],{fixture:{
  event:line => console.log(line),
  mode:() => modes.shift() ?? "web-reject"
}});
console.log(JSON.stringify({url,id,password}));
createInterface({input:process.stdin}).on("close",() => {
  server.closeAllConnections();
  server.close();
});
