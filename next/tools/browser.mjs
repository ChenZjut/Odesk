// 06A. One enrolled Windows console, one active attempt. HTTPS terminates here.
// Only the local native approval card decides access. No API for approving or injecting.
import http from "node:http";
import https from "node:https";
import {randomBytes} from "node:crypto";
import {readFileSync} from "node:fs";
import {isIPv4} from "node:net";
import {isAbsolute,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {Endpoint} from "./path.mjs";
import {screenActive} from "./background.mjs";
import {Arrival} from "./arrival.mjs";
import {SimulatedNode} from "./wake.mjs";

const files = ["index.html","style.css","entry.mjs","session.mjs","receive.mjs","scene.mjs","arrival.mjs","binding.mjs","wire.mjs","schema.mjs","login.mjs"];
function check(ok) { if (!ok) throw new Error("invalid negotiation"); }
function sanitize(sdp,fixture,sound) {
  check(typeof sdp === "string" && sdp.length < 16384 && !/[^\x20-\x7e\r\n]/.test(sdp));
  const lines = sdp.trimEnd().split(/\r?\n/);
  check(lines[0] === "v=0" && lines.every(l => /^[a-z]=[ -~]+$/.test(l)));
  const media = lines.filter(l => l.startsWith("m="));
  if (fixture?.probe) check(media.some(l => /^m=audio [1-9]\d* UDP\/TLS\/RTP\/SAVPF 0$/.test(l)) &&
    lines.includes("a=rtpmap:0 PCMU/8000"));
  if (sound) check(media.some(l=>/^m=audio [1-9]\d* UDP\/TLS\/RTP\/SAVPF 111$/.test(l)) &&
    lines.some(l=>/^a=rtpmap:111 opus\/48000\/2$/i.test(l)) &&
    lines.filter(l=>l==="a=recvonly").length===2);
  check(media.length === (fixture?.probe || sound ? 3 : 2) && media.some(l => /^m=video [1-9]\d* UDP\/TLS\/RTP\/SAVPF 102$/.test(l)) &&
    media.some(l => /^m=application [1-9]\d* UDP\/DTLS\/SCTP webrtc-datachannel$/.test(l)) &&
    lines.includes("a=recvonly") && !lines.some(l => /^a=(sendrecv|sendonly|inactive|ice-lite|remote-candidates)/i.test(l)) &&
    lines.includes("a=rtpmap:102 H264/90000") && lines.some(l => /^a=group:BUNDLE /.test(l)) &&
    lines.some(l => /^a=fingerprint:sha-256 ([a-f0-9]{2}:){31}[a-f0-9]{2}$/i.test(l)) &&
    ["ufrag","pwd"].every(k => lines.some(l => l.startsWith("a=ice-"+k+":"))));
  if (fixture?.probe && fixture.relay) {
    const candidates = lines.filter(l => /candidate:/i.test(l));
    check(candidates.length > 0 && candidates.every(l =>
      /^a=candidate:\S+ 1 udp \d+ 127\.0\.0\.1 \d{1,5} typ relay( |$)/i.test(l) && Number(l.split(" ")[5]) <= 65535));
    return lines.join("\r\n")+"\r\n";
  }
  // Normal connections never use a client-supplied dial target.
  return lines.filter(l => !/^a=(candidate:|end-of-candidates)/i.test(l)).join("\r\n")+"\r\n";
}
async function body(req) {
  check(req.headers["content-type"] === "application/json");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    check((size += chunk.length) <= 24576);
    chunks.push(chunk);
  }
  const obj = JSON.parse(Buffer.concat(chunks).toString());
  check(obj && typeof obj === "object" && !Array.isArray(obj));
  return obj;
}

// The browser never submits route, endpoint type, start time or counters. Only
// the local worker knows when approval and the first presentation succeeded.
function observeRoute(row,line,meter) {
  if (line === "@admit") {
    if (!row.closing && !row.admitted) {
      row.admitted = true;
      row.measure = meter?.session({binding:row.binding,kind:"web"});
    }
  } else if (line.startsWith("@web-paint ")) {
    if (!row.closing && row.measure && !row.painted) {
      const pair = line.split(" ").slice(1);
      const path = pair.length !== 2 ? "unknown" :
        pair.every(k => k === "relay") ? "relay" :
        pair.every(k => ["host","srflx","prflx"].includes(k)) ? "direct" : "unknown";
      row.painted = true;
      row.measure.ready(1,path);
    }
  } else return false;
  return true;
}

export async function serve(out,{address="127.0.0.1",port=0,tls,fixture,node,temporary,meter,systemAudio=false}={}) {
  check(isIPv4(address) && address !== "0.0.0.0" && (address === "127.0.0.1" || (tls && !fixture)));
  check(!node || address === "127.0.0.1");
  const asset = name => resolve(out,"web",name);
  const assets = new Map(files.map(name => ["/"+name,readFileSync(asset(name))]));
  const {identity,scope,digest,hex,unhex} = await import(pathToFileURL(asset("binding.mjs")));
  const {signLogin} = await import(pathToFileURL(asset("login.mjs")));
  const service = await identity(), host = await identity();
  const pin = async key => hex(await digest(unhex(key,65)));
  const servicePin = await pin(service.raw), hostPin = await pin(host.raw);
  const wire = await import(pathToFileURL(asset("wire.mjs")));
  const arrival = new Arrival({service:servicePin,host:hostPin,wire,node,temporary});
  const {id,password,pairCode} = arrival;
  let current, origin;
  async function release(row) {
    if (row.closing) return;
    row.closing = true;
    clearTimeout(row.timer);
    row.measure?.close();
    try { await row.ep.close(); } catch { /* worker failed to start */ }
    row.leave();
    if (current === row) current = undefined;
    fixture?.event("idle");
  }
  async function observe(row) {
    try {
      for (;;) {
        const line = await row.ep.io.read(200000);
        if (observeRoute(row,line,meter)) continue;
        fixture?.event(line);
        if (/^closed( |$)/.test(line)) break;
      }
    } catch { /* native process closed */ }
    finally { await release(row); }
  }
  async function api(path,data,peer,reply,res) {
    let row = current;
    if (path === "/api/wake" || path === "/api/progress" ||
        (path === "/api/cancel" && arrival.pending?.token === data.token && data.token)) {
      const result = arrival.wake(path.slice(5),data.token,peer);
      return reply(result.status || 200,result);
    }
    if (path === "/api/offer") {
      check(typeof data.viewOnly === "boolean" && unhex(data.client,65)[0] === 4);
      const admission = arrival.offer(data,peer,!!row);
      if (admission.status) return reply(admission.status,{reason:admission.reason});
      if (admission.asleep) {
        res.once("close",() => {
          if (!res.writableFinished) arrival.wake("cancel",admission.token,peer);
        });
        return reply(200,admission);
      }
      const ep = new Endpoint(resolve(out,fixture ? "screen_test.exe" : "screen.exe"),"host");
      row = current = {ep,peer,id,leave:screenActive(),viewOnly:data.viewOnly,client:data.client,...admission,
        service:service.raw,host:host.raw,token:randomBytes(32).toString("hex")};
      ep.exit.catch(() => release(row));
      row.timer = setTimeout(() => release(row),25000);
    } else {
      if (!row || row.closing || row.token !== data.token || row.peer !== peer) return reply(403);
      if (path === "/api/cancel") {
        if (row.live) row.ep.process.stdin.end();
        else await release(row);
        return reply(200);
      }
      if (path !== row.next) return reply(409);
      row.next = null; // Consume the transition before the first await.
    }
    const io = row.ep.io;
    res.once("close",() => { if (!res.writableFinished && !row.live) void release(row); });
    try {
      if (path === "/api/offer") {
        const clientPin = await pin(row.client);
        row.sound=systemAudio===true && !fixture?.probe && !row.viewOnly;
        const route = fixture?.probe ? "probe browser:"+(fixture.relay?.uri ?? "") :
          (row.sound?"web-sound ":"web ")+peer;
        for (const line of ["start",address,id,"id",servicePin,hostPin,clientPin,route]) io.send(line);
        const offer = row.offer = Buffer.from(await io.read(),"hex").toString("ascii");
        const candidates = offer.split(/\r?\n/).filter(l => l.startsWith("a=candidate:"));
        check(candidates.length && candidates.every(l => {
          const f = l.split(" ");
          return f[4] === address && f[2].toLowerCase() === "udp" && f[7] === (fixture?.relay ? "relay":"host");
        }));
        row.next = "/api/answer";
        return reply(200,{offer,id,token:row.token,service:row.service,host:row.host,
          probe:fixture?.probe,ice:fixture?.relay?.ice,sound:row.sound});
      }
      if (path === "/api/answer") {
        const answer = sanitize(data.answer,fixture,row.sound);
        const expected = await scope({...row,answer:data.answer});
        row.binding = Buffer.from(expected.channel);
        const remaining = Math.min(90000,(row.until ?? Infinity)-arrival.clock());
        check(remaining > 0);
        for (const line of [Buffer.from(answer).toString("hex"),hex(expected.channel),
            "web",row.viewOnly ? "view" : "control",String(row.visit),String(remaining)]) io.send(line);
        const challenge = await io.read();
        const sign = async key => hex(await signLogin(key.signer,unhex(challenge,228),expected));
        const a = await sign(service), b = await sign(host);
        row.proofs = service.raw+a+host.raw+b+row.client;
        row.next = "/api/prove";
        return reply(200,{challenge,service:a,host:b});
      }
      check(path === "/api/prove" && unhex(data.signature,64) && (!row.until || arrival.clock() < row.until));
      io.send(row.proofs+data.signature);
      check(await io.read() === "authenticated" && !row.closing);
      clearTimeout(row.timer);
      row.live = true;
      io.send(fixture ? fixture.mode() : "watch");
      void observe(row);
      reply(200);
    } catch (error) {
      fixture?.event("failed "+path+" "+error.message);
      await release(row);
      if (row.until && arrival.clock() >= row.until)
        reply(410,{reason:row.visit === 2 ? "pairExpired" : "assistExpired"});
      else reply(400);
    }
  }
  const handler = async (req,res) => {
    const reply = (status,obj={}) => {
      res.writeHead(status,{"Content-Type":"application/json"});
      res.end(JSON.stringify(obj));
    };
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader("Permissions-Policy","camera=(), microphone=(), display-capture=()");
    try {
      const path = req.url === "/" ? "/index.html" : req.url;
      if (req.headers.host !== origin.host) return reply(403);
      if (req.method === "GET" && assets.has(path)) {
        const mime = path.endsWith(".html") ? "text/html" : path.endsWith(".css") ? "text/css" : "text/javascript";
        res.writeHead(200,{"Content-Type":mime+"; charset=utf-8"});
        return res.end(assets.get(path));
      }
      if (req.method !== "POST" || req.headers.origin !== origin.origin ||
          !/^\/api\/(offer|answer|prove|cancel|wake|progress)$/.test(path)) return reply(403);
      const peer = req.socket.remoteAddress;
      check(isIPv4(peer));
      await api(path,await body(req),peer,reply,res);
    } catch { reply(400); }
  };
  const server = tls ? https.createServer({...tls,minVersion:"TLSv1.2"},handler) : http.createServer(handler);
  server.maxConnections = 32;
  server.setTimeout(30000,socket => socket.destroy());
  await new Promise((ok,fail) => server.once("error",fail).listen(port,address,ok));
  origin = new URL((tls ? "https://" : "http://")+address+":"+server.address().port);
  server.on("close",() => {
    arrival.clear();
    if (current) void release(current);
  });
  return {url:origin.origin,id,password,pairCode,server};
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const opts = args.filter(s => s.startsWith("--"));
  const [out,address,cert,key] = args.filter(s => !s.startsWith("--"));
  const scenarios = ["normal","nodeOffline","hostOffline","serviceOffline","loginRequired","unknown"];
  const simulation = opts[0] === "--simulate-wake" ? "normal" :
    opts[0]?.startsWith("--simulate-wake=") ? opts[0].slice("--simulate-wake=".length) : undefined;
  check(out && (!address || (cert && key)) && opts.length <= 1 &&
        (!opts.length || scenarios.includes(simulation) || ["--pair","--assist"].includes(opts[0])));
  const tls = cert && {cert:readFileSync(cert),key:readFileSync(key)};
  const node = simulation ? new SimulatedNode(simulation) : undefined;
  const temporary = node ? undefined : opts[0]?.slice(2);
  const statsPath = process.env.ODESK_WEB_STATS;
  if (statsPath && !isAbsolute(statsPath)) throw new Error("ODESK_WEB_STATS requires an absolute path");
  const meter = statsPath ? (await import("./meter.mjs")).openMeter(statsPath) : undefined;
  const {url,id,password,pairCode,server} = await serve(out,{address,port:8443,tls,node,temporary,meter,systemAudio:process.env.ODESK_WEB_SOUND==="1"})
    .catch(error => { meter?.close(); throw error; });
  server.once("close",() => meter?.close());
  const stop = () => { server.close(); server.closeAllConnections(); };
  process.once("SIGINT",stop);
  process.once("SIGTERM",stop);
  console.log(url+"  ID "+id+"  临时密码 "+password+"  仅供本次调试，请勿转发终端输出。");
  if (node) console.log("模拟唤醒已开启，仅回环演示，不发送真实开机包。");
  if (temporary === "pair") console.log(url+"/#pair  一次性配对码 "+pairCode+"  5 分钟内有效。");
  if (temporary === "assist") console.log(url+"/#assist  已开放一次现场协助，5 分钟内有效。");
}
