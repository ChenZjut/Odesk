import {Role,Kind,Phase,Reason,hello,encode,decode,negotiate,incoming,pending} from "./wire.mjs";
import {identity,scope,verify,hex,unhex} from "./binding.mjs";
import {signLogin} from "./login.mjs";
import {post as exchange,arrive} from "./arrival.mjs";

const media = {ready:1,video:2,presented:3,heartbeat:4,interactive:5,pulse:8,refresh:9,retry:10,checkControl:11};
const owners = ["a","s","g","p","d"];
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
export function point(rect,p,x,y) {
  const ratio = Math.min(rect.width/p.w,rect.height/p.h);
  if (!(ratio > 0)) return;
  const px = Math.floor((x-rect.left-(rect.width-p.w*ratio)/2)/ratio);
  const py = Math.floor((y-rect.top-(rect.height-p.h*ratio)/2)/ratio);
  const normalize = (n,size) => Math.round(n*65535/(size-1));
  if (px >= 0 && px < p.width && py >= 0 && py < p.height)
    return [normalize(px,p.width),normalize(py,p.height)];
}

export async function connect(credentials,signal,show,finish,report) {
  const client = await identity();
  const result = await arrive(credentials,client.raw,signal,show,finish,report);
  signal.throwIfAborted();
  // A synthetic host may supply one ephemeral, loopback-only TURN allocation.
  if (result.probe || result.ice) check(location.hostname === "127.0.0.1" && result.probe === true);
  if (result.ice) check(typeof result.ice.urls === "string" &&
    /^turn:127\.0\.0\.1:\d{1,5}\?transport=udp$/.test(result.ice.urls));
  const pc = new RTCPeerConnection({iceServers:result.ice ? [result.ice] : [],
    iceTransportPolicy:result.ice ? "relay":"all",bundlePolicy:"max-bundle"});
  let testAudio;
  const video = document.querySelector("video");
  let token,ctrl,meta,track,link,own,peer,join,owner,attempt,callback,clock,fingerprint;
  let input = false, interactive = false, suspended = false;
  let firstVisible, admittedAt, controlSeen = false, checked = false, viewFallback = false;
  let picture, awaiting, rendered, requested = false, serial = 0, seq = 0n;
  let deadline = performance.now()+25000, lastPulse, lastBeat = 0, waitSince;
  const keys = new Map();
  const stop = text => { if (!signal.aborted) finish(text); };
  const lost = () => stop("连接已中断，请重新连接");
  const on = fn => event => {
    if (signal.aborted) return;
    try { fn(event); } catch { stop("连接数据异常，已安全断开"); }
  };
  function message(kind) { return {kind,minor:link.minor,source:link.local,target:link.remote}; }
  function close() {
    clearInterval(clock);
    if (callback) video.cancelVideoFrameCallback(callback);
    video.removeAttribute("data-active");
    video.pause();
    video.srcObject = null;
    track?.stop();
    testAudio?.stop();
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
  function update() {
    if (!owner) return;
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
    check(!track && event.track.kind === "video");
    track = event.track;
    track.onended = lost;
    video.muted = true;
    video.srcObject = new MediaStream([track]);
    video.play().catch(() => stop("播放受限，请允许视频播放后重试"));
    callback = video.requestVideoFrameCallback(frame);
  });
  function signalMedia(type,p) {
    check(meta.readyState === "open" && meta.bufferedAmount < 16384);
    meta.send(header(type,owner,p));
  }
  function frame(_,info) {
    if (signal.aborted) return;
    callback = video.requestVideoFrameCallback(frame);
    if (!owner) return stop("未获允许，连接已关闭");
    rendered = info;
    try { present(); } catch { lost(); }
  }
  function present() {
    if (!awaiting || !rendered || document.hidden) return;
    const p = awaiting;
    if (rendered.rtpTimestamp != null && rendered.rtpTimestamp !== Number(p.stamp*90n & 0xffffffffn)) return;
    if (rendered.width !== p.w || rendered.height !== p.h) return;
    // A track, SDP or metadata alone never opens the input gate.
    picture = p;
    if (!firstVisible) firstVisible = performance.now();
    suspended = false;
    awaiting = rendered = undefined;
    requested = false;
    signalMedia(media.presented,p);
    update();
  }
  meta.onmessage = on(({data}) => {
    const bytes = new Uint8Array(data), v = new DataView(data);
    check(owner && bytes.length === 80 && magic(bytes,"ODV1"));
    lastPulse = performance.now();
    if (bytes[4] === media.pulse) return check(same(bytes,header(media.pulse,owner)));
    if (bytes[4] === media.interactive) {
      check(owner.control && picture && !interactive && same(bytes,header(media.interactive,owner,picture)));
      interactive = true;
      return update();
    }
    check(bytes[4] === media.video && !awaiting && bytes[5] <= 1 && bytes[6] <= 1 && bytes[7] <= 1);
    const p = {epoch:v.getUint32(48),serial:v.getUint32(52),stamp:v.getBigUint64(56),
      w:v.getUint32(64),h:v.getUint32(68)};
    p.width = p.w-bytes[6];
    p.height = p.h-bytes[7];
    check(same(bytes.slice(8,48),header(media.video,owner).slice(8,48)) &&
      p.serial === ++serial && p.stamp > (picture?.stamp ?? 0n) && v.getUint32(72) && !v.getUint32(76) &&
      p.width > 1 && p.height > 1 && p.w <= 16384 && p.h <= 16384);
    if (p.epoch !== picture?.epoch) {
      check(bytes[5] && p.epoch > (picture?.epoch ?? 0));
      interactive = false;
      picture = undefined;
      update();
    } else check(p.width === picture.width && p.height === picture.height);
    awaiting = p;
    waitSince = performance.now();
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
  clock = setInterval(on(() => {
    const now = performance.now();
    if (!owner) {
      if (now > deadline) stop(join ? "等待对方确认超时" : "连接超时，请重试");
      return;
    }
    if (now-lastPulse >= 15000) return lost();
    if (now-lastPulse >= 5000 && !suspended) {
      suspended = true;
      clearPress();
      if (picture && !awaiting) {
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
    if (!picture || awaiting || suspended) {
      const age = firstVisible ? now-waitSince : now-admittedAt;
      if (age >= (firstVisible ? 15000 : 20000)) return stop("等待画面超时，请重新连接");
      if (!requested && age >= (firstVisible ? 3000 : 5000) && !document.hidden) {
        requested = true;
        if (awaiting) {
          signalMedia(media.retry,awaiting);
          awaiting = rendered = undefined;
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
