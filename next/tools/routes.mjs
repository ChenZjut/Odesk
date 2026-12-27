import {isIP} from "node:net";
import {createHash,randomBytes} from "node:crypto";
import {target,iceLine,requireRoute as check} from "./network.mjs";
import {scope} from "./path.mjs";

export const transports = ["udp","tcp","tls"];
export const hex = v => v.toString("hex");
export const nonce = () => hex(randomBytes(32));

export function policy({network="both",addresses=[],proxy,forceRelay=false,allow=transports,udpPorts}) {
  check(network === "both" || network === "id","id-disabled");
  check(Array.isArray(addresses) && addresses.length <= 4 && addresses.every(ip =>
    typeof ip === "string" && isIP(ip) && target(ip).address === ip),"invalid-interface");
  check(Array.isArray(allow) && allow.length <= 3 && allow.every(v => transports.includes(v)) &&
        typeof forceRelay === "boolean","invalid-policy");
  iceLine(udpPorts);
  const direct = proxy || forceRelay ? [] : [...new Set(addresses)];
  const relays = transports.filter(t => allow.includes(t) && !(proxy && t === "udp"));
  check(direct.length || relays.length,"no-permitted-route");
  return {direct,relays};
}
export function routes([host,client],deployment) {
  const attempts = [];
  for (const family of [6,4]) {
    const hs = host.direct.filter(a => isIP(a) === family);
    const cs = client.direct.filter(a => isIP(a) === family);
    // Prefer the actual uplink and then one alternative, bounded per family.
    const pairs = hs.flatMap((h,i) => cs.map((c,j) => ({h,c,rank:i+j+(i!==j ? 2:0)})));
    for (const {h,c} of pairs.sort((a,b) => a.rank-b.rank).slice(0,2)) {
      const stun = deployment.stun?.[family];
      const across = host.egress !== client.egress;
      const privateIP = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
      const mappedOnly = !!stun && (deployment.mappedOnly === true ||
        (across && family===4 && privateIP(h) && privateIP(c)));
      attempts.push({kind:"direct",family,bind:[h,c],stun,mappedOnly});
    }
  }
  for (const kind of transports) {
    if (!host.relays.includes(kind) || !client.relays.includes(kind) || !deployment.turn?.[kind]) continue;
    attempts.push({kind,at:deployment.turn[kind],relayIPs:deployment.relayIPs});
  }
  return attempts;
}
export function selected(value,kind) {
  return kind === "direct" ? /^selected (host|srflx|prflx) (host|srflx|prflx)$/.test(value)
                           : value === "selected relay relay";
}
export function description(text,route,index) {
  check(typeof text === "string" && text.length < 32768 && !(text.length%2) && /^[a-f0-9]+$/.test(text),
        "bad-description");
  const sdp = Buffer.from(text,"hex").toString("latin1");
  check(!/[^\x20-\x7e\r\n\t]/.test(sdp) && sdp.includes("a=fingerprint:"),"bad-description");
  const candidates = sdp.split(/\r?\n/).filter(l => l.includes("candidate:"));
  check(candidates.length && candidates.length <= 8,"bad-candidates");
  for (const line of candidates) {
    const [base,component,transport,,address,port,typ,type] = line.trim().split(/\s+/);
    check(/^a=candidate:\S+$/.test(base) && component === "1" && transport?.toLowerCase() === "udp" &&
      typ === "typ" && isIP(address) && /^\d{1,5}$/.test(port) && +port && +port <= 65535,"bad-candidate");
    const ip = target(address).address;
    const permitted = route.kind === "direct"
      ? (!route.mappedOnly && type === "host" && ip === route.bind[index]) ||
        (type === "srflx" && route.stun && isIP(ip) === route.family)
      : type === "relay" && route.relayIPs.includes(ip);
    check(permitted,"candidate-policy");
  }
  return text;
}
export function binding(r,nonces,route,offer,answer) {
  // Include both independent local nonces. Never include proxy or TURN credentials.
  return createHash("sha256").update(JSON.stringify(["OD07A",hex(r.pin),r.id,hex(r.host.pin),
    hex(r.client.pin),r.actor,!!r.viewOnly,!!r.synthetic,nonces,route.kind,route.bind,route.at,offer,answer])).digest();
}
export function resumption(r,initial,owner,fresh) {
  const {session,generation,permission,display,access}=owner;
  const channel=createHash("sha256").update("OD07B").update(initial).update(fresh)
    .update(JSON.stringify([session,generation,permission,display,access])).digest();
  return {...scope(r,initial),channel,session:BigInt(session),generation,permission,access};
}
export function send(io,step,value=true) { io.send(JSON.stringify([step,value])); }
export async function receive(io,step,timeout=20000) {
  const msg = JSON.parse(await io.read(timeout));
  check(Array.isArray(msg) && msg.length===2,"protocol");
  if (msg[0] === "error") {
    const known = ["busy","no-route","relay-busy","invalid-capacity","offline","identity","authentication","candidate-policy","cancelled","revoked","expired"];
    check(false,known.includes(msg[1]) ? msg[1] : "setup");
  }
  check(msg[0] === step,"protocol");
  return msg[1];
}
