// Local diagnostics only. Neither backend names nor commands come from a peer.
import {execFile} from "node:child_process";
import {existsSync} from "node:fs";
import {resolve} from "node:path";
import {promisify} from "node:util";

const run=promisify(execFile);
const formats=["auto","h264","h265","av1"];
const engines=["builtin","nvenc","qsv","amf","videotoolbox","vaapi","d3d11va","cuda","software"];
const reasons=new Set(["unavailable","device","init","no_output","invalid_stream","bad_pixels"]);
export function candidates(platform,encode,format) {
  const list=encode ? {win32:[1,2,3],darwin:[4],linux:[1,2,5]} :
                      {win32:[6,7],darwin:[4],linux:[5,7]};
  const ids=[...(list[platform]??[])];
  if ((!encode && format!==1) || (encode && format===3)) ids.push(8);
  return ids;
}
export function codecPrefix(plan) {
  if (plan===undefined) return "";
  const {codec="auto",width=1920,height=1080,fps=30,masks=[0,0,0]}=plan;
  if (!formats.includes(codec) || ![width,height,fps].every(Number.isSafeInteger) ||
      width<16 || height<16 || (width|height)&1 || width>4096 || height>4096 ||
      width*height>4096*2160 || fps<1 || (fps>60 && fps!==120) || !Array.isArray(masks) || masks.length!==3 ||
      ![...masks].every(v=>Number.isSafeInteger(v) && v>=0 && v<=510 && !(v&1)))
    throw new RangeError("invalid codec settings");
  return ["codec",formats.indexOf(codec),width,height,fps,...masks,""].join(" ");
}
export async function measure(worker,args,timeout=3000,execute=run) {
  try {
    const {stdout}=await execute(worker,["trial",...args.map(String)],{windowsHide:true,timeout,
      maxBuffer:2048,killSignal:"SIGKILL",encoding:"utf8"});
    const m=/^ok (\d{1,6}) (\d{1,6})$/.exec(stdout.trim());
    if (!m) return {reason:"invalid_result"};
    const firstMs=Number(m[1]),warmMs=Number(m[2]);
    return {firstMs,warmMs,reason:firstMs>1500 ? "startup_slow" :
      warmMs*args[5]>7000 ? "too_slow" : "ok"};
  } catch (e) {
    const reason=e.stdout?.trim();
    return {reason:e.killed ? "timeout" : e.code==="ENOENT" ? "missing" :
      e.code===2 && reasons.has(reason) ? reason : "worker_failed"};
  }
}
export async function inspect(out,role,settings={},report=()=>{}) {
  if (!["host","client"].includes(role)) throw new RangeError("invalid role");
  const {codec="auto",width=1920,height=1080,fps=30}=settings;
  const plan={codec,width,height,fps,masks:[0,0,0]};
  codecPrefix(plan);
  const worker=resolve(out,process.platform==="win32"?"codec_worker.exe":"codec_worker");
  const encode=role==="host";
  if (!encode) {
    plan.width=Math.min(width,1920);
    plan.height=Math.min(height,1080);
  }
  if (!existsSync(worker)) {
    report({role,reason:"missing",fallback:["auto","h264"].includes(codec) ? "builtin-h264":"none"});
    return codec==="auto" ? undefined : plan;
  }
  // Serialize trials. Bound slow or broken drivers even on a cold machine.
  const until=performance.now()+8000;
  const blocked=new Set();
  const fallback=[0,0,0];
  for (const f of [2,1,3]) {
    if (codec!=="auto" && formats[f]!==codec) continue;
    for (const b of candidates(process.platform,encode,f)) {
      if (blocked.has(b) || (encode && b===8 && codec==="auto")) continue;
      const remaining=Math.floor(until-performance.now());
      const sample=encode ? [width,height,fps] : [1920,1080,fps];
      const result=remaining<100 ? {reason:"probe_budget"} :
        await measure(worker,[f,b,Number(encode),...sample],Math.min(3000,remaining));
      report({role,format:formats[f],backend:engines[b],sample,...result});
      if (result.reason==="ok") plan.masks[f-1]|=1<<b;
      else if (fps===120 && result.reason==="too_slow" && result.warmMs*60<=7000)
        fallback[f-1]|=1<<b;
      if (["timeout","worker_failed","device"].includes(result.reason)) blocked.add(b);
    }
  }
  // The same eight-frame trial may be fast enough for 60 only. Do
  // not probe every driver a second time or mark that path as 120-capable.
  if (fps===120 && !plan.masks.some(mask=>mask&~256) && fallback.some(Boolean)) {
    plan.fps=60;
    plan.masks=plan.masks.map((mask,i)=>mask|fallback[i]);
  }
  return plan;
}
