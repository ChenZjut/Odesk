// Outbound-only ID registration and setup. The server never accepts a
// destination from ID lookup and never receives desktop or input data.
import {isIP} from "node:net";
import {listen,scope,signature} from "./path.mjs";
import {NetworkError,target,requireRoute as check} from "./network.mjs";
import {turnTicket} from "./turn-link.mjs";
import {routes,policy,hex,description,selected,binding,receive,send,resumption} from "./routes.mjs";
import {LiveSession} from "./live.mjs";
import {RouteCache} from "./recovery.mjs";
import {RelayPool,MIN_PAIR_BPS} from "./quota.mjs";
import {splitTraffic} from "./traffic.mjs";

const waitMs = 90000;
function validate(deployment) {
  const {turn,stun,relayIPs,maxRelays=1} = deployment;
  check(Number.isInteger(maxRelays) && maxRelays>=0 && maxRelays<=4,"invalid-capacity");
  for (const [family,at] of Object.entries(stun??{}))
    check(isIP(target(at,3478).address) === Number(family) && ["4","6"].includes(family),"invalid-stun");
  if (!turn) return;
  for (const [kind,at] of Object.entries(turn)) {
    check(["udp","tcp","tls"].includes(kind),"turn-transport");
    target(at,kind==="tls" ? 5349:3478);
  }
  check(Array.isArray(relayIPs) && relayIPs.length && relayIPs.every(ip =>
    isIP(ip) && target(ip).address === ip),"invalid-relay-address");
  if (!deployment.issue) turnTicket(deployment.secret);
}

async function negotiate(service,r,peers,deployment,capacity,slot,move) {
  const nonces = peers.map(p => p.nonce);
  const both = step => Promise.all(peers.map(p => receive(p.io,step)));
  const reply = (step,values) => peers.forEach((p,i) => send(p.io,step,values[i]));
  const result = (step,value) => reply(step,[value,value]);
  const held = slot.seat;
  const authorized=()=>{
    check(!capacity.revoked.has(r.id),"revoked");
    check(!move?.cancelled,"cancelled");
  };
  const cacheKey=JSON.stringify([hex(service.pin),r.id,hex(r.host.pin),hex(r.client.pin),
    peers.map(p=>[p.egress,p.direct,p.relays])]);
  let keep=false;
  try {
    let plans=capacity.cache.prefer(cacheKey,routes(peers,deployment),performance.now());
    if (move?.upgrade) plans=plans.filter(p=>p.kind==="direct");
    if (move) plans=plans.filter((p,i,list)=>list.findIndex(other=>
      p.kind===other.kind && p.family===other.family)===i);
    for (const route of plans) {
      authorized();
      const relay = route.kind !== "direct";
      if (relay && !slot.seat) {
        const managed=peers.every(p=>p.managed && p.leases);
        // Legacy lab replays have no grant receiver. Never multiplex them
        // with managed sessions or silently fall back to unlimited sending.
        check(managed || (!deployment.relayState && peers.every(p=>!p.managed)),"invalid-capacity");
        slot.seat=capacity.pool.reserve(!managed);
      }
      if (relay && move) slot.seat.prepare();
      for (const peer of peers) {
        const ticket = !relay ? undefined : deployment.issue ? deployment.issue() : turnTicket(deployment.secret);
        // Only the initial negotiation opts into the new control reports.
        const meter=deployment.meter && peer.managed && !move ? true:undefined;
        // 1 is the native gated state, not a usable bit rate.
        send(peer.io,"route",{route,nonces,ticket,meter,shareBps:relay?1:0,
          leases:relay && peer.managed,traffic:!move && peer.managed ? r.traffic:undefined});
      }
      // Both workers must leave each barrier together before either can retry.
      const [ready,offer] = await both("offer");
      if (!ready || !offer) { result("offer",false); continue; }
      check(ready === true,"protocol");
      reply("offer",[description(offer,route,1),true]);
      const [answer,waiting] = await both("answer");
      if (!answer) { result("answer",false); continue; }
      check(waiting === true,"protocol");
      reply("answer",[true,description(answer,route,0)]);
      const pair = await both("selected");
      if (pair.includes(false)) { result("selected",false); continue; }
      check(pair.every(v => selected(v,route.kind)),"candidate-policy");
      if (move) move.signed=true;
      result("selected",true);
      const fresh=binding(r,nonces,route,offer,answer);
      const expected=move ? resumption(r,move.initial,move.owner,fresh):scope(r,fresh);
      const challenges = await both("challenge");
      check(challenges[0] !== challenges[1] && challenges.every(c => /^[0-9a-f]{456}$/.test(c)),"authentication");
      const proofs = await Promise.all(challenges.map(c => signature(service,c,expected)));
      reply("challenge",[challenges[1],challenges[0]]);
      const device = await both("proof");
      check(device.every(s => /^[0-9a-f]{258}$/.test(s)),"authentication");
      reply("proof",proofs.map((proof,i) => [proof,device[1-i]]));
      check((await both("bound")).every(v => v === true),"authentication");
      authorized();
      if (move) {
        result("bound",true);
        check((await both("switched")).every(v=>v===true),"authentication");
        authorized();
        result("committed",true);
        if (!relay && slot.seat) slot.release(true);
        keep=true;
        capacity.cache.remember(cacheKey,route.kind,route.family,performance.now());
        return route.kind;
      }
      check(peers[0].managed===peers[1].managed,"identity");
      result("bound",true);
      for (const p of peers) p.socket.setTimeout(0);
      if (peers[0].managed) {
        capacity.cache.remember(cacheKey,route.kind,route.family,performance.now());
        const session=new LiveSession(fresh,route.kind,(pair,m)=>
          negotiate(service,r,pair,deployment,capacity,slot,m),deployment.meter,slot);
        capacity.sessions.set(r.id,session);
        try { await session.run(peers); }
        finally { capacity.sessions.delete(r.id); }
        return;
      }
      // No extra keepalives. Release after both ends leave or lose signaling.
      // An established data path does not depend on this socket remaining open.
      await Promise.allSettled(peers.map(p => receive(p.io,"done",3600000)));
      return;
    }
    throw new NetworkError("no-route");
  } finally {
    if (!keep && !held && slot.seat) slot.release(!slot.issued);
  }
}

export async function rendezvous(address,service,records,deployment={}) {
  validate(deployment);
  for (const r of records) if (r.traffic!==undefined) {
    // Both directions use the same trusted subscription profile. This only
    // reserves bandwidth and never authorizes a track or a transfer.
    const plan=splitTraffic(MIN_PAIR_BPS,r.traffic);
    check(plan.screens.some(s=>s.id===1 && !s.preview && s.bps>=64000),"invalid-capacity");
  }
  const table = new Map(records.map(r => [r.id,r]));
  check(table.size === records.length && records.every(r => r.mode==="id" && /^\d{9}$/.test(r.id) &&
    r.pin.equals(service.pin) && !r.host.pin.equals(r.client.pin) &&
    ![r.host,r.client].some(p => p.pin.equals(service.pin))),"invalid-enrollment");
  const enrolled = [...new Map(records.flatMap(r => [r.host,r.client]).map(p => [hex(p.pin),p])).values()];
  const pending=new Map(), active=new Set(), revoked=new Set();
  const pool=new RelayPool(deployment);
  const capacity={pool,cache:new RouteCache(),sessions:new Map(),revoked};
  function fail(io,code) { try { send(io,"error",code); } catch { /* disconnected */ } }
  async function serve(io,socket,caller) {
    try {
      const hello = await receive(io,"hello",5000);
      const {id,role,probe,nonce,direct,relays} = hello;
      const r = table.get(id);
      check(r && (role === "host" || role === "client") && caller.pin.equals(r[role].pin) &&
            hello.other === hex(r[role === "host" ? "client":"host"].pin) &&
            hello.actor === r.actor && hello.view === !!r.viewOnly && hello.synthetic === !!r.synthetic,"identity");
      check(!revoked.has(id),"revoked");
      if (probe) return send(io,"verified");
      check(/^[0-9a-f]{64}$/.test(nonce),"identity");
      const p = {role,nonce,io,socket,egress:socket.remoteAddress,managed:hello.managed===true,leases:hello.leases===1,
        key:hello.rejoin,...policy({addresses:direct,allow:relays})};
      if (p.key!==undefined) {
        const session=capacity.sessions.get(id);
        check(p.managed && session && p.key===session.key,"expired");
        return await (hello.move ? session.stage(p,hello.move):session.attach(p));
      }
      const first = pending.get(id);
      check(!active.has(id) && first?.role !== role,"busy");
      if (!first) {
        return await new Promise(resolve => {
          const finish = () => {
            clearTimeout(timer);
            socket.off("close",finish);
            if (pending.get(id)===p) pending.delete(id);
            resolve();
          };
          const timer = setTimeout(() => { fail(io,"offline"); finish(); },role==="host" ? waitMs:8000);
          p.matched = () => {
            clearTimeout(timer);
            socket.off("close",finish);
            pending.delete(id);
          };
          p.finish = finish;
          pending.set(id,p);
          socket.once("close",finish);
        });
      }
      first.matched();
      active.add(id);
      try {
        check(first.nonce !== nonce && !first.socket.destroyed,"cancelled");
        const slot={release(confirmed) {
          const seat=this.seat;
          if (!seat) return;
          this.seat=undefined;
          seat.release(confirmed);
        }};
        await negotiate(service,r,role==="host" ? [p,first]:[first,p],deployment,capacity,slot);
      } catch (e) {
        const code = e instanceof NetworkError ? e.message : "authentication";
        fail(first.io,code);
        fail(io,code);
      } finally {
        active.delete(id);
        first.finish();
      }
    } catch (e) { fail(io,e instanceof NetworkError ? e.message:"identity"); }
  }
  const listeners = [];
  try {
    for (const ip of Array.isArray(address) ? address:[address]) {
      // Leave room for a parallel ICE replacement per active pair.
      listeners.push(await listen(ip,service,enrolled,serve,listeners[0]?.port ?? deployment.port,
        waitMs+10000,Math.max(8,4*(deployment.maxRelays??1)+2)));
    }
    check(listeners.length,"invalid-interface");
    return {address:listeners[0].address,port:listeners[0].port,
      stats:()=>({pending:pending.size,active:active.size,relays:pool.localCount()}),
      quota:()=>pool.stats(),
      dropSignal:(id,role)=>capacity.sessions.get(id)?.drop(role),
      revoke(id) {
        if (!table.has(id)) return false;
        revoked.add(id);
        const first=pending.get(id);
        if (first) { fail(first.io,"revoked"); first.finish(); }
        capacity.sessions.get(id)?.stop("revoked");
        return true;
      },
      close:()=>{
        for (const session of capacity.sessions.values()) session.stop("closed");
        return Promise.all(listeners.map(l => l.close())).finally(()=>pool.close());
      }};
  } catch (e) {
    await Promise.all(listeners.map(l => l.close()));
    pool.close();
    throw e;
  }
}
