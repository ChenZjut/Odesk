// 06B: serialized, one task per checked target. All times are monotonic milliseconds.
// The center validates a bound principal before constructing this object. The public
// browser never supplies a node address, a task number, a binding version or a grant.
const terminal = new Set(["cancelled","stopped","expired","unbound","unknown","changed",
                          "nodeTimeout","hostTimeout","serviceTimeout","loginRequired","consumed"]);

export class WakeTask {
  constructor(binding, now) {
    const {service,host,node,source,version,task} = binding;
    if (!service || !host || ![node,source,version,task].every(n => typeof n === "bigint" && n > 0n) ||
        !Number.isSafeInteger(now) || now < 0) throw Error("missing wake binding");
    this.binding = Object.freeze({...binding});
    this.clock = now;
    this.expires = now+60000;
    this.queryAt = now+10000;
    this.queried = false;
    this.state = "waitingNode";
    this.autoConnect = true;
    this.pendingCancel = false;
    this.committed = false;
    this.sent = false;
  }
  get closed() { return terminal.has(this.state); }
  get granted() { return this.executeUntil !== undefined; }

  same(target) {
    return ["service","host","node","source","version","task"].every(k => target[k] === this.binding[k]);
  }
  end(state) {
    this.autoConnect = false;
    this.pendingCancel = false;
    this.state = state;
  }
  advance(now) {
    if (this.closed || !Number.isSafeInteger(now) || now < this.clock) return false;
    this.clock = now;
    if (!this.granted && now >= this.expires)
      this.end(this.state === "waitingNode" ? "nodeTimeout" : "expired");
    else if (this.granted && !this.sent && now >= this.executeUntil)
      this.end(this.committed ? "unknown" : "expired");
    else if (this.granted && now >= this.waitUntil)
      this.end(this.state === "waitingService" ? "serviceTimeout" : "hostTimeout");
    return !this.closed;
  }
  // A missing acknowledgement permits a status query, never a second dispatch.
  queryDue(now) {
    if (!this.advance(now) || this.queried || now < this.queryAt || this.sent) return false;
    this.queried = true;
    return true;
  }
  command(wire,packet,now,reachable=true) {
    const m = wire.decode(packet);
    const b = this.binding;
    if (m.source !== b.source || m.target !== b.node || m.t !== b.task ||
        m.binding !== b.version || m.q !== 1n || m.minor !== 1) return false;
    if (m.kind === wire.Kind.wakeCancel) return this.cancel(now,reachable);
    return m.kind === wire.Kind.wake && this.advance(now) && this.autoConnect;
  }
  claim(target,instance,now) {
    if (!this.advance(now) || !instance || !this.same(target) || this.state !== "waitingNode") return false;
    this.instance = instance;
    this.state = "claimed";
    return true;
  }
  // The only linearization point between cancellation and execution.
  grant(target,instance,now) {
    if (!this.advance(now) || this.state !== "claimed" || this.instance !== instance ||
        !this.same(target)) return false;
    this.executeUntil = Math.min(now+5000,this.expires);
    this.waitUntil = now+120000;
    this.state = "executing";
    return true;
  }
  commit(target,instance,now,record) {
    if (!this.advance(now) || this.state !== "executing" || this.instance !== instance ||
        !this.same(target) || this.committed) return false;
    // Burn the execution right before passing control to a local durable journal.
    this.committed = true;
    try {
      if (record(this.binding,instance) === true) return true;
    } catch { /* uncertain storage must not lead to a retry */ }
    this.end("unknown");
    return false;
  }
  send(target,instance,now,sendOnce) {
    if (!this.advance(now) || !this.committed || this.sent || this.state !== "executing" ||
        !this.same(target) || instance !== this.instance) return false;
    this.sent = true;
    try {
      if (sendOnce(this.binding,instance) === true) {
        this.state = "waitingHost";
        return true;
      }
    } catch { /* no ack */ }
    this.end("unknown");
    return false;
  }
  observe(target,now,{hostUp=false,serviceReady=false,loginRequired=false}) {
    if (!this.advance(now) || !this.sent || !this.autoConnect) return false;
    if (!this.same(target)) { this.end("changed"); return false; }
    if (loginRequired) { this.end("loginRequired"); return false; }
    if (serviceReady) this.state = "ready";
    else if (hostUp && this.state === "waitingHost") this.state = "waitingService";
    return true;
  }
  cancel(now,reachable=true) {
    this.autoConnect = false; // local intent is final even if the center cannot reply
    if (!this.advance(now)) return this.state;
    if (!reachable) { this.pendingCancel = true; return "cancelPending"; }
    // A confirmed stop after the grant withdraws only the caller's interest.
    // The node may already hold the right to perform the one physical send.
    this.pendingCancel = false;
    if (this.granted) return "stopped";
    this.end("cancelled");
    return "cancelled";
  }
  invalidate(now,restarted=false) {
    if (this.advance(now)) this.end(this.granted ? "unknown" : restarted ? "expired" : "unbound");
  }
  take(target,now) {
    if (!this.advance(now) || this.state !== "ready" || !this.autoConnect || !this.same(target)) return false;
    this.end("consumed");
    return true; // route only, never permission to view or control
  }
}

// Local development adapter. The protected node and host clocks are injected.
// Simulation advances independently of status reads. No sockets or magic packets.
export class SimulatedNode {
  constructor(mode="normal") {
    this.mode = mode;
    this.sent = 0;
    this.committed = undefined;
    this.online = false;
  }
  refresh(now) {
    if (this.sentAt === undefined || this.online) return;
    if (this.mode === "unknown") return "unknown";
    if (now < this.sentAt+1200 || this.mode === "hostOffline") return "hostTimeout";
    if (now < this.sentAt+2600 || this.mode === "serviceOffline") return "serviceTimeout";
    if (this.mode === "loginRequired") return "loginRequired";
    this.online = true;
  }
  step(task,now) {
    if (!task.advance(now) || this.online) return;
    const b = task.binding;
    const started = task.expires-60000;
    if (this.mode === "nodeOffline" || now < started+1000) return;
    if (task.state === "waitingNode") task.claim(b,1,now);
    if (task.state === "claimed" && now >= started+1500) {
      if (!task.grant(b,1,now)) return;
      if (!task.commit(b,1,now,({task:id}) => {
        if (this.committed === id) return false;
        this.committed = id;
        return true;
      })) return;
      task.send(b,1,now,() => { ++this.sent; return this.mode !== "unknown"; });
      this.sentAt = now;
    }
    if (!task.sent || now < this.sentAt+1200 || this.mode === "hostOffline") return;
    const ready = now >= this.sentAt+2600 && this.mode !== "serviceOffline";
    const loginRequired = ready && this.mode === "loginRequired";
    task.observe(b,now,{hostUp:true,serviceReady:ready,loginRequired});
    if (ready && !loginRequired) this.online = true;
  }
}
