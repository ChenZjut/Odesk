// Trusted enrollment in the single-device development service. No browser operation
// can attach a node, enable a password-free visit or override a local approval.
import {randomBytes,randomInt,timingSafeEqual} from "node:crypto";
import {WakeTask} from "./wake.mjs";

const secret = () => randomBytes(32).toString("hex");
const number = () => randomBytes(8).readBigUInt64BE() || 1n;
const code = digits => String(randomInt(10**digits)).padStart(digits,"0");
const deny = (status,reason) => ({status,reason});
const equal = (a,b) => typeof a === "string" && /^\d+$/.test(a) && a.length === b.length &&
  timingSafeEqual(Buffer.from(a),Buffer.from(b));

export class Arrival {
  constructor({service,host,wire,node,temporary,clock=() => Math.floor(performance.now())}) {
    this.clock = clock;
    this.id = String(randomInt(100000000,1000000000));
    this.password = code(6);
    this.temporary = temporary;
    this.pairCode = temporary === "pair" ? code(8) : undefined;
    this.until = clock()+300000;
    this.wire = wire;
    this.node = node;
    this.binding = Object.freeze({service,host,node:number(),version:number()});
    this.failures = this.reset = 0;
  }
  offer(data,peer,busy) {
    const now = this.clock();
    if (now >= this.reset) { this.reset = now+60000; this.failures = 0; }
    const entry = data.entry ?? "password";
    if (entry === "resume") return deny(410,"resumeExpired");
    if (data.wakeToken !== undefined) {
      const r = this.pending;
      if (!r || r.token !== data.wakeToken || r.peer !== peer || r.client !== data.client ||
          r.viewOnly !== data.viewOnly || entry !== "password" || data.id !== this.id)
        return deny(403,"wakeExpired");
      if (busy || !this.node.online || !r.task?.take({...r.binding,...this.binding},now))
        return deny(409,"wakeExpired");
      this.clear();
      return {visit:4};
    }
    if (this.failures >= 6) return deny(429,"limit");
    if (entry === "assist" || entry === "pair") {
      if (entry !== this.temporary || this.used || now >= this.until)
        return deny(410,entry === "pair" ? "pairExpired" : "assistExpired");
      if (entry === "pair" ? !equal(data.password,this.pairCode) :
          !equal(data.id,this.id) || data.password !== "") {
        ++this.failures;
        return deny(403,entry === "pair" ? "badPair" : "assistExpired");
      }
      if (busy || this.pending) return deny(409,"busy");
      this.node?.refresh(now);
      if (this.node && !this.node.online) return deny(409,"offline");
      this.used = true; // A pending, cancelled or rejected join cannot replay this code.
      this.pairCode = undefined;
      return {visit:entry === "pair" ? 2 : 1,until:this.until};
    }
    if (entry !== "password" || !equal(data.id,this.id) || !equal(data.password,this.password)) {
      ++this.failures;
      return deny(403,"password");
    }
    if (busy || this.pending) return deny(409,"busy");
    const blocked = this.node?.refresh(now);
    if (blocked) return deny(409,blocked);
    if (!this.node || this.node.online) return {visit:4};
    // This local simulator explicitly binds its password holder to one wake target.
    // Pairing and assistance never receive that capability.
    let source = number();
    while (source === this.binding.node) source = number();
    const binding = {...this.binding,source,task:number()};
    const row = this.pending = {token:secret(),peer,binding,client:data.client,viewOnly:data.viewOnly,
      expires:now+60000};
    row.timer = setTimeout(() => this.clear(),60000);
    row.timer.unref();
    return {asleep:true,token:row.token};
  }
  clear() {
    if (this.pending) clearTimeout(this.pending.timer);
    this.pending = undefined;
  }
  command(row,kind,now) {
    const {source,node,task,version} = row.binding;
    const m = {kind,minor:1,source,target:node,t:task,q:1n,binding:version};
    return row.task.command(this.wire,this.wire.encode(m),now);
  }
  wake(action,token,peer) {
    const r = this.pending;
    if (!r || r.token !== token || r.peer !== peer) return deny(410,"wakeExpired");
    const now = this.clock();
    if (action === "cancel") {
      const state = r.task ? this.command(r,this.wire.Kind.wakeCancel,now) : "cancelled";
      this.clear();
      return {state};
    }
    if (!r.task && action === "wake") {
      if (now >= r.expires) { this.clear(); return deny(410,"wakeExpired"); }
      if (this.node.online) return deny(409,"changed");
      r.task = new WakeTask(r.binding,now);
      this.command(r,this.wire.Kind.wake,now);
      clearTimeout(r.timer);
      r.timer = setInterval(() => {
        const t = this.clock();
        if (r.task.queryDue(t)) this.node.query?.(r.binding);
        this.node.step(r.task,t);
        if (r.task.closed) {
          clearInterval(r.timer);
          r.timer = setTimeout(() => this.clear(),5000);
          r.timer.unref();
        }
      },100);
      r.timer.unref();
    }
    if (!r.task) return deny(409,"wakeExpired");
    r.task.advance(now);
    return {state:r.task.state,granted:r.task.granted};
  }
}
