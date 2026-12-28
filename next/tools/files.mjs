// One instance per authenticated session. The *local* manifest is the grant.
// Neither peer supplies a pathname, filename, or command to the other.
import {open,link,unlink,lstat} from "node:fs/promises";
import {isAbsolute,dirname,join} from "node:path";
import {createHash,randomUUID} from "node:crypto";

const rtcBlock=720;
const check=value=>{ if (!value) throw new Error("transfer rejected"); };
const hash=()=>createHash("sha256");
const validSize=n=>Number.isSafeInteger(n) && n>=0 && n<=2**40;
const same=(a,b)=>a.dev===b.dev && a.ino===b.ino;
const foreground=new Set();
export const filesActive=()=>foreground.size>0;

async function digest(fd,size,alive) {
  const h=hash(),buf=Buffer.allocUnsafe(65536);
  for (let i=0;i<size;) {
    check(alive());
    const {bytesRead:n}=await fd.read(buf,0,Math.min(size-i,buf.length),i);
    check(n);
    h.update(buf.subarray(0,n));
    i+=n;
  }
  return h.digest("hex");
}
async function identity(j) {
  const st=await j.fd.stat();
  check(st.isFile() && same(st,await lstat(j.path)));
  if (j.initial) check(same(st,j.initial) && st.size===j.size &&
    st.mtimeMs===j.initial.mtimeMs && st.ctimeMs===j.initial.ctimeMs);
  return st;
}
async function release(j) {
  const fd=j.fd;
  j.fd=undefined;
  if (fd) await fd.close();
  if (j.part && same(j.part,await lstat(j.tmp))) {
    await unlink(j.tmp);
    j.part=undefined;
  }
}

export class Transfers {
  #jobs=[];
  #generation=0;
  #last=0;
  #owner;
  #tail=Promise.resolve();
  #closed=false;
  #report;
  #cursor=0;
  #replied=false;
  #ackCursor=0;
  #bound=false;
  #block=rtcBlock;
  constructor(manifest,report=()=>{}) {
    check(Array.isArray(manifest) && manifest.length && manifest.length<=8);
    this.#report=report;
    for (const {id,kind="file",send,receive,limit} of manifest) {
      check(Number.isInteger(id) && id>=1 && id<=65535 && !this.#jobs.some(j=>j.id===id));
      check(["file","clipboard","update"].includes(kind) && (send===undefined)!==(receive===undefined));
      const path=send??receive;
      check(typeof path==="string" && isAbsolute(path) && (send!==undefined || validSize(limit)));
      this.#jobs.push({id,kind,path,limit,out:send!==undefined,offset:0,sent:0,state:"waiting"});
    }
  }
  get results() {
    return this.#jobs.map(({id,kind,out,state,offset,size,cleanup})=>({id,kind,direction:out?"send":"receive",state,offset,size,cleanup}));
  }
  get done() { return this.#jobs.every(j=>j.terminal && !j.reply); }
  get generation() { return this.#generation; }
  claim(direct=false) {
    check(!this.#bound && !this.#closed);
    this.#bound=true;
    if (direct) this.#block=16384;
  }
  #serial(fn) {
    const task=this.#tail.then(fn);
    this.#tail=task.catch(()=>{});
    return task;
  }
  #mark(j,state) {
    j.state=state;
    this.#report({id:j.id,kind:j.kind,state,offset:j.offset,size:j.size,generation:this.#generation});
  }
  async #end(j,state,reply) {
    j.terminal=true;
    foreground.delete(j);
    j.reply=reply;
    try { await release(j); } catch { j.cleanup="failed"; }
    this.#mark(j,state);
  }
  pause() {
    this.#generation=0;
    for (const j of this.#jobs) foreground.delete(j);
  }
  begin(owner,g) {
    check(!this.#closed && owner && (!this.#owner || this.#owner===owner) &&
      Number.isSafeInteger(g) && g>this.#last);
    this.#owner=owner;
    this.#generation=this.#last=g;
    return this.#serial(async()=>{
      for (const j of this.#jobs) {
        j.reply=undefined;
        if (j.terminal) {
          if (j.state!=="complete") j.reply=["cancel"];
          else if (!j.out) j.reply=["done",j.sum];
          continue;
        }
        if (j.kind!=="update" && this.#generation===g) foreground.add(j);
        this.#mark(j,j.out?"offer":"waiting");
      }
    });
  }
  cancel(id) {
    const j=this.#jobs.find(f=>f.id===id);
    if (!j || j.terminal || j.committing || j.cancelled || j.state==="committing") return false;
    j.cancelled=true;
    this.#serial(()=>!j.terminal && this.#end(j,"cancelled",["cancel"]));
    return true;
  }
  close() {
    this.#closed=true;
    this.pause();
    return this.#serial(async()=>{
      for (const j of this.#jobs) if (!j.terminal)
        await this.#end(j,j.state==="committing"?"unconfirmed":"cancelled");
    });
  }
  // Acknowledgements and cancellation preempt new data. One packet per
  // eligible job per turn. A full window cannot block the other jobs.
  next(g) {
    return this.#serial(async()=>{
      if (!g || g!==this.#generation) return;
      const encode=(j,args)=>Buffer.from(JSON.stringify([j.id,...args]));
      let reply=this.#jobs.find(j=>j.reply && j.reply[0]!=="ack");
      for (let i=0;!reply && i<this.#jobs.length;i++) {
        const j=this.#jobs[this.#ackCursor++ % this.#jobs.length];
        if (j.reply) reply=j;
      }
      const sendReply=()=>{
        this.#replied=true;
        const r=reply.reply;
        reply.reply=undefined;
        return encode(reply,r);
      };
      if (reply && (!this.#replied || reply.reply[0]!=="ack")) return sendReply();
      this.#replied=false;
      for (let i=0;i<this.#jobs.length;i++) {
        const j=this.#jobs[this.#cursor++ % this.#jobs.length];
        if (!j.out || j.terminal || j.cancelled || (j.kind==="update" && foreground.size)) continue;
        const alive=()=>!j.cancelled && g===this.#generation;
        try {
          if (j.state==="offer") {
            if (!j.fd) j.fd=await open(j.path,"r");
            const st=await identity(j);
            check(validSize(st.size));
            j.initial=st;
            j.size=st.size;
            j.sum??=await digest(j.fd,j.size,alive);
            if (!alive()) return;
            this.#mark(j,"offered");
            return encode(j,["offer",j.kind,j.size,j.sum]);
          }
          if (j.state!=="sending") continue;
          if (j.offset===j.size) {
            await identity(j);
            if (!alive()) return;
            j.finished=true;
            this.#mark(j,"committing");
            return encode(j,["finish"]);
          }
          const len=Math.min(this.#block,j.size-j.sent,4*this.#block-(j.sent-j.offset));
          if (!len) continue;
          const pos=j.sent,bytes=Buffer.allocUnsafe(len);
          check((await j.fd.read(bytes,0,len,pos)).bytesRead===len);
          if (!alive()) return;
          j.sent+=len;
          return encode(j,["data",pos,bytes.toString("base64")]);
        } catch {
          if (!alive()) return;
          await this.#end(j,"failed");
          return encode(j,["cancel"]);
        }
      }
      if (reply) return sendReply();
    });
  }
  accept(g,bytes) {
    return this.#serial(async()=>{
      if (!g || this.#generation!==g) return false;
      check(bytes.length<=(this.#block===rtcBlock?1080:22000));
      const message=JSON.parse(bytes.toString("utf8"));
      check(Array.isArray(message));
      const [id,op,a,b,c]=message;
      const j=this.#jobs.find(f=>f.id===id);
      check(j);
      if (j.terminal || j.cancelled) return false;
      const alive=()=>!j.cancelled && this.#generation===g;
      try {
        if (op==="cancel") await this.#end(j,"cancelled");
        else if (j.out) {
          if (op==="ack" && j.state==="committing" && a===j.size) return false;
          if (op==="resume" && j.state==="offered") {
            check(validSize(a) && a>=j.offset && a<=j.sent &&
              await digest(j.fd,a,alive)===b);
            if (!alive()) return false;
            j.sent=j.offset=a;
            this.#mark(j,"sending");
          } else if (op==="ack" && j.state==="sending") {
            check(validSize(a) && a<=j.sent);
            if (a>j.offset) { j.offset=a; this.#mark(j,"sending"); }
          } else {
            check(op==="done" && j.sum && j.sum===a && j.offset===j.size && j.finished);
            await this.#end(j,"complete");
          }
        } else if (op==="offer" && j.state==="waiting") {
          check(a===j.kind && validSize(b) && b<=j.limit && typeof c==="string" && /^[0-9a-f]{64}$/.test(c));
          if (!j.fd) {
            j.size=b;
            j.sum=c;
            j.tmp=join(dirname(j.path),".odesk-"+randomUUID()+".part");
            j.fd=await open(j.tmp,"wx+",0o600);
            j.part=await j.fd.stat();
            j.prefix=hash();
          }
          check(j.size===b && j.sum===c && (await j.fd.stat()).size===j.offset);
          const prefix=await digest(j.fd,j.offset,alive);
          check(prefix===j.prefix.copy().digest("hex"));
          if (!alive()) return false;
          j.reply=["resume",j.offset,prefix];
          this.#mark(j,"receiving");
        } else if (op==="data" && j.state==="receiving") {
          check(a===j.offset && typeof b==="string");
          const data=Buffer.from(b,"base64");
          check(data.length && data.length<=this.#block && data.toString("base64")===b && a+data.length<=j.size);
          check((await j.fd.write(data,0,data.length,a)).bytesWritten===data.length);
          await j.fd.datasync();
          j.prefix.update(data);
          j.offset+=data.length;
          j.reply=["ack",j.offset];
          this.#mark(j,"receiving");
        } else {
          check(op==="finish" && j.state==="receiving" && j.size===j.offset);
          this.#mark(j,"verifying");
          await j.fd.sync();
          check((await j.fd.stat()).size===j.size && await digest(j.fd,j.size,alive)===j.sum &&
            same(j.part,await lstat(j.tmp)));
          if (!alive()) return false;
          // No replace. Once link has been submitted, cancellation is too late.
          j.committing=true;
          await link(j.tmp,j.path);
          await this.#end(j,"complete",["done",j.sum]);
        }
        return true;
      } catch {
        if (alive()) await this.#end(j,"failed",["cancel"]);
        return false;
      }
    });
  }
}
