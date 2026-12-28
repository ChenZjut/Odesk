// A lease is local to one authenticated control socket family. It cannot
// outlive the clock that made the request, even with a very late reply.
import {LEASE_MS,RENEW_MS} from "./quota.mjs";
import {ProcessBudget} from "./traffic.mjs";

const shared=new ProcessBudget(10000000000);
export class LeaseReceiver {
  #key; #role; #report; #local; #emit; #budget; #native=0; #generation=0;
  #direct=false; #paused=false; #needed=0; #seq=0; #last; #pending; #requests=new Map();
  #due=Infinity; #clock; #wall; #version=0; #onRate;
  constructor({service,key,role,local,emit,report,onRate,processBudget=shared,
               deviceBps,demand,clock=()=>performance.now(),wall=Date.now}) {
    this.#clock=clock;
    this.#wall=wall;
    this.#key=key;
    this.#role=role;
    this.#emit=emit;
    this.#local=local;
    this.#report=report;
    this.#onRate=onRate;
    this.#budget=processBudget.open({service,session:key+"/"+role,deviceBps,demand});
  }
  get sender() { return this.#budget.sender(this.#role); }
  get rate() { return this.#last?.shareBps??0; }
  setTier(value) { return this.#budget.setTier(value); }
  switchTo(generation,kind) {
    this.pause();
    this.#paused=false;
    this.#generation=generation;
    this.#direct=kind==="direct";
    this.#version=0;
    if (this.#direct) {
      this.#budget.update({generation,route:generation,version:1,direct:true},this.#clock());
    }
    if (this.#needed===generation) this.request();
  }
  pause() {
    this.#paused=true;
    this.#budget.pause();
    this.#last=this.#pending=undefined;
    this.#requests.clear();
    this.#due=Infinity;
  }
  close() {
    this.pause();
    this.#budget.close();
  }
  need(g) {
    if (!Number.isSafeInteger(g) || g<this.#generation || g>this.#generation+1) return;
    this.#needed=g;
    if (g===this.#generation) this.request();
  }
  #matches(g) { return !this.#paused && g>0 && g===this.#generation && g===this.#needed; }
  request(g=this.#generation) {
    if (!this.#matches(g)) return;
    const sent=this.#clock();
    this.#due=sent+RENEW_MS;
    if (this.#direct) {
      // A configured local uplink cap never depends on a TURN renewal.
      this.#apply({generation:g,route:g,version:++this.#version,budgetBps:null,expires:sent+LEASE_MS},sent);
      return;
    }
    const request=++this.#seq;
    if (this.#emit("quota-request",{request,generation:g,route:g,key:this.#key})) {
      // A simultaneous join can cause a second request to cross a valid
      // response. Match the exact request without extending its deadline.
      this.#requests.set(request,sent);
      if (this.#requests.size>8) this.#requests.delete(this.#requests.keys().next().value);
    }
  }
  accept(m) {
    const {request,generation,route,version,budgetBps}=m;
    if (this.#direct || !this.#matches(generation) || m.key!==this.#key || route!==generation ||
        !this.#requests.has(request) ||
        !Number.isSafeInteger(version) || version<=this.#version ||
        !Number.isSafeInteger(budgetBps) || budgetBps<0 || budgetBps>2200000) return false;
    const now=this.#clock(),expires=this.#requests.get(request)+LEASE_MS-250;
    for (const id of this.#requests.keys()) if (id<=request) this.#requests.delete(id);
    if (!this.#budget.update({generation,route,version,shareBps:budgetBps,expires},now)) return false;
    this.#version=version;
    this.#apply({generation,route,version,budgetBps,expires},now);
    return true;
  }
  #apply(grant,now) {
    const {screens,shareBps}=this.#budget.plan(now);
    const videoBps=Math.min(1800000,screens.find(s=>s.id===1)?.bps??0);
    this.#budget.reserve(shareBps,grant.expires,now);
    const native=++this.#native;
    const until=this.#wall()+Math.max(0,Math.floor(grant.expires-now));
    this.#pending={...grant,native,videoBps,shareBps};
    if (!this.#local(["lease",grant.generation,native,until,videoBps].join(" ")))
      this.#pending=undefined;
  }
  ack(g,n) {
    const p=this.#pending;
    if (!p || !this.#matches(g) || p.native!==n || p.generation!==g) return;
    this.#pending=undefined;
    if (this.#clock()>=p.expires) return;
    this.#budget.applied(p.shareBps,p.expires);
    this.#last=p;
    this.#onRate(g,p.shareBps);
    if (!this.#direct) this.#emit("quota-ack",{key:this.#key,generation:g,route:g,version:p.version});
    const {version,budgetBps,videoBps,shareBps}=p;
    this.#report(this.#direct?"local-budget":"quota",{generation:g,version,budgetBps,videoBps,shareBps});
  }
  tick() {
    const now=this.#clock();
    if (now>=this.#due) this.request();
    const p=this.#last;
    if (p && now>=p.expires) {
      this.#last=undefined;
      this.#onRate(p.generation,0);
      this.#report("quota-expired",{generation:p.generation});
    } else if (p && !this.#pending) {
      const plan=this.#budget.plan(now);
      const video=Math.min(1800000,plan.screens.find(s=>s.id===1)?.bps??0);
      if (p.shareBps!==plan.shareBps || p.videoBps!==video) this.#apply(p,now);
    }
  }
}
