// The rendezvous service retains one slot per admitted pair. A new control
// socket may replace only its own role. A new ICE socket is never a Join.
import {send,receive,hex,nonce} from "./routes.mjs";
import {NetworkError,requireRoute as check} from "./network.mjs";

function equal(a,b) {
  return a && b && ["session","generation","display","permission","access"].every(k=>a[k]===b[k]);
}
function valid(o) {
  return o && [o.session,o.generation,o.permission,o.display].every(n=>Number.isSafeInteger(n)&&n>0) &&
    [1,2].includes(o.access);
}
export class LiveSession {
  #peers = new Map();
  #ready = new Map();
  #available = new Set();
  #clock;
  #deadline;
  #finish;
  #move;
  #ended=false;
  #negotiate;
  #owner;
  #kind;
  #nextProbe=0;
  #repair=false;
  #meter;
  #sample;
  #presented=0;
  constructor(initial,kind,negotiate,meter) {
    this.initial=initial;
    this.key=hex(initial);
    this.#kind=kind;
    this.#negotiate=negotiate;
    this.#meter=meter;
  }
  #record(op) {
    // The initial, service-bound channel is unique to this admitted pair.
    // Native S is process-local, and both ICE and G can change on recovery.
    const generation=this.#owner?.generation??1;
    if (op==="ready") {
      if (this.#repair || generation<=this.#presented) return;
      this.#presented=generation;
    }
    try {
      if (this.#meter && (op==="admit" || op==="ready")) {
        const meter=this.#meter;
        this.#meter=undefined;
        this.#sample=meter.session({binding:this.initial,kind:"pc"});
      }
      if (op==="ready") this.#sample?.ready(generation,this.#kind);
      if (op==="pause") this.#sample?.pause();
      if (op==="close") this.#sample?.close();
    } catch {
      // A failed counter must never close a healthy desktop connection.
      if (op!=="close") {
        try { this.#sample?.close(); } catch { /* best effort */ }
      }
      this.#sample=undefined;
    }
  }
  async run(peers) {
    const done=new Promise(resolve=>{ this.#finish=resolve; });
    this.#clock=setTimeout(()=>this.stop("expired"),185000);
    for (const peer of peers) this.attach(peer,true).catch(()=>this.stop("identity"));
    await done;
  }
  #notify(op,extra={}) {
    for (const peer of this.#peers.values()) {
      try { send(peer.io,"event",{op,...extra}); }
      catch { peer.socket.destroy(); }
    }
  }
  stop(reason) {
    if (this.#ended) return;
    this.#ended=true;
    clearTimeout(this.#clock);
    clearTimeout(this.#deadline);
    this.#notify("end",{reason});
    this.#cancelMove();
    for(const peer of this.#peers.values()) peer.socket.end();
    this.#record("close");
    this.#finish();
  }
  drop(role) { this.#peers.get(role)?.socket.destroy(); }
  async attach(p,first=false) {
    check(!this.#ended && (first || p.key===this.key),"identity");
    const old=this.#peers.get(p.role);
    this.#peers.set(p.role,p);
    old?.socket.destroy();
    p.socket.setTimeout(0);
    if (!first) send(p.io,"resumed",{generation:this.#owner?.generation,repair:this.#repair});
    try {
      while (!this.#ended && this.#peers.get(p.role)===p) {
        const message=await receive(p.io,"control",200000);
        if (this.#ended || this.#peers.get(p.role)!==p) break;
        this.#control(p,message);
      }
    } catch (e) {
      if (e instanceof NetworkError && this.#peers.get(p.role)===p) this.stop("identity");
    } finally {
      if (this.#peers.get(p.role)===p) {
        this.#peers.delete(p.role);
        this.#available.delete(p.role);
      }
    }
  }
  #control(p,{op,owner,generation}) {
    if (op==="done" || op==="revoke") return this.stop(op==="done" ? "closed":"revoked");
    if (op==="ping") return send(p.io,"event",{op:"pong"});
    if (op==="admit" || op==="paint") {
      if (p.role!=="host") return; // A viewer report alone cannot admit a session.
      if (op==="admit") this.#record("admit");
      // The host has verified the viewer's presentation receipt. Control
      // availability may follow later, or be disabled for this session.
      else if (generation===(this.#owner?.generation??1)) this.#record("ready");
      return;
    }
    if (op==="ready") {
      check(valid(owner),"identity");
      // A delayed re-login on the previous generation cannot confirm a new
      // path. Ignore it only for the same session, display and permission.
      if (this.#owner && owner.generation<this.#owner.generation &&
          equal({...this.#owner,generation:owner.generation},owner)) return;
      check(this.#owner ? equal(this.#owner,owner) : owner.generation===1,"identity");
      this.#ready.set(p.role,owner);
      if (this.#ready.size===2) {
        check(equal(this.#ready.get("host"),this.#ready.get("client")),"identity");
        this.#owner=owner;
        this.#notify("synced",{generation:owner.generation});
        // Older peers report only readiness. A matching pair also proves paint.
        this.#record("ready");
      }
      return;
    }
    check(equal(this.#owner,owner),"identity");
    if (op==="pause") {
      this.#available.delete(p.role);
      if (!this.#repair) {
        this.#repair=true;
        this.#record("pause");
        this.#deadline=setTimeout(()=>this.stop("expired"),45000);
        this.#available.clear();
        this.#notify("pause");
      }
    } else if (op==="available") {
      if (!this.#repair) return;
      this.#available.add(p.role);
      if (this.#available.size===2) this.#start(false);
    } else if (op==="upgrade" && !this.#repair && this.#kind!=="direct" &&
               this.#ready.size===2 && performance.now()>=this.#nextProbe) {
      this.#start(true);
    }
  }
  #cancelMove() {
    const m=this.#move;
    if (!m) return;
    this.#move=undefined;
    m.cancelled=!m.done;
    clearTimeout(m.timer);
    for(const p of m.pair.values()) {
      if (!m.done) p.socket.destroy();
      p.finish();
    }
  }
  #start(upgrade) {
    if (this.#move || this.#ended || this.#peers.size!==2) return;
    const move={id:nonce(),upgrade,pair:new Map(),initial:this.initial,owner:this.#owner};
    this.#move=move;
    this.#available.clear();
    if (upgrade) this.#nextProbe=performance.now()+30000;
    move.timer=setTimeout(()=>this.#failed(move),8000);
    this.#notify("move",{id:move.id,upgrade,owner:this.#owner});
  }
  #failed(move) {
    if (this.#move!==move) return;
    if (move.signed) return this.stop("authentication");
    this.#cancelMove();
    this.#notify("retry",{id:move.id});
  }
  async stage(p,id) {
    const m=this.#move;
    check(!this.#ended && p.key===this.key && m && m.id===id && this.#peers.has(p.role) &&
      !m.pair.has(p.role),"cancelled");
    const done=new Promise(resolve=>{p.finish=resolve;});
    m.pair.set(p.role,p);
    if (m.pair.size===2) {
      const pair=[m.pair.get("host"),m.pair.get("client")];
      try {
        const kind=await this.#negotiate(pair,m);
        if (this.#move===m) {
          // Probing does not interrupt working media. Stop its clock only
          // after both parties have committed to replacing the transport.
          if (!this.#repair) this.#record("pause");
          this.#kind=kind;
          this.#owner={...m.owner,generation:m.owner.generation+1};
          this.#ready.clear();
          this.#repair=false;
          clearTimeout(this.#deadline);
          m.done=true;
          this.#cancelMove();
        }
      } catch (e) {
        if (this.#move===m && e instanceof NetworkError &&
            !["no-route","relay-busy"].includes(e.message)) this.stop(e.message);
        else this.#failed(m);
      }
    }
    return done;
  }
}
