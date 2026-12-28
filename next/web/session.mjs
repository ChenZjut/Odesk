import {Role,Kind,Phase,Reason,hello,encode,decode,negotiate,incoming,pending} from "./wire.mjs";
import {identity,scope,verify,hex,unhex} from "./binding.mjs";
import {signLogin} from "./login.mjs";
import {post as exchange,arrive} from "./arrival.mjs";
import {Scenes,names,limits,sceneHint} from "./scene.mjs";

const media = {ready:1,video:2,presented:3,heartbeat:4,interactive:5,pulse:8,refresh:9,retry:10,checkControl:11,skipped:14,pointer:17};
const owners = ["a","s","g","p","d"];
// Local hints, never proof of hardware use. Never send a browser capability
// fingerprint to the broker. An unavailable API leaves SDP authoritative.
export function videoFormats(provider) {
  try {
    const codecs=provider?.getCapabilities?.("video")?.codecs;
    if (!Array.isArray(codecs)) return null;
    const formats=new Set();
    for (const c of codecs) {
      const kind=({"video/h264":"h264","video/h265":"h265","video/hevc":"h265",
        "video/av1":"av1","video/av1x":"av1"})[c.mimeType?.toLowerCase()];
      if (typeof kind==="string" && c.clockRate===90000) formats.add(kind);
    }
    return [...formats];
  } catch { return null; }
}
export function compatibleVideo(answer) {
  const sections=answer.split(/\r?\n(?=m=)/).filter(s=>s.startsWith("m=video "));
  return sections.length===1 && /^m=video [1-9]\d* UDP\/TLS\/RTP\/SAVPF 102\r?$/m.test(sections[0]) &&
    /^a=rtpmap:102 H264\/90000\r?$/im.test(sections[0]) && /^a=recvonly\r?$/m.test(sections[0]);
}
function check(ok) { if (!ok) throw new Error("invalid session"); }
function magic(v,text) { return Array.from(text).every((c,i) => c.charCodeAt(0) === v[i]); }
function header(type,o,picture) {
  const data = new Uint8Array(80), v = new DataView(data.buffer);
  data.set([79,68,86,49,type]);
  owners.forEach((k,i) => v.setBigUint64(8+i*8,BigInt(o[k])));
  if (picture) {
    v.setUint32(48,picture.epoch);
    v.setUint32(52,picture.serial);
    v.setBigUint64(56,picture.stamp);
  }
  return data;
}
function same(bytes,expected) {
  return bytes.length === expected.length && bytes.every((value,i) => value === expected[i]);
}

// object-fit:contain. Exclude the letterbox and any 4:2:0 padding on the last row/column.
export function pointerHint(rect,p,hint,local) {
  if (!p || !hint || p.epoch!==hint.epoch || !hint.mode) return;
  if (hint.mode===2) return {embedded:true};
  if (local) return;
  const scale=Math.min(rect.width/p.w,rect.height/p.h);
  if (!(scale>0)) return;
  return {x:(rect.width-p.w*scale)/2+hint.x*(p.width-1)*scale/65535,
          y:(rect.height-p.h*scale)/2+hint.y*(p.height-1)*scale/65535};
}

export function point(rect,p,x,y) {
  const ratio = Math.min(rect.width/p.w,rect.height/p.h);
  if (!(ratio > 0)) return;
  const px = Math.floor((x-rect.left-(rect.width-p.w*ratio)/2)/ratio);
  const py = Math.floor((y-rect.top-(rect.height-p.h*ratio)/2)/ratio);
  const normalize = (n,size) => Math.round(n*65535/(size-1));
  if (px >= 0 && px < p.width && py >= 0 && py < p.height)
    return [normalize(px,p.width),normalize(py,p.height)];
}

// SRTP can precede the ordered layout stream. A compositor may skip frames.
// Only a matching timestamp and size confirm presentation. Never invent
// presentation receipts for older frames removed from the window.
export class Pictures {
  pending=[];
  depth=1;
  negotiated=false;
  failed=0;
  last;
  get head() { return this.pending[0]; }
  add(p) {
    const prev=this.last;
    check(p.serial===(prev?.serial??0)+1 && p.stamp>(prev?.stamp??0n));
    const change=p.epoch!==prev?.epoch;
    if (change) check(!this.head && p.key && p.epoch===(prev?.epoch??0)+1);
    else check(p.width===prev.width && p.height===prev.height && p.w===prev.w && p.h===prev.h);
    this.last=p;
    if (p.epoch===this.failed) return false;
    check(this.pending.length<this.depth);
    this.pending.push(p);
    return change;
  }
  retry() {
    this.failed=this.head.epoch;
    this.pending.length=0;
  }
  take(frame) {
    const index=this.pending.findIndex(p=>p.w===frame.width && p.h===frame.height &&
      (frame.rtpTimestamp==null ? this.depth===1 :
        frame.rtpTimestamp===Number(p.stamp*90n & 0xffffffffn)));
    if (index<0) return;
    const skipped=this.pending.splice(0,index);
    const picture=this.pending.shift();
    if (!this.negotiated && frame.rtpTimestamp!=null) this.depth=4;
    this.negotiated=true;
    return {picture,skipped};
  }
}

export async function connect(credentials,signal,show,finish,report) {
  const receivers=videoFormats(globalThis.RTCRtpReceiver);
  if (receivers && !receivers.includes("h264"))
    return finish("此浏览器不支持当前远程画面格式，请使用支持 H.264 的浏览器");
  const client = await identity();
  const result = await arrive(credentials,client.raw,signal,show,finish,report);
  signal.throwIfAborted();
  // A synthetic host may supply one ephemeral, loopback-only TURN allocation.
  if (result.probe || result.ice) check(location.hostname === "127.0.0.1" && result.probe === true);
  if (result.ice) check(typeof result.ice.urls === "string" &&
    /^turn:127\.0\.0\.1:\d{1,5}\?transport=udp$/.test(result.ice.urls));
  const pc = new RTCPeerConnection({iceServers:result.ice ? [result.ice] : [],
    iceTransportPolicy:result.ice ? "relay":"all",bundlePolicy:"max-bundle"});
  let testAudio,systemTrack;
  const sound=document.querySelector("#sound");
  const video = document.querySelector("video");
  const marker=document.createElement("span");
  marker.className="remote-pointer";
  marker.hidden=true;
  marker.setAttribute("aria-hidden","true");
  video.after(marker);
  let hint;
  let token,ctrl,meta,track,link,own,peer,join,owner,attempt,callback,clock,fingerprint;
  let input = false, interactive = false, suspended = false;
  let firstVisible, admittedAt, controlSeen = false, checked = false, viewFallback = false;
  const pictures=new Pictures();
  let picture, rendered, requested = false, seq = 0n;
  let deadline = performance.now()+25000, lastPulse, lastBeat = 0, waitSince;
  const keys = new Map();
  const stop = text => { if (!signal.aborted) finish(text); };
  const lost = () => stop("连接已中断，请重新连接");
  const on = fn => event => {
    if (signal.aborted) return;
    try { fn(event); } catch { stop("连接数据异常，已安全断开"); }
  };
  function message(kind) { return {kind,minor:link.minor,source:link.local,target:link.remote}; }
  const panel=document.querySelector("#picture"),scenes=new Scenes();
  const retryScene=panel.querySelector("#verify"),buttons=panel.querySelectorAll("[data-scene]");
  let renderCount=0,renderStart=0,renderFps;
  function sceneTick(retry=false) {
    if (!owner || !firstVisible || !(peer.optional&sceneHint) || signal.aborted) return;
    panel.hidden=false;
    const ms=performance.now();
    if (ctrl.readyState==="open" && ctrl.bufferedAmount<4096 && picture?.epoch===scenes.epoch) {
      const action=scenes.poll(ms,retry);
      if (action) ctrl.send(scenes.packet(link,owner,action));
    }
    if (ms-renderStart>=1000) {
      renderFps=Math.round(renderCount*1000/(ms-renderStart));
      renderStart=ms;
      renderCount=0;
    }
    const {state,effect:e}=scenes;
    const pending={idle:"等待画面能力",waiting:"等待能力",sending:"正在申请",checking:"正在核实",unknown:"待确认"}[state];
    const status=pending ? pending+" · "+names[scenes.desired] :
      (state==="refused"?"对方未接受，当前为 ":"已确认 · ")+names[e.mode];
    const set=(id,text)=>{ const el=panel.querySelector(id); if (el.textContent!==text) el.textContent=text; };
    set("#confirmation",status);
    set("#effect",e.serial ? [pending?"上次确认 "+names[e.mode]:"","目标 "+e.target+" fps",
      renderFps===undefined?"呈现待采样":"呈现 "+renderFps+" fps","预算 "+Math.floor(e.bps/1000)+" kbps",limits[e.limit]]
      .filter(Boolean).join(" · ") : "");
    buttons.forEach((b,i)=>b.setAttribute("aria-pressed",String(!!e.serial && i===e.mode)));
    retryScene.hidden=state!=="unknown";
  }
  buttons.forEach((b,i)=>b.addEventListener("click",on(()=>{scenes.choose(i);sceneTick();}),{signal}));
  retryScene.addEventListener("click",on(()=>sceneTick(true)),{signal});
  function close() {
    panel.open=false;
    panel.hidden=true;
    clearInterval(clock);
    if (callback) video.cancelVideoFrameCallback(callback);
    video.removeAttribute("data-active");
    marker.remove();
    video.removeAttribute("data-remote");
    video.pause();
    video.srcObject = null;
    track?.stop();
    testAudio?.stop();
    systemTrack?.stop();
    sound.hidden=true;
    sound.textContent="播放声音";
    video.muted=true;
    const release = () => {
      ctrl?.close();
      meta?.close();
      pc.close();
    };
    let notified = false;
    const notify = () => {
      if (!token || notified) return;
      notified = true;
      void fetch("/api/cancel",{method:"POST",keepalive:true,
        headers:{"Content-Type":"application/json"},body:JSON.stringify({token})}).catch(() => {});
    };
    if (signal.reason === "pagehide") notify();
    if (join && ctrl.readyState === "open") {
      try {
        const cancel = pending(link,{...message(Kind.cancel),a:attempt,q:1n});
        const timer = setTimeout(() => { notify(); release(); },200);
        ctrl.onmessage = event => {
          try {
            if (cancel.apply(new Uint8Array(event.data)) && cancel.phase === Phase.completed) {
              clearTimeout(timer);
              release();
            }
          } catch { /* drain only the matching cancel receipt */ }
        };
        ctrl.send(cancel.bytes);
        return;
      } catch { /* transport already closed */ }
    }
    notify();
    release();
  }
  signal.addEventListener("abort",close,{once:true});
  const post = (path,data) => exchange(path,data,signal,stop);
  function enabled() {
    return owner?.control && !viewFallback && picture && !rendered && input && interactive && !suspended &&
      !document.hidden && !signal.aborted && pc.connectionState === "connected";
  }
  function position() {
    const visible=picture && hint && !suspended && !document.hidden && !signal.aborted;
    const at=visible && pointerHint(video.getBoundingClientRect(),picture,hint,
      enabled() && matchMedia("(any-pointer: fine)").matches);
    marker.hidden=!at || !!at.embedded;
    video.toggleAttribute("data-remote",!!at);
    if (!marker.hidden) marker.style.transform="translate("+at.x+"px,"+at.y+"px)";
  }
  window.addEventListener("resize",position,{signal});
  document.addEventListener("visibilitychange",position,{signal});
  function audioReady() {
    return systemTrack?.readyState==="live" && owner?.control && !viewFallback && picture &&
      input && interactive && !suspended && !document.hidden && !signal.aborted &&
      pc.connectionState==="connected";
  }
  function playback(start) {
    const allow=!!(start && audioReady());
    video.muted=!allow;
    sound.textContent=allow?"静音":"播放声音";
    if (meta.readyState==="open" && owner && !signal.aborted) {
      const bytes=header(20,owner);
      bytes[5]=Number(allow);
      meta.send(bytes);
    }
    if (allow) video.play().catch(()=>{ if (!signal.aborted) playback(false); });
  }
  sound.addEventListener("click",on(()=>playback(video.muted)),{signal});
  function update() {
    if (!owner) return;
    sound.hidden=!audioReady();
    if (sound.hidden && !video.muted) playback(false);
    position();
    video.toggleAttribute("data-active",!!enabled());
    if (suspended) show("连接中断","正在等待远端响应",true);
    else if (!picture) show("已获允许",requested ? "正在刷新画面" : "正在等待第一帧",true);
    else if (viewFallback) show("控制暂不可用，已转为仅观看","",true);
    else show(!owner.control ? "仅观看" : enabled() ? "可以操作" : "已显示画面，等待控制就绪","",true);
    if (input && interactive && picture) controlSeen = true;
  }
  function channel(label,id,protocol) {
    const dc = pc.createDataChannel(label,{negotiated:true,id,ordered:true,protocol});
    dc.binaryType = "arraybuffer";
    dc.onerror = dc.onclose = lost;
    return dc;
  }
  ctrl = channel("control",0,"odesk.control.v1");
  meta = channel("screen",2,"odesk.screen.h264.v1");
  pc.onconnectionstatechange = on(() => {
    if (["failed","closed"].includes(pc.connectionState)) return lost();
    update();
  });
  pc.ontrack = on(event => {
    if (result.probe && event.track.kind === "audio" && !testAudio) {
      testAudio = event.track;
      return;
    }
    if (result.sound && event.track.kind==="audio" && !systemTrack) {
      systemTrack=event.track;
      systemTrack.onended=on(update);
      if (video.srcObject) video.srcObject.addTrack(systemTrack);
      return;
    }
    check(!track && event.track.kind === "video");
    track = event.track;
    track.onended = lost;
    video.muted = true;
    video.srcObject = new MediaStream(systemTrack?[track,systemTrack]:[track]);
    video.play().catch(() => stop("播放受限，请允许视频播放后重试"));
    callback = video.requestVideoFrameCallback(frame);
  });
  function signalMedia(type,p,depth=0) {
    check(meta.readyState === "open" && meta.bufferedAmount < 16384);
    const bytes=header(type,owner,p);
    bytes[64]=depth;
    meta.send(bytes);
  }
  function frame(_,info) {
    if (signal.aborted) return;
    callback = video.requestVideoFrameCallback(frame);
    if (!owner) return stop("未获允许，连接已关闭");
    rendered = info;
    try { present(); } catch { lost(); }
  }
  function present() {
    if (!pictures.head || !rendered || document.hidden) return;
    const first=!firstVisible;
    const match=pictures.take(rendered);
    if (!match) return;
    const {picture:p,skipped}=match;
    // A track, SDP or metadata alone never opens the input gate.
    picture = p;
    if (!firstVisible) firstVisible = performance.now();
    if (!renderStart) renderStart=firstVisible;
    ++renderCount;
    suspended = false;
    rendered = undefined;
    requested = false;
    for (const old of skipped) signalMedia(media.skipped,old);
    signalMedia(media.presented,p,first && pictures.depth===4 ? 4 : 0);
    if (pictures.head) waitSince=pictures.head.since;
    update();
  }
  meta.onmessage = on(({data}) => {
    const bytes = new Uint8Array(data), v = new DataView(data);
    check(owner && bytes.length === 80 && magic(bytes,"ODV1"));
    lastPulse = performance.now();
    if (bytes[4]===19) {
      const epoch=v.getUint32(48),expected=header(19,owner);
      new DataView(expected.buffer).setUint32(48,epoch);
      check((peer.optional&sceneHint) && picture?.epoch===epoch && same(bytes,expected));
      scenes.bind(epoch);
      sceneTick();
      return;
    }
    if (bytes[4] === media.pulse) return check(same(bytes,header(media.pulse,owner)));
    if (bytes[4] === media.pointer) {
      const epoch=v.getUint32(48), mode=bytes[5], x=v.getUint16(52), y=v.getUint16(54);
      check(firstVisible && epoch && mode<=2 && (mode===1 || !(x || y)) &&
        !bytes[6] && !bytes[7] && !bytes.slice(56).some(Boolean) &&
        same(bytes.slice(8,48),header(media.pointer,owner).slice(8,48)));
      if (picture && picture.epoch===epoch) {
        hint={mode,x,y,epoch};
        position();
      }
      return;
    }
    if (bytes[4] === media.interactive) {
      check(owner.control && picture && !interactive && same(bytes,header(media.interactive,owner,picture)));
      interactive = true;
      return update();
    }
    check(bytes[4] === media.video && bytes[5] <= 1 && bytes[6] <= 1 && bytes[7] <= 1);
    const p = {epoch:v.getUint32(48),serial:v.getUint32(52),stamp:v.getBigUint64(56),
      w:v.getUint32(64),h:v.getUint32(68),key:bytes[5],since:performance.now()};
    p.width = p.w-bytes[6];
    p.height = p.h-bytes[7];
    check(same(bytes.slice(8,48),header(media.video,owner).slice(8,48)) &&
      v.getUint32(72) && !v.getUint32(76) &&
      p.width > 1 && p.height > 1 && p.w <= 16384 && p.h <= 16384);
    if (pictures.add(p)) {
      hint=undefined;
      interactive = false;
      picture = undefined;
      update();
    }
    if (pictures.head===p) waitSince = p.since;
    present();
  });
  // HTTPS proof and the peer hello travel independently. Either may arrive first.
  let greeted;
  const helloReady = new Promise(resolve => { greeted = resolve; });
  signal.addEventListener("abort",() => greeted(),{once:true});
  function greet() {
    if (peer && own && !link) {
      link = negotiate(own,peer,Role.host);
      greeted();
    }
  }
  ctrl.onmessage = on(({data}) => {
    let bytes = new Uint8Array(data);
    if (!link) {
      check(!peer);
      peer = decode(bytes);
      return greet();
    }
    const closing = magic(bytes,"ODE1");
    if (magic(bytes,"ODS1")) {
      check(owner && (peer.optional&sceneHint));
      if (picture?.epoch===scenes.epoch && scenes.receive(performance.now(),bytes,link,owner)) sceneTick();
      return;
    }
    const m = incoming(link,closing ? bytes.slice(5) : bytes);
    check(join && (!closing || m.kind === Kind.closed));
    if (m.kind === Kind.receipt) {
      if (m.ref === Kind.join) {
        check(!owner && join.apply(bytes));
        if (m.phase === Phase.received)
          return show("等待对方确认","请与对方核对本次设备指纹 "+fingerprint);
        if (m.phase === Phase.completed) return;
        if (m.reason === Reason.expired)
          return stop(credentials.entry === "password" ? "等待确认超时，请重新输入密码" :
            credentials.entry === "pair" ? "等待确认超时，请申请新配对码" : "等待确认超时，请对方重新开启协助");
        return stop(credentials.entry === "pair" ? "对方未同意本次连接，请申请新配对码" :
          credentials.entry === "assist" ? "本次现场协助已结束，请对方重新开启" : "对方未同意本次连接");
      }
      const key = keys.get(m.q);
      check(key && key.apply(bytes) && key.phase === Phase.completed);
      return void keys.delete(m.q);
    }
    if (m.kind === Kind.admit) {
      check(!owner && m.a === attempt && !(credentials.viewOnly && m.control));
      owner = m;
      admittedAt = lastPulse = waitSince = performance.now();
      signalMedia(media.ready);
      return update();
    }
    check(owner && owners.every(k => m[k] === owner[k]) && m.layout === owner.layout && m.stream === owner.stream);
    if (m.kind === Kind.closed) {
      const reason = ["对方已停止共享","等待画面超时","对方已离线","远端画面暂时不可用","本次连接已到期","连接已中断"];
      return stop(reason[closing ? bytes[4] : 0] || "连接已结束");
    }
    check(m.kind === Kind.inputReady && owner.control && (!input || checked));
    input = true;
    update();
  });

  // No buffered gestures. A press that began before readiness or a layout change cannot become a click.
  let press;
  video.addEventListener("pointerdown",on(e => {
    press = enabled() && e.isPrimary && e.button === 0 &&
      {id:e.pointerId,x:e.clientX,y:e.clientY,epoch:picture.epoch};
  }),{signal});
  const clearPress = () => { press = undefined; };
  video.addEventListener("pointercancel",clearPress,{signal});
  window.addEventListener("blur",clearPress,{signal});
  document.addEventListener("visibilitychange",on(() => { clearPress(); present(); update(); }),{signal});
  video.addEventListener("pointerup",on(e => {
    const start = press;
    clearPress();
    if (!start || !enabled() || start.id !== e.pointerId || picture.epoch !== start.epoch ||
        Math.hypot(start.x-e.clientX,start.y-e.clientY) > 9) return;
    const rect = video.getBoundingClientRect();
    const pt = point(rect,picture,e.clientX,e.clientY);
    if (!pt || !point(rect,picture,start.x,start.y) || keys.size >= 16 || ctrl.bufferedAmount > 8192) return;
    for (const down of [1,0]) {
      const {s,g,p} = owner;
      const request = pending(link,{...message(Kind.key),s,g,p,q:++seq,key:256,down});
      const bytes = new Uint8Array(16+request.bytes.length), view = new DataView(bytes.buffer);
      bytes.set([79,68,73,49]);
      view.setUint32(4,picture.epoch);
      view.setUint16(8,pt[0]);
      view.setUint16(10,pt[1]);
      bytes.set(request.bytes,16);
      keys.set(seq,request);
      ctrl.send(bytes);
    }
  }),{signal});
  let lastView;
  clock = setInterval(on(() => {
    const now = performance.now();
    if (!owner) {
      if (now > deadline) stop(join ? "等待对方确认超时" : "连接超时，请重试");
      return;
    }
    if (now-lastPulse >= 15000) return lost();
    sceneTick();
    if (firstVisible && (peer.optional & (1<<28)) && meta.readyState==="open" && !meta.bufferedAmount) {
      const tier=document.hidden || !document.hasFocus() ? 1 : 0;
      const dpi=Math.min(480,Math.max(72,Math.round(96*devicePixelRatio)));
      if (lastView!==tier*1000+dpi) {
        const bytes=header(18,owner);
        bytes[5]=tier;
        new DataView(bytes.buffer).setUint16(48,dpi);
        meta.send(bytes);
        lastView=tier*1000+dpi;
      }
    }
    if (now-lastPulse >= 5000 && !suspended) {
      suspended = true;
      clearPress();
      if (picture && !pictures.head) {
        signalMedia(media.refresh,picture);
        requested = true;
        waitSince = now;
      }
      update();
    }
    if (now-lastBeat >= 1000) { signalMedia(media.heartbeat); lastBeat = now; }
    if (firstVisible && owner.control && !controlSeen && !viewFallback) {
      if (!checked && now-firstVisible >= 5000) {
        checked = true;
        signalMedia(media.checkControl);
      }
      if (now-firstVisible >= 20000) { viewFallback = true; update(); }
    }
    if (!picture || pictures.head || suspended) {
      const age = firstVisible ? now-waitSince : now-admittedAt;
      if (age >= (firstVisible ? 15000 : 20000)) return stop("等待画面超时，请重新连接");
      if (!requested && age >= (firstVisible ? 3000 : 5000) && !document.hidden) {
        requested = true;
        if (pictures.head) {
          signalMedia(media.retry,pictures.head);
          pictures.retry();
          rendered = undefined;
          picture = undefined;
          interactive = false;
        } else signalMedia(media.refresh);
        update();
      }
    }
  }),250);

  token = result.token;
  signal.throwIfAborted();
  show("正在连接","正在建立安全连接");
  await pc.setRemoteDescription({type:"offer",sdp:result.offer});
  let answer = await pc.createAnswer();
  if (!compatibleVideo(answer.sdp)) return stop("双方没有可用的画面格式，请换用支持 H.264 的浏览器");
  await pc.setLocalDescription(answer);
  if (result.ice) {
    const until = performance.now()+7000;
    while (pc.iceGatheringState !== "complete") {
      signal.throwIfAborted();
      check(performance.now() < until);
      await new Promise(resolve => setTimeout(resolve,20));
    }
    answer = pc.localDescription;
    check(answer.sdp.includes(" typ relay"));
  }
  const expected = await scope({...result,viewOnly:credentials.viewOnly,client:client.raw,answer:answer.sdp});
  attempt = expected.attempt;
  fingerprint = hex(expected.client.slice(0,6)).toUpperCase().match(/[0-9A-F]{4}/g).join(" ");
  own = hello(Role.web,expected.instance,expected.hostInstance);
  own.optional |= 1<<29; // ODV1 pointer metadata only, no control rights
  own.optional |= sceneHint;
  const sendHello = on(() => { ctrl.send(encode(own)); greet(); });
  if (ctrl.readyState === "open") sendHello();
  else ctrl.onopen = sendHello;
  const proof = await post("answer",{token,answer:answer.sdp});
  await helloReady;
  signal.throwIfAborted();
  check(link && link.minor === expected.minor && link.caps === expected.caps);
  const challenge = unhex(proof.challenge,228);
  await verify(result.service,proof.service,challenge);
  await verify(result.host,proof.host,challenge);
  const signature = hex(await signLogin(client.signer,challenge,expected));
  await post("prove",{token,signature});
  signal.throwIfAborted();
  join = pending(link,{...message(Kind.join),a:attempt,q:1n,control:credentials.viewOnly ? 0 : 1});
  ctrl.send(join.bytes);
  deadline = performance.now()+90000;
  show("正在请求连接","正在通知对方");
}
