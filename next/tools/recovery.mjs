// Recovery schedules work for an admitted session. Only the authenticated
// transport and the native host can supply proof and fresh presentation events.
import {requireRoute as check} from "./network.mjs";

const pathKind = k => ["direct","udp","tcp","tls"].includes(k);
const id = n => (Number.isSafeInteger(n) && n>0) || (typeof n==="bigint" && n>0n);
const time = n => Number.isFinite(n) && n>=0;
const rate = n => Number.isSafeInteger(n) && n>=0;
const random = () => Math.floor(Math.random()*251);
function noise(jitter) {
  const ms=jitter();
  check(time(ms) && ms<=250,"invalid-jitter");
  return ms;
}
function flight(fields) {
  const cancel=new AbortController();
  const token=Object.freeze({...fields,signal:cancel.signal});
  return {token,cancel};
}

export class Recovery {
  #path; #mode; #view; #resumable; #expires; #release; #jitter;
  #device; #share; #local=Infinity; #rate=Infinity; #sampleUntil=0;
  #clock=0; #status="ready"; #reason; #online=true; #tries=0; #serial=0;
  #due=Infinity; #end=Infinity; #present=Infinity; #stable=Infinity; #probe=0; #flight;
  #held; #frame=false; #input=false;

  constructor({session,display,permission=1,generation=1,route=1,kind,mode="id",target,
               expires=Infinity,resumable=true,viewOnly=false,deviceBps=Infinity,shareBps=0,
               release=()=>{},jitter=random}) {
    check(id(session) && id(display) && id(permission) && Number.isSafeInteger(generation) &&
      generation>0 && generation<=0xffffffff && Number.isSafeInteger(route) && route>0 &&
      (mode==="id" || (mode==="ip" && kind==="direct" && target)) && pathKind(kind) &&
      (target===undefined || typeof target==="string" && target.length>0),"invalid-session");
    check((time(expires) || expires===Infinity) && typeof resumable==="boolean" &&
      typeof viewOnly==="boolean" && (deviceBps===Infinity || rate(deviceBps)) && rate(shareBps) &&
      typeof release==="function" && typeof jitter==="function",
      "invalid-policy");
    this.#path=Object.freeze({session,display,permission,generation,route,kind,target});
    this.#mode=mode;
    this.#view=viewOnly;
    this.#resumable=resumable;
    this.#expires=expires;
    this.#device=deviceBps;
    this.#share=shareBps;
    this.#held=kind!=="direct";
    this.#release=release;
    this.#jitter=jitter;
    this.tick(0);
  }

  get state() {
    const active=this.#status==="ready" || this.#status==="connecting";
    // Node share is an already granted gross rate, never a per-video entitlement.
    const budgetBps=active ? Math.min(this.#device,this.#rate,
      this.#path.kind==="direct" ? this.#local : Math.min(2200000,this.#share)) : 0;
    return Object.freeze({...this.#path,status:this.#status,reason:this.#reason,
      tries:this.#clock>=this.#stable ? 0:this.#tries,
      online:this.#online,budgetBps,deadline:this.#deadline(),
      due:this.#online && !this.#flight ? this.#due : Infinity});
  }
  #deadline() {
    return Math.min(this.#expires,this.#status==="ready" ? Infinity:this.#end,
      this.#status==="connecting" ? this.#present:Infinity);
  }
  #endStability(since) {
    // A timer tick can precede a delayed loss callback. Use the timestamp of
    // first evidence to decide whether ten uninterrupted seconds elapsed.
    if (since>=this.#stable) {
      this.#end=Infinity;
      this.#tries=0;
    }
    this.#stable=Infinity;
  }
  #releaseOld() {
    if (!this.#held) return;
    this.#held=false;
    this.#release(this.#path);
  }
  #abort() {
    const pending=this.#flight;
    this.#flight=undefined;
    pending?.cancel.abort();
  }
  stop(reason="cancelled") {
    if (this.#status==="ended") return false;
    this.#status="ended";
    this.#reason=reason;
    this.#due=Infinity;
    this.#abort();
    this.#releaseOld();
    return true;
  }
  tick(now) {
    if (this.#status==="ended") return this.state;
    if (!time(now) || now<this.#clock) this.stop("clock");
    else if (now>=this.#expires) this.stop("expired");
    else if (now>=this.#deadline()) this.stop("timeout");
    else {
      this.#clock=now;
      if (now>=this.#sampleUntil) this.#rate=Infinity;
      if (this.#flight && now>=this.#flight.token.deadline) this.#retry(this.#flight.token.deadline);
    }
    return this.state;
  }

  lost(now,{online=false,since=now}={}) {
    this.tick(now);
    if (this.#status==="ended" || this.#status==="recovering") return false;
    check(time(since) && since<=now && typeof online==="boolean","invalid-loss");
    this.#endStability(since);
    if (!this.#resumable || this.#tries>=4) return this.stop("network");
    this.#status="recovering";
    this.#end=Math.min(this.#end,since+45000);
    this.#due=now;
    this.#online=online;
    this.#abort();
    this.#releaseOld();
    this.tick(now);
    return true;
  }
  network(now,online) {
    this.tick(now);
    if (this.#status==="ended" || typeof online!=="boolean") return false;
    if (!online && this.#status!=="recovering") return this.lost(now);
    this.#online=online;
    if (!online && this.#flight) this.#retry(now);
    return true;
  }
  canUpgrade(now) {
    // Protect working media if the preceding outage has almost exhausted its
    // recovery allowance. A probe may need 8 s for ICE and 20 s to present.
    return time(now) && now>=this.#clock && now<this.#expires && this.#online &&
      this.#resumable && !this.#flight && this.#status==="ready" &&
      this.#path.kind!=="direct" && now>=this.#probe &&
      (now>=this.#stable || now+28000<this.#end);
  }
  begin(now,upgrade=false) {
    this.tick(now);
    if (!this.#online || this.#flight || !this.#resumable) return null;
    if (upgrade) {
      if (!this.canUpgrade(now)) return null;
    } else {
      if (this.#status!=="recovering" || now<this.#due) return null;
      ++this.#tries;
    }
    this.#flight=flight({...this.#path,id:++this.#serial,upgrade,
      deadline:Math.min(this.#deadline(),now+8000)});
    return this.#flight.token;
  }
  #retry(now) {
    if (this.#flight.token.upgrade) this.#probe=now+30000;
    else if (this.#tries>=4) return this.stop("network");
    else this.#due=now+1000*2**(this.#tries-1)+noise(this.#jitter);
    this.#abort();
  }
  fail(now,token,reason="network") {
    // A terminal decision wins over a retry timer in the same dispatch.
    if (reason!=="network" && this.#flight && this.#flight.token===token) return this.stop(reason);
    this.tick(now);
    if (!this.#flight || this.#flight.token!==token) return false;
    this.#retry(now);
    return true;
  }
  commit(now,token,proof) {
    this.tick(now);
    if (!this.#flight || this.#flight.token!==token) return false;
    const p=this.#path;
    const generation=p.generation+1,route=p.route+1;
    if (!proof || proof.session!==p.session || proof.permission!==p.permission ||
        proof.display!==p.display || proof.target!==p.target ||
        (proof.generation!==undefined && proof.generation!==generation) ||
        (proof.route!==undefined && proof.route!==route) ||
        generation>0xffffffff || !Number.isSafeInteger(route) || !pathKind(proof.kind) ||
        ((token.upgrade || this.#mode==="ip") && proof.kind!=="direct") ||
        !rate(proof.shareBps??0)) {
      this.stop("identity");
      return false;
    }
    this.#flight=undefined;
    this.#releaseOld();
    if (this.#status==="ended") return false;
    // Both a planned upgrade and a repair replace SCTP in the 07A adapter.
    this.#path=Object.freeze({...p,generation,route,kind:proof.kind});
    this.#share=proof.shareBps??0;
    this.#local=Infinity;
    this.#held=proof.kind!=="direct";
    this.#rate=Infinity;
    this.#sampleUntil=0;
    this.#input=this.#frame=false;
    this.#status="connecting";
    this.#due=Infinity;
    this.#endStability(now);
    // A voluntary upgrade does not start a new outage or extend an old one.
    this.#present=now+20000;
    return true;
  }
  #matches(m) {
    const p=this.#path;
    return !!m && m.generation===p.generation && m.route===p.route && m.display===p.display &&
      (m.session===undefined || m.session===p.session) &&
      (m.target===undefined || m.target===p.target) &&
      (m.kind===undefined || m.kind===p.kind) &&
      (m.permission===undefined || m.permission===p.permission);
  }
  ready(now,m) {
    this.tick(now);
    if (this.#status!=="connecting" || !this.#matches(m)) return false;
    this.#frame ||= m.frame===true;
    this.#input ||= m.input===true;
    if (!this.#frame || !(this.#input || this.#view)) return false;
    this.#status="ready";
    this.#stable=now+10000;
    return true;
  }
  quota(generation,bps) {
    if (generation!==this.#path.generation || !rate(bps) ||
        !["connecting","ready"].includes(this.#status)) return false;
    if (this.#path.kind==="direct") this.#local=bps;
    else if (bps<=2200000) this.#share=bps;
    else return false;
    return true;
  }
  // Ignore delayed estimates from an old path. No estimate can raise a lease.
  report(now,m) {
    this.tick(now);
    if (!["ready","connecting"].includes(this.#status) || !this.#matches(m) ||
        m.session!==this.#path.session || !rate(m.bps) || !time(m.until) || m.until<=now) return false;
    this.#rate=m.bps;
    this.#sampleUntil=m.until;
    return true;
  }
}

// One outstanding signaling login per deployment and local identity. Session
// reconciliation stays per peer and never issues a new Join.
export class SignalLogins {
  #pending=new Map();
  #jitter;
  constructor({jitter=random}={}) { this.#jitter=jitter; }
  lost(key,now) {
    check(time(now) && typeof key==="string" && key.length,"invalid-login");
    if (this.#pending.has(key)) return false;
    this.#pending.set(key,{due:now+1000+noise(this.#jitter),tries:0});
    return true;
  }
  due(key) {
    const p=this.#pending.get(key);
    return p?.flight?.token.deadline ?? p?.due ?? Infinity;
  }
  reachable(key,now) {
    const p=this.#pending.get(key);
    if (!p || !time(now) || p.flight) return false;
    p.due=Math.min(p.due,now);
    return true;
  }
  begin(key,now) {
    const p=this.#pending.get(key);
    if (!p || !time(now)) return null;
    if (p.flight && now>=p.flight.token.deadline) this.finish(key,now,p.flight.token,false);
    if (p.flight || now<p.due) return null;
    p.flight=flight({id:++p.tries,started:now,deadline:now+8000});
    return p.flight.token;
  }
  finish(key,now,token,ok) {
    const p=this.#pending.get(key);
    if (!p?.flight || p.flight.token!==token) return false;
    if (!time(now) || now<token.started) { this.stop(key); return false; }
    if (now<token.deadline && ok===true) return this.#pending.delete(key);
    const ms=noise(this.#jitter);
    p.due=Math.min(now,token.deadline)+(p.tries<4 ? 1000*2**p.tries+ms : 30000-ms);
    const cancel=p.flight.cancel;
    p.flight=undefined;
    cancel.abort();
    return false;
  }
  stop(key) {
    const p=this.#pending.get(key);
    this.#pending.delete(key);
    p?.flight?.cancel.abort();
  }
}

// The caller supplies the deployment, device pair and current network in key.
// No addresses, ICE secrets or throughput estimates are cached.
export class RouteCache {
  #hints=new Map();
  remember(key,kind,family,now,ttl=30000) {
    const prior=this.#hints.get(key);
    if (typeof key!=="string" || !key || !pathKind(kind) || !time(now) || !time(ttl) ||
        !ttl || (prior && now<prior.at) || (kind==="direct" && family!==4 && family!==6))
      return false;
    this.forget(key);
    if (this.#hints.size>=64) this.forget(this.#hints.keys().next().value);
    this.#hints.set(key,{kind,family,at:now,until:now+ttl});
    return true;
  }
  prefer(key,routes,now) {
    const hint=this.#hints.get(key);
    if (!hint || !time(now) || now<hint.at || now>=hint.until) {
      this.forget(key);
      return routes;
    }
    // Keep direct > UDP TURN > stream relay. Cache only breaks ties.
    const rank=r=>(r.kind==="direct" ? 0 : r.kind==="udp" ? 2:4)+
      Number(r.kind!==hint.kind || r.family!==hint.family);
    return [...routes].sort((a,b)=>rank(a)-rank(b));
  }
  forget(key) { this.#hints.delete(key); }
}
