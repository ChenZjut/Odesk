// 08A. One grant covers a pair, both directions and all screens. Rates are
// decimal bit/s. The caller supplies monotonic milliseconds on the local clock.
const rate=n=>Number.isSafeInteger(n) && n>=0 && n<=10000000000;
const positive=n=>Number.isSafeInteger(n) && n>0;
// A tier can only yield resources. It never raises a signed or local cap.
export const tiers=Object.freeze(["active","background","wall"]);
export const weightOf=tier=>tier==="wall"?1:tier==="background"?2:8;
const ceiling=tier=>tier==="wall"?128000:tier==="background"?480000:Infinity;
const validOffset=(offset,f)=>Number.isSafeInteger(offset) && offset>=f.confirmed && offset<=f.sent;
function check(ok) { if (!ok) throw new RangeError("invalid traffic budget"); }

// Weighted max-min allocation with demand caps. Recycle the remainder of a
// capped stream instead of stranding it or raising the slow stream's target.
function divide(pool,rows) {
  let open=rows;
  while (pool && open.length) {
    const weight=open.reduce((n,r)=>n+r.weight,0);
    const capped=open.filter(r=>r.maxBps*weight<=pool*r.weight);
    if (!capped.length) {
      const remaining=pool;
      for (const r of open) { r.bps=Math.floor(remaining*r.weight/weight); pool-=r.bps; }
      for (const r of open) { if (!pool) break; ++r.bps; --pool; }
      return;
    }
    for (const r of capped) { r.bps=r.maxBps; pool-=r.bps; }
    open=open.filter(r=>!capped.includes(r));
  }
}
const total=rows=>rows.reduce((n,r)=>n+r.bps,0);
const floorBps=screen=>Math.min(64000,screen.maxBps);

function foreground(room,screens,minimum) {
  divide(room,screens);
  if (room<minimum) return; // already withdrew files and previews
  // A low weight must not push a live screen below its working floor while
  // the total can sustain every floor. Maxima still apply to the other screens.
  let open=screens;
  while (open.length) {
    const low=open.filter(s=>s.bps<floorBps(s));
    if (!low.length) return;
    for (const s of low) { s.bps=floorBps(s); room-=s.bps; }
    open=open.filter(s=>!low.includes(s));
    divide(room,open);
  }
}

export function splitTraffic(shareBps,{audio=[0,0],files=[false,false],screens=[{id:1}]}={}) {
  check(rate(shareBps) && Array.isArray(screens) && screens.length<=16 &&
    Array.isArray(audio) && audio.length===2 && Array.isArray(files) && files.length===2);
  const outputs=[0,1].map(i=>{
    check(rate(audio[i]) && typeof files[i]==="boolean");
    return {bps:0,maxBps:audio[i],weight:1};
  });
  const streams=Array.from(screens,({id,weight=1,maxBps=shareBps,preview=false,tier="active"})=>{
    check(positive(id) && positive(weight) && weight<=100 && rate(maxBps) && typeof preview==="boolean");
    check(tiers.includes(tier));
    return {id,weight:weight*weightOf(tier),maxBps:Math.min(maxBps,ceiling(tier)),preview:preview || tier==="wall",bps:0};
  });
  check(new Set(streams.map(s=>s.id)).size===streams.length);
  const active=streams.filter(s=>!s.preview && s.maxBps);
  const previews=streams.filter(s=>s.preview);
  const controlBps=Math.ceil(shareBps/20), payload=Math.floor(shareBps*4/5);
  const overheadBps=shareBps-controlBps-payload;
  divide(payload,outputs);
  const audioBps=total(outputs), left=payload-audioBps;
  // Below the active screens' working floors, withdraw both background classes.
  const floor=active.reduce((n,s)=>n+floorBps(s),0);
  const spare=Math.max(0,left-floor);
  const reserve=files.some(Boolean) ? Math.min(spare,Math.floor(shareBps/8)):0;
  const previewRoom=spare-reserve;
  if (previewRoom>=32000) divide(active.length ? Math.min(previewRoom,Math.floor(shareBps/16)):previewRoom,previews);
  foreground(left-total(previews)-reserve,active,floor);
  const videoBps=total(streams);
  const fileBps=active.length || !files.some(Boolean) ? reserve:left-videoBps;
  const hostFile=!files[0] ? 0:files[1] ? Math.ceil(fileBps/2):fileBps;
  const direction=(i,fileBps)=>({audioBps:outputs[i].bps,fileBps,
    controlBps:i ? Math.floor(controlBps/2):Math.ceil(controlBps/2)});
  return {shareBps,controlBps,overheadBps,audioBps,fileBps,videoBps,
    screens:streams.map(({id,preview,bps})=>({id,preview,bps})),
    host:direction(0,hostFile),client:direction(1,fileBps-hostFile)};
}

// One process can have several service logins. Only the physical uplink is
// shared across them. Keep identity in the handle, never in a global minimum.
export class ProcessBudget {
  #rows=new Map();
  #cap;
  #now=0;
  #validUntil=0;
  constructor(capBps) { check(rate(capBps)); this.#cap=capBps; }
  get size() { return this.#rows.size; }
  #tick(now) {
    check(Number.isFinite(now) && now>=this.#now);
    this.#now=now;
  }
  setCapacity(capBps) { check(rate(capBps)); this.#cap=capBps; this.#validUntil=0; }
  #refresh(now) {
    if (now<this.#validUntil) return;
    const active=[];
    this.#validUntil=Infinity;
    for (const r of this.#rows.values()) if (r.expires>now) {
      r.bps=0;
      r.maxBps=Math.min(r.shareBps,r.deviceBps);
      r.weight=weightOf(r.effective);
      this.#validUntil=Math.min(this.#validUntil,r.expires);
      active.push(r);
    }
    divide(this.#cap,active);
    for (const r of active) {
      const result=splitTraffic(r.bps,r.profile);
      for (const p of [...result.screens,result.screens,result.host,result.client]) Object.freeze(p);
      r.plan=Object.freeze(result);
    }
  }
  open({service,session,deviceBps=10000000000,demand={}}) {
    check(typeof service==="string" && service.length && (positive(session) ||
      (typeof session==="string" && session.length)) && rate(deviceBps));
    const key=JSON.stringify([service,session]);
    check(!this.#rows.has(key));
    splitTraffic(0,demand);
    const row={weight:1,bps:0,deviceBps,demand:structuredClone(demand),senders:{},holds:[],tier:"active"};
    const profile=()=>{
      const screens=(row.demand.screens??[{id:1}]).map(s=>s.id===1 ?
        {...s,tier:tiers[Math.max(tiers.indexOf(s.tier??"active"),tiers.indexOf(row.tier))]}:s);
      row.profile={...row.demand,screens};
      row.effective=screens.find(s=>s.id===1)?.tier??row.tier;
      this.#validUntil=0;
    };
    profile();
    this.#rows.set(key,row);
    const alive=()=>this.#rows.get(key)===row;
    const plan=now=>{
      this.#tick(now);
      if (!alive() || !(row.expires>now)) return splitTraffic(0,row.demand);
      this.#refresh(now);
      // Another worker may not yet have applied its reduction. Do not give
      // away the difference until its native pacing acknowledgement arrives.
      let room=this.#cap;
      for (const r of this.#rows.values()) if (r!==row) {
        const peak=r.holds.find(h=>h.until>now);
        if (peak) room-=peak.bps;
      }
      if (room<row.bps) return splitTraffic(Math.max(0,room),row.profile);
      return row.plan;
    };
    const sender=role=>{
      check(alive() && (role==="host" || role==="client"));
      const enabled=()=>alive() && row.demand.files?.[role==="host" ? 0:1]===true;
      return row.senders[role]??=new Sender(role,plan,enabled,now=>this.#busy(now));
    };
    return Object.freeze({plan,sender,
      reserve:(bps,until,now)=>{
        check(alive() && rate(bps) && bps<=plan(now).shareBps && until>now);
        row.holds=row.holds.filter(h=>h.until>now && h.bps>bps);
        row.holds.push({bps,until});
        if (row.holds.length>16) {
          // Bound even a stalled worker with repeated reductions. Charging
          // the larger of the last two rates is conservative until its ACK.
          const last=row.holds.pop();
          const previous=row.holds.at(-1);
          previous.until=Math.max(previous.until,last.until);
        }
      },
      applied:(bps,until)=>{
        if (alive() && rate(bps)) row.holds=[{bps,until}];
      },
      setTier:next=>{
        if (!alive() || !tiers.includes(next) || row.tier===next) return false;
        row.tier=next;
        profile();
        return true;
      },
      setDemand:next=>{
        if (!alive()) return false;
        splitTraffic(0,next);
        row.demand=structuredClone(next);
        profile();
        if (!next.files?.[0]) row.senders.host?.clear();
        if (!next.files?.[1]) row.senders.client?.clear();
        this.#validUntil=0;
        return true;
      },
      pause:()=>{
        // Keep the version fence. A replay of the previous grant must not
        // restart a disconnected transfer or consume this uplink again.
        if (!alive() || !row.expires) return false;
        row.expires=0;
        row.holds=[];
        this.#validUntil=0;
        for (const s of Object.values(row.senders)) s.suspend();
        return true;
      },
      update:({generation,route,version,shareBps,expires,direct=false},now)=>{
        this.#tick(now);
        if (!alive() || ![generation,route,version].every(positive) || typeof direct!=="boolean" ||
            (!direct && (!rate(shareBps) || !Number.isFinite(expires) || expires<=now || expires>now+15000)))
          return false;
        if (row.generation!==undefined && (generation<row.generation || route<row.route)) return false;
        const same=generation===row.generation && route===row.route;
        if (same && (version<=row.version || direct!==row.direct)) return false;
        if (row.expires && (!same || row.expires<=now))
          for (const s of Object.values(row.senders)) s.suspend();
        this.#validUntil=0;
        Object.assign(row,{generation,route,version,direct,shareBps:direct ? Infinity:shareBps,
          expires:direct ? Infinity:expires});
        return true;
      },
      close:()=>{
        if (!alive()) return false;
        this.#rows.delete(key);
        this.#validUntil=0;
        for (const s of Object.values(row.senders)) s.clear();
        return true;
      }
    });
  }
  #busy(now) {
    for (const r of this.#rows.values())
      if (r.expires>now && Object.values(r.senders).some(s=>s.busy)) return true;
    return false;
  }
}

// Pull-based admission. Keep no file data or input queue here. A grant covers
// one packet, and the next deadline starts at dispatch, so gaps never bank a
// burst. File tickets are local to the sender and are never serialized.
class Sender {
  #role; #plan; #enabled; #busy;
  #queue=[];
  #due={release:0,control:0,audio:0,file:0};
  constructor(role,plan,enabled,busy) {
    this.#role=role; this.#plan=plan; this.#enabled=enabled; this.#busy=busy;
  }
  get busy() { return this.#queue.some(f=>!f.update && !f.paused); }
  get pending() { return this.#queue.length; }
  clear() { this.#queue.length=0; }
  suspend() {
    for (const f of this.#queue) if (f.sent) { f.paused=true; ++f.attempt; }
  }
  enqueue(size,{update=false}={}) {
    check(positive(size) && typeof update==="boolean");
    if (!this.#enabled() || this.#queue.length>=8) return;
    const token=Object.freeze({});
    this.#queue.push({token,size,update,sent:0,confirmed:0,attempt:1});
    return token;
  }
  cancel(token) {
    const i=this.#queue.findIndex(f=>f.token===token);
    if (i<0) return false;
    this.#queue.splice(i,1);
    return true;
  }
  #expired(f,now) {
    if (!f.paused && f.sent>f.confirmed && now-f.progress>=(this.#role==="host" ? 2500:3000)) {
      f.paused=true;
      ++f.attempt;
    }
    return f.paused;
  }
  checkpoint(now,token) {
    const f=this.#queue.find(f=>f.token===token);
    if (f && this.#plan(now).shareBps && this.#expired(f,now))
      return {token,attempt:f.attempt,confirmed:f.confirmed};
  }
  // A recheck is explicit proof of the peer's durable offset on the new
  // authenticated path. A delayed acknowledgment cannot satisfy it.
  confirm(now,{token,attempt},offset,recheck=false) {
    const f=this.#queue.find(f=>f.token===token);
    if (!f || !validOffset(offset,f) || !this.#plan(now).shareBps) return false;
    if (!!this.#expired(f,now)!==recheck || f.attempt!==attempt) return false;
    if (recheck) {
      f.paused=false;
      f.sent=offset;
      ++f.attempt;
    } else if (offset===f.confirmed) return false;
    f.progress=now;
    f.confirmed=offset;
    if (offset===f.size) this.cancel(token);
    return true;
  }
  next(now,pending={}) {
    const budget=this.#plan(now)[this.#role];
    // Reserve part of the control allowance for release messages. A slow
    // regular command or a full file window must not delay a key-up.
    const release=Math.ceil(budget.controlBps/4);
    for (const kind of ["release","control","audio"]) {
      const bytes=pending[kind];
      if (!bytes || (kind==="control" && pending.release)) continue;
      const bps=kind==="release" ? release:kind==="control" ? budget.controlBps-release:budget.audioBps;
      check(positive(bytes) && bytes<=4096);
      if (bps && now>=this.#due[kind]) {
        this.#due[kind]=now+bytes*8000/bps;
        return {kind,bytes};
      }
    }
    const bps=budget.fileBps;
    if (!bps || pending.release || pending.control || pending.fileBlocked || pending.videoBlocked ||
        pending.keyframe || pending.repair || now<this.#due.file) return;
    const eligible=job=>!this.#expired(job,now) && job.sent<job.size && job.sent-job.confirmed<16384;
    const f=this.#queue.find(job=>!job.update && eligible(job)) ??
      (!this.#busy(now) && this.#queue.find(eligible));
    if (!f) return;
    this.#queue.splice(this.#queue.indexOf(f),1);
    this.#queue.push(f);
    // Aim at 50 ms per chunk, 4 KiB maximum and 16 KiB outstanding.
    const offset=f.sent;
    const bytes=Math.min(4096,Math.max(1,Math.floor(bps/160)),f.size-offset,16384-(offset-f.confirmed));
    if (!bytes) return;
    if (offset===f.confirmed) f.progress=now;
    f.sent+=bytes;
    this.#due.file=now+bytes*8000/bps;
    return {kind:f.update?"update":"file",bytes,offset,token:f.token,attempt:f.attempt};
  }
}
