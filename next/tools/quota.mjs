// The signaling node is the sole issuer. One row holds the largest amount the
// pair may still be using, not the sum of two copies of the same lease.
import {randomBytes} from "node:crypto";
import {createRequire} from "node:module";
import {requireRoute as check} from "./network.mjs";
import {tiers,weightOf} from "./traffic.mjs";

export const LEASE_MS=15000, RENEW_MS=5000, MIN_PAIR_BPS=256000;
const MAX_BPS=2200000, APP=0x4f443841;
const total=rows=>rows.reduce((n,row)=>n+row.held,0);
const equalShare=(capacity,n)=>Math.floor(capacity/n);
// Same-machine monotonic time shared by the signaling workers. A wall clock
// correction must not let a second session spend a still-live grant.
const monotonic=()=>Number(process.hrtime.bigint()/1000000n);

// The journal has at most four anonymous reservations. Hold the database
// writer lock only for a read/modify/write, never for a peer or a timer.
function journal(path) {
  const {DatabaseSync}=createRequire(import.meta.url)("node:sqlite");
  const db=new DatabaseSync(path);
  try {
    db.exec("PRAGMA busy_timeout=50; PRAGMA cache_size=-128; BEGIN IMMEDIATE");
    const app=db.prepare("PRAGMA application_id").get().application_id;
    if (!app && !db.prepare("PRAGMA user_version").get().user_version &&
        !db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get()) {
      db.exec(`CREATE TABLE pool (id INTEGER PRIMARY KEY CHECK(id=1), contents TEXT NOT NULL);
        INSERT INTO pool VALUES(1,'[]'); PRAGMA application_id=${APP}; PRAGMA user_version=1`);
    } else check(app===APP && db.prepare("PRAGMA user_version").get().user_version===1,"invalid-capacity");
    db.exec("COMMIT; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA wal_autocheckpoint=32");
    const get=db.prepare("SELECT contents FROM pool WHERE id=1");
    const put=db.prepare("UPDATE pool SET contents=? WHERE id=1");
    return {close:()=>db.close(),run(write,fn) {
      if (write) db.exec("BEGIN IMMEDIATE");
      try {
        const {contents}=get.get();
        const rows=JSON.parse(contents);
        const value=fn(rows);
        if (write) {
          const next=JSON.stringify(rows);
          if (contents!==next) put.run(next);
          db.exec("COMMIT");
        }
        return value;
      } catch (e) { if (write) db.exec("ROLLBACK"); throw e; }
    }};
  } catch (e) { db.close(); throw e; }
}

export class RelayPool {
  #db; #rows=[]; #capacity; #max; #clock; #closed=false;
  #wake=new Map(); #scheduled=false;
  #local=new Set();
  constructor({maxRelays=1,relayBps=MAX_BPS,relayState,clock=monotonic}={}) {
    check(Number.isInteger(maxRelays) && maxRelays>=0 && maxRelays<=4 &&
      Number.isInteger(relayBps) && relayBps>0 && relayBps<=MAX_BPS,"invalid-capacity");
    this.#capacity=relayBps;
    this.#max=maxRelays;
    this.#clock=clock;
    if (relayState!==undefined) this.#db=journal(relayState);
    try { this.#access(true,()=>{}); } catch(e) { this.close(); throw e; }
  }
  #access(write,fn) {
    check(!this.#closed,"closed");
    const apply=rows=>{
      const t=Math.floor(this.#clock());
      check(Number.isSafeInteger(t) && t>=0 && Array.isArray(rows) && rows.length<=4,"invalid-capacity");
      for (let i=rows.length-1;i>=0;--i) {
        const r=rows[i];
        check(Number.isSafeInteger(r.until) && Number.isSafeInteger(r.held) && r.held>=0,"invalid-capacity");
        if (r.until<=t && !(r.prepared>t)) { rows.splice(i,1); continue; }
        check(r.max===this.#max && r.capacity===this.#capacity,"invalid-capacity");
        if (r.legacy) continue;
        if (r.until<=t) { r.held=r.rate=0; r.prior=[]; r.active=false; }
        if (r.prepared>t+LEASE_MS) r.prepared=t+LEASE_MS;
        if (r.until>t+LEASE_MS) { // e.g. a reboot with a new monotonic epoch
          r.until=t+LEASE_MS;
          r.prior=[];
          r.rate=r.held;
        }
        r.prior=r.prior.filter(p=>p.until>t);
        r.held=Math.max(r.rate,...r.prior.map(p=>p.rate));
      }
      check(total(rows)<=this.#capacity,"invalid-capacity");
      return fn(rows,t);
    };
    if (this.#db) return this.#db.run(write,apply);
    return apply(this.#rows);
  }
  stats() {
    return this.#access(false,rows=>({capacityBps:this.#capacity,reservedBps:total(rows),leases:rows.length}));
  }
  localCount() {
    return this.#access(false,rows=>rows.filter(row=>this.#local.has(row.id)).length);
  }
  // In-process changes are pushed immediately. Another signaling process
  // sharing the node sees them no later than its next renewal transaction.
  #changed() {
    if (this.#scheduled) return;
    this.#scheduled=true;
    queueMicrotask(()=>{
      this.#scheduled=false;
      if (this.#closed) return;
      try {
        const due=this.#access(false,rows=>rows.filter(r=>r.active &&
          this.#available(rows,r)!==r.rate).map(r=>r.id));
        for (const id of due) this.#wake.get(id)?.();
      } catch { /* Expire rather than grant on storage failure. */ }
    });
  }
  #available(rows,row) {
    const active=rows.filter(r=>r.active);
    const spare=this.#capacity-MIN_PAIR_BPS*active.length;
    const weight=active.reduce((n,r)=>n+weightOf(r.tier),0);
    const target=MIN_PAIR_BPS+Math.floor(spare*weightOf(row.tier)/weight);
    const room=this.#capacity-total(rows)+row.held;
    return room<MIN_PAIR_BPS ? 0:Math.min(room,target);
  }
  reserve(legacy=false) {
    const id=randomBytes(16).toString("hex");
    let version=0,generation=0,closed=false;
    const find=(rows,t)=>{
      let row=rows.find(r=>r.id===id);
      if (!row) {
        check(rows.length<this.#max && !rows.some(r=>r.legacy) && (!legacy || !rows.length) &&
          equalShare(this.#capacity,rows.length+1)>=MIN_PAIR_BPS,"relay-busy");
        row={id,capacity:this.#capacity,max:this.#max,active:false,legacy,prior:[],
          until:t+(legacy?3600000:LEASE_MS),held:legacy?this.#capacity:0,rate:0};
        rows.push(row);
      }
      return row;
    };
    this.#access(true,find);
    this.#local.add(id);
    const current=g=>!closed && g===generation && g>0;
    return Object.freeze({
      // Reacquire an expired slot BEFORE issuing replacement TURN tickets.
      // Holding a negotiation slot cannot extend the old media grant.
      prepare:()=>{
        check(!closed,"closed");
        if (!legacy) this.#access(true,(rows,t)=>{ find(rows,t).prepared=t+LEASE_MS; });
      },
      // Only invoked after both native workers have replaced the old channel.
      bind:(g,wake)=>{
        check(!closed && !legacy && Number.isSafeInteger(g) && g>generation,"identity");
        this.#access(true,(rows,t)=>{
          const row=find(rows,t);
          row.held=row.rate=0;
          row.prepared=0;
          row.prior=[];
          row.active=true;
          row.tier="active";
          row.until=t+LEASE_MS;
        });
        generation=g;
        this.#wake.set(id,wake);
        this.#changed();
      },
      prioritize:(g,tier)=>{
        if (!current(g) || legacy || !tiers.includes(tier)) return false;
        const changed=this.#access(true,rows=>{
          const row=rows.find(r=>r.id===id);
          if (!row?.active || row.tier===tier) return false;
          row.tier=tier;
          return true;
        });
        if (changed) this.#changed();
        return changed;
      },
      issue:g=>{
        if (!current(g)) return;
        const grant=this.#access(true,(rows,t)=>{
          const row=find(rows,t);
          row.active=true;
          const rate=this.#available(rows,row);
          // Downward changes do not free a single bit until both endpoints
          // have installed the new rate or the previous grant has expired.
          // Lower renewals never extend the expiry of an unacknowledged
          // high rate. Keep only non-dominated, still-live ceilings.
          row.prior=row.prior.filter(p=>p.rate>rate);
          if (row.rate>rate) row.prior.push({rate:row.rate,until:row.until});
          check(row.prior.length<=16,"relay-busy");
          row.rate=rate;
          row.held=Math.max(rate,row.held);
          row.until=t+LEASE_MS;
          return {generation:g,route:g,version:++version,budgetBps:rate};
        });
        this.#changed();
        return grant;
      },
      confirm:(g,v)=>{
        if (!current(g) || !version || v!==version) return false;
        const changed=this.#access(true,rows=>{
          const r=rows.find(r=>r.id===id);
          if (!r || r.held===r.rate) return false;
          r.held=r.rate;
          r.prior=[];
          return true;
        });
        if (changed) this.#changed();
        return changed;
      },
      release:(confirmed=true)=>{
        if (closed) return;
        closed=true;
        this.#wake.delete(id);
        this.#local.delete(id);
        if (this.#closed) return;
        this.#access(true,rows=>{
          const i=rows.findIndex(r=>r.id===id);
          if (i<0) return;
          if (confirmed || !rows[i].held) rows.splice(i,1);
          else rows[i].active=false; // A disconnected sender may still be using its last grant.
        });
        this.#changed();
      }
    });
  }
  close() {
    if (this.#closed) return;
    this.#closed=true;
    this.#wake.clear();
    this.#db?.close();
  }
}
