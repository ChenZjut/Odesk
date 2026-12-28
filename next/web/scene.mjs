// Browser sessions are temporary. This object lives only as long as its owner.
import {Kind,Phase,Reason,encode,incoming} from "./wire.mjs";
export const names=["普通办公","性能办公","游戏性能"];
export const limits=["","中继带宽","设备能力","发送排队","显示端能力","后台窗口","画面静止","带宽额度","暂停发送","高 DPI"];
export const sceneHint=1<<27;

export class Scenes {
  q=0; epoch=0; desired=0; state="idle"; deadline=0; denied=false;
  effect={mode:0,revision:0,serial:0};
  choose(mode) {
    if (!Number.isInteger(mode) || mode<0 || mode>2) throw new RangeError("scene");
    this.q++;
    this.desired=mode;
    this.state="waiting";
    this.denied=false;
  }
  bind(epoch) {
    if (epoch<=this.epoch) return;
    const changed=this.epoch!==0;
    this.epoch=epoch;
    this.effect={...this.effect,serial:0};
    if (!this.q) this.choose(0);
    else if (changed && this.state!=="waiting") {
      this.state="checking";
      this.deadline=0;
      this.denied=false;
    }
  }
  poll(ms,retry=false) {
    if (!this.epoch || !this.q) return;
    if (this.state==="waiting") {
      this.state="sending";
      this.deadline=ms+3000;
      return "set";
    }
    if ((this.state==="sending" && ms>=this.deadline) ||
        (this.state==="checking" && !this.deadline) || (retry && this.state==="unknown")) {
      if (this.state==="unknown") this.q++;
      this.state="checking";
      this.deadline=ms+2000;
      return "query";
    }
    if (this.state==="checking" && ms>=this.deadline) this.state="unknown";
  }
  packet(link,{s,g,p,d},action) {
    const bytes=encode({kind:Kind.video,minor:link.minor,source:link.local,target:link.remote,
      s,g,p,d,layout:this.epoch,stream:this.epoch,q:BigInt(this.q),mode:this.desired});
    return action==="query" ? Uint8Array.of(79,68,81,49,...bytes) : bytes;
  }
  receive(ms,bytes,link,owner) {
    const m=incoming(link,bytes.slice(24));
    const v=new DataView(bytes.buffer,bytes.byteOffset,24);
    const type=bytes[4],mode=bytes[5],limit=bytes[6],target=bytes[7],capture=bytes[8];
    const revision=v.getUint32(12),serial=v.getUint32(16),bps=v.getUint32(20);
    if (m.kind!==Kind.receipt || m.ref!==Kind.video || v.getUint32(0)!==0x4f445331 ||
        type>3 || mode>2 || limit>=limits.length || target>60 || capture>target || bps>2200000 ||
        bytes[9] || bytes[10] || bytes[11] ||
        m.phase!==(type===1?Phase.rejected:Phase.completed) || m.reason!==(type===1?Reason.denied:Reason.ok))
      throw new Error("invalid scene receipt");
    if (!this.epoch || !["s","g","p","d"].every(k=>m[k]===owner[k]) ||
        m.stream!==this.epoch || m.layout!==this.epoch || m.q!==BigInt(this.q) ||
        serial<=this.effect.serial || revision>this.q || revision<this.effect.revision ||
        (revision===this.effect.revision && mode!==this.effect.mode)) return false;
    if (type===3) {
      if (!["ready","refused"].includes(this.state) || revision!==this.effect.revision) return false;
    } else if (type===2) {
      if (this.state!=="checking" || !this.deadline || ms>=this.deadline) return false;
      this.state=this.denied?"refused":"ready";
    } else {
      if (this.state!=="sending" || ms>=this.deadline) return false;
      if (type===1) {
        this.state="checking";
        this.deadline=0;
        this.denied=true;
        return true;
      }
      if (revision!==this.q || mode!==this.desired) return false;
      this.state="ready";
    }
    this.effect={revision,serial,mode,limit,target,capture,bps};
    return true;
  }
}
