import {dial} from "./path.mjs";
import {target,NetworkError,requireRoute as check} from "./network.mjs";
import {hex,send,receive} from "./routes.mjs";
import {Recovery,SignalLogins} from "./recovery.mjs";
import {LeaseReceiver} from "./lease.mjs";
import {tiers} from "./traffic.mjs";

const now=()=>performance.now();
const fatal=e=>e instanceof NetworkError &&
  !["tcp-connect","proxy-closed","proxy-connect","no-route","relay-busy","offline"].includes(e.message);
const matches=(a,b)=>a && b && ["session","generation","permission","display","access"].every(k=>a[k]===b[k]);

// Runs for the lifetime of one original screen process. The control socket is
// replaceable. Neither opening one nor staging a new PC invokes run() again.
export async function supervise({io,socket,ep,options,detail,initial,bound,meter,shareBps,traffic,link,run,hello,stage}) {
  const {service,self,record,role,signal,proxy,onRoute}=options;
  const identity=hex(service.pin)+"/"+hex(self.pin);
  const key=hex(initial);
  let control,owner,policy,active,reply,serial=0,readyEarly,stopped=false,online=true;
  let requested=false,waiting=false,synced=false,nextProbe=Infinity,lastSeen=now(),ping=now()+10000;
  let addresses=options.addresses,redialing=false;
  let silentSince,presented;
  let tier="active";
  let admitted=false,painted=0,bulkEarly;
  const lifetime=new AbortController(),logins=new SignalLogins();
  const until=now()+180000;
  const report=(stage,fields={})=>onRoute?.({stage,...fields});
  const current=()=>({...options,addresses});
  const emit=(op,extra={})=>{
    if (!control) return false;
    try { send(control.io,"control",{op,owner,...extra}); return true; }
    catch { control.socket.destroy(); return false; }
  };
  function local(command) {
    if (ep.state!=="connected") return false;
    try { ep.io.send(command); return true; } catch { return false; }
  }
  const lease=new LeaseReceiver({service:hex(service.pin),key,role,emit,local,report,
    processBudget:options.processBudget,deviceBps:options.deviceBps,demand:traffic,
    onRate:(g,bps)=>policy?.quota(g,bps)});
  lease.switchTo(1,detail.kind);
  ep.traffic=lease.sender;
  let drained;
  const closed=new Promise(resolve=>{ drained=resolve; });
  function stop(reason) {
    if (stopped) return;
    stopped=true;
    ep.files?.close();
    lease.close();
    if (reason!=="closed" || waiting || active) local(reason==="revoked" ? "revoke":"stop");
    emit(reason==="revoked" ? "revoke":"done");
    logins.stop(identity);
    policy?.stop(reason);
    lifetime.abort();
    reply?.reject(new Error("ended"));
    reply=undefined;
    link?.close();
    report("ended",{reason});
  }
  function pause(fromPeer=false) {
    if (stopped || !owner) return;
    if (!waiting) {
      waiting=true;
      requested=false;
      ep.files?.pause();
      local("pause");
      lease.pause();
      policy.lost(now(),{online,since:silentSince});
      report("recovering",{generation:owner.generation});
      if (!fromPeer) emit("pause");
    }
  }
  function ready(next) {
    if (stopped) return;
    if (active && next.generation!==owner.generation) { readyEarly=next; return; }
    check([next.session,next.display,next.generation,next.permission].every(n=>Number.isSafeInteger(n)&&n>0) &&
      [1,2].includes(next.access) && !(record.viewOnly && next.access!==1),"identity");
    if (!owner) {
      check(next.generation===1,"identity");
      policy=new Recovery({...next,kind:detail.kind,viewOnly:next.access===1,expires:until,shareBps:lease.rate,
        deviceBps:options.deviceBps,target:key,release:p=>report("released",{route:p.route,kind:p.kind})});
      if (shareBps===2) policy.quota(next.generation,lease.rate);
    } else {
      check(matches(next,owner) && policy.ready(now(),{...next,route:policy.state.route,frame:true,
        input:next.access===2}),"identity");
    }
    owner=next;
    presented=next.generation;
    if (bulkEarly==="@bulk-up "+next.generation) ep.files?.event(bulkEarly);
    bulkEarly=undefined;
    emit("ready");
    const {route,budgetBps,kind}=policy.state;
    report("ready",{...next,route,kind,budgetBps:Number.isFinite(budgetBps)?budgetBps:null});
  }
  ep.shareBps=shareBps;
  ep.manage=value=>{
    try {
      if (value.startsWith("@bulk-")) {
        if (readyEarly && value==="@bulk-up "+readyEarly.generation) bulkEarly=value;
        else if (!waiting && !stopped) ep.files?.event(value);
      } else if (value.startsWith("@need-lease ")) lease.need(Number(value.slice(12)));
      else if (role==="host" && value.startsWith("@attention ")) {
        const [generation,level,dpi,motion]=value.slice(11).split(" ").map(Number);
        if (generation!==owner?.generation || waiting || !tiers[level]) return true;
        const changed=tier!==tiers[level];
        tier=tiers[level];
        lease.setTier(tier);
        if (changed && synced) emit("attention",{tier});
        report("attention",{generation,tier,dpi,motion:["steady","scroll","drag","zoom"][motion]});
      }
      else if (role==="host" && value.startsWith("@queue ")) {
        const [generation,inFlight,peakFrames,peakBytes,oldestMs,blockedMs,pacedMs,encodeMs,
          replaced,skipped,videoBytes,repairBytes]=value.slice(7).split(" ").map(Number);
        if (generation===owner?.generation)
          report("queue",{generation,inFlight,peakFrames,peakBytes,oldestMs,blockedMs,pacedMs,
            encodeMs,replaced,skipped,videoBytes,repairBytes,loss:null});
      } else if (role==="host" && value.startsWith("@fps ")) {
        const [generation,elapsedMs,requested,negotiated,device,source,budget,target,capture,videoBps,
          acquired,encoded,presented,axis]=value.slice(5).split(" ").map(Number);
        if (generation===owner?.generation)
          report("cadence",{generation,elapsedMs,requested,negotiated,device,source,budget,target,capture,
            videoBps,acquired,encoded,presented,pressure:["none","queue","device","presentation"][axis]});
      } else if (value.startsWith("@lease ")) {
        const [generation,serial]=value.slice(7).split(" ").map(Number);
        lease.ack(generation,serial);
      } else if (meter && role==="host" && value==="@admit") {
        admitted=true;
        emit("admit");
      } else if (meter && role==="host" && /^@paint [1-9]\d*$/.test(value)) {
        painted=Number(value.slice(7));
        emit("paint",{generation:painted});
      } else if (value.startsWith("@ready ")) {
        const [session,generation,permission,display,access]=value.slice(7).split(" ").map(Number);
        ready({session,generation,permission,display,access});
      } else if (value==="@admit" || value.startsWith("@paint ")) return true;
      else if (value==="@down") pause();
      else if (value==="@silent") {
        silentSince=Math.max(0,now()-5000);
        ping=now(); // Check the independent path before declaring a network outage.
      } else if (value==="@alive") silentSince=undefined;
      else {
        const offset=value.indexOf(" "),id=Number(value.slice(1,offset));
        if (reply && reply.id===id) reply.resolve(value.slice(offset+1));
      }
    } catch { stop("identity"); }
    return true;
  };

  async function switchPath(event) {
    if (stopped || active || !online || !matches(event.owner,owner)) return;
    const token=policy.begin(now(),event.upgrade);
    if (!token) return;
    requested=false;
    const abort=AbortSignal.any([token.signal,lifetime.signal]);
    const move={ep,owner,initial,upgrade:event.upgrade,id:event.id,
      discard:()=>local("discard"),
      call:async command=>{
        abort.throwIfAborted();
        check(!reply,"protocol");
        const id=++serial;
        let interrupted;
        try {
          return await new Promise((resolve,reject)=>{
            interrupted=()=>reject(new Error("interrupted"));
            reply={id,resolve,reject};
            abort.addEventListener("abort",interrupted,{once:true});
            if (!local(id+" "+command)) reject(new Error("closed"));
          });
        } finally {
          abort.removeEventListener("abort",interrupted);
          if (reply?.id===id) reply=undefined;
        }
      }};
    active=move;
    const opts={...current(),signal:abort};
    let result;
    try {
      const msg={...hello(opts,false),rejoin:key,move:move.id};
      report(event.upgrade?"upgrading":"retrying",{generation:owner.generation});
      result=await dial(target(options.server),self,service,(conn,net)=>{
        send(conn,"hello",msg);
        return stage(conn,net,opts,msg,move);
      },abort,proxy);
      abort.throwIfAborted();
      const next={...owner,generation:owner.generation+1};
      check(policy.commit(now(),token,{...next,kind:result.detail.kind,target:key,shareBps:0}),"expired");
      link?.close();
      link=result.link;
      bound=result.bound;
      owner=next;
      silentSince=undefined;
      synced=waiting=requested=false;
      tier="active";
      lease.setTier(tier);
      lease.switchTo(next.generation,result.detail.kind);
      active=undefined;
      onRoute?.(result.detail);
      if (readyEarly) { const seen=readyEarly; readyEarly=undefined; ready(seen); }
    } catch (e) {
      result?.link?.close();
      if (stopped) return;
      if (move.signed || fatal(e)) return stop(e instanceof NetworkError ? e.message:"authentication");
      move.discard();
      policy.fail(now(),token);
      requested=false;
      report("path-failed",{retained:!waiting});
    } finally { active=undefined; }
  }
  function event(m) {
    if (stopped) return;
    if (m.op==="end") return stop(["closed","revoked","expired","relay-busy"].includes(m.reason)?m.reason:"authentication");
    if (m.op==="quota-due") lease.request(m.generation);
    if (m.op==="quota") lease.accept(m);
    if (m.op==="pause") pause(true);
    if (m.op==="synced" && m.generation===owner?.generation) {
      synced=true;
      if (role==="host") emit("attention",{tier});
      if (role==="client" && policy.state.kind!=="direct" && !proxy && !options.forceRelay)
        nextProbe=now()+5000;
    }
    if (m.op==="move") switchPath(m).catch(()=>stop("protocol"));
    if (m.op==="retry" && !active) requested=false;
  }

  async function listen(conn,net) {
    const entry={io:conn,socket:net};
    control=entry;
    lastSeen=now();
    ping=lastSeen+10000;
    net.setTimeout(0);
    try {
      while (!stopped && control===entry) {
        const message=await receive(conn,"event",30000);
        if (control!==entry) break;
        lastSeen=now();
        event(message);
      }
    } catch(e) {
      if (!stopped && fatal(e)) stop(e.message);
    } finally {
      // Keep the authenticated socket until the native transport has really
      // closed. A command to stop is not a receipt for released resources.
      if (stopped && control===entry) await closed;
      if (control===entry) {
        control=undefined;
        if (!stopped) {
          requested=false;
          logins.lost(identity,now());
          report("signal-lost");
        }
      }
    }
  }
  async function relogin(token) {
    redialing=true;
    let ok=false;
    const limit=setTimeout(()=>logins.finish(identity,now(),token,false),Math.max(0,token.deadline-now()));
    try {
      await dial(target(options.server),self,service,async(conn,net)=>{
        send(conn,"hello",{...hello(current(),false),rejoin:key});
        const state=await receive(conn,"resumed",8000);
        if (stopped || !logins.finish(identity,now(),token,true)) return;
        clearTimeout(limit);
        ok=true;
        if (owner && state.generation && state.generation!==owner.generation) return stop("identity");
        const pending=listen(conn,net);
        redialing=false;
        report("relogged",{generation:owner?.generation});
        if (admitted) emit("admit");
        if (painted && !waiting) emit("paint",{generation:painted});
        if (owner) {
          if (owner.generation===presented) emit("ready");
          if (waiting || state.repair) { pause(true); emit("pause"); }
        }
        await pending;
      },token.signal,proxy); // An established replacement must flush its close receipt.
    } catch (e) {
      if (!stopped && fatal(e)) stop(e.message);
    } finally {
      clearTimeout(limit);
      if (!ok) {
        logins.finish(identity,now(),token,false);
        redialing=false;
      }
    }
  }
  function change(type,next) {
    if (stopped) return;
    if (type==="revoke" || type==="cancel") return stop(type==="revoke"?"revoked":"cancelled");
    const removed=bound && addresses?.includes(bound) && next && !next.includes(bound);
    if (next) addresses=next;
    if (type==="offline") {
      online=false;
      pause();
      policy?.network(now(),false);
      control?.socket.destroy();
    } else if (type==="online") {
      if (!online) logins.reachable(identity,now());
      online=true;
      policy?.network(now(),true);
    } else if (type==="changed") {
      // Keep working media when a VPN adds a route, freeze on loss of the bound NIC.
      if (removed) pause();
      if (!control) logins.reachable(identity,now());
      control?.socket.destroy();
      nextProbe=now()+1000;
    } else if (type==="lost") pause();
    else if (type==="upgrade") nextProbe=now();
  }
  function tick() {
    if (stopped) return;
    lease.tick();
    const t=now();
    if (!waiting && silentSince!==undefined && (!control || t-lastSeen>=10000)) {
      pause();
      control?.socket.destroy();
    }
    const s=policy?.tick(t);
    if (s?.status==="ended" || t>=until) return stop(s?.reason??"expired");
    if (!control && online && !redialing && t>=logins.due(identity)) {
      const token=logins.begin(identity,t);
      if (token) relogin(token).catch(()=>stop("authentication"));
    }
    if (!control || !online) return;
    if (t-lastSeen>=20000) return control.socket.destroy();
    if (t>=ping) { emit("ping"); ping=t+10000; }
    if (!owner || active || !synced) return;
    if (waiting && !requested && t>=s.due) requested=emit("available");
    if (!waiting && !proxy && !options.forceRelay && t>=nextProbe && policy.canUpgrade(t)) {
      nextProbe=t+30500;
      emit("upgrade");
    }
  }
  const timer=setInterval(tick,100);
  const close=()=>stop("cancelled");
  signal?.addEventListener("abort",close,{once:true});
  let unwatch;
  try {
    listen(io,socket).catch(()=>stop("authentication"));
    unwatch=options.watch?.(change);
    return await run(ep,detail);
  } finally {
    clearInterval(timer);
    signal?.removeEventListener("abort",close);
    unwatch?.();
    if (ep.state==="idle") emit("released",{key,generation:owner?.generation??1});
    drained();
    stop("closed");
    ep.manage=undefined;
    ep.traffic=undefined;
    await ep.files?.close();
    ep.files=undefined;
  }
}
