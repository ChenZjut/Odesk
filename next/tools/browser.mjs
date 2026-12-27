// 06A. One enrolled Windows console, one active attempt. HTTPS terminates here.
// Only the local native approval card decides access. No API for approving or injecting.
import http from "node:http";
import https from "node:https";
import {randomBytes,randomInt,timingSafeEqual} from "node:crypto";
import {readFileSync} from "node:fs";
import {isIPv4} from "node:net";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {Endpoint} from "./path.mjs";

const files = ["index.html","style.css","entry.mjs","session.mjs","binding.mjs","wire.mjs","schema.mjs","login.mjs"];
function check(ok) { if (!ok) throw new Error("invalid negotiation"); }
function sanitize(sdp) {
  check(typeof sdp === "string" && sdp.length < 16384 && !/[^\x20-\x7e\r\n]/.test(sdp));
  const lines = sdp.trimEnd().split(/\r?\n/);
  check(lines[0] === "v=0" && lines.every(l => /^[a-z]=[ -~]+$/.test(l)));
  const media = lines.filter(l => l.startsWith("m="));
  check(media.length === 2 && media.some(l => /^m=video [1-9]\d* UDP\/TLS\/RTP\/SAVPF 102$/.test(l)) &&
    media.some(l => /^m=application [1-9]\d* UDP\/DTLS\/SCTP webrtc-datachannel$/.test(l)) &&
    lines.includes("a=recvonly") && !lines.some(l => /^a=(sendrecv|sendonly|inactive|ice-lite|remote-candidates)/i.test(l)) &&
    lines.includes("a=rtpmap:102 H264/90000") && lines.some(l => /^a=group:BUNDLE /.test(l)) &&
    lines.some(l => /^a=fingerprint:sha-256 ([a-f0-9]{2}:){31}[a-f0-9]{2}$/i.test(l)) &&
    ["ufrag","pwd"].every(k => lines.some(l => l.startsWith("a=ice-"+k+":"))));
  // No TURN, public STUN, mDNS lookup or client-supplied dial target.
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

export async function serve(out,{address="127.0.0.1",port=0,tls,fixture}={}) {
  check(isIPv4(address) && address !== "0.0.0.0" && (address === "127.0.0.1" || (tls && !fixture)));
  const asset = name => resolve(out,"web",name);
  const assets = new Map(files.map(name => ["/"+name,readFileSync(asset(name))]));
  const {identity,scope,digest,hex,unhex} = await import(pathToFileURL(asset("binding.mjs")));
  const {signLogin} = await import(pathToFileURL(asset("login.mjs")));
  const service = await identity(), host = await identity();
  const pin = async key => hex(await digest(unhex(key,65)));
  const servicePin = await pin(service.raw), hostPin = await pin(host.raw);
  const id = String(randomInt(100000000,1000000000));
  const password = String(randomInt(1000000)).padStart(6,"0");
  let current, origin, failures = 0, windowEnd = 0;
  async function release(row) {
    if (row.closing) return;
    row.closing = true;
    clearTimeout(row.timer);
    try { await row.ep.close(); } catch { /* worker failed to start */ }
    if (current === row) current = undefined;
    fixture?.event("idle");
  }
  async function observe(row) {
    try {
      for (;;) {
        const line = await row.ep.io.read(200000);
        fixture?.event(line);
        if (/^closed( |$)/.test(line)) break;
      }
    } catch { /* native process closed */ }
    finally { await release(row); }
  }
  function credentials(data) {
    if (Date.now() >= windowEnd) { failures = 0; windowEnd = Date.now()+60000; }
    if (failures >= 6) return 429;
    if (typeof data.id !== "string" || typeof data.password !== "string" ||
        !/^\d{9}$/.test(data.id) || !/^\d{6}$/.test(data.password) ||
        !timingSafeEqual(Buffer.from(data.id+data.password),Buffer.from(id+password))) {
      ++failures;
      return 403;
    }
    return 0;
  }
  async function api(path,data,peer,reply,res) {
    let row = current;
    if (path === "/api/offer") {
      const status = credentials(data);
      if (status) return reply(status);
      if (row) return reply(409);
      check(typeof data.viewOnly === "boolean" && unhex(data.client,65)[0] === 4);
      const ep = new Endpoint(resolve(out,fixture ? "screen_test.exe" : "screen.exe"),"host");
      row = current = {ep,peer,id,viewOnly:data.viewOnly,client:data.client,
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
        for (const line of ["start",address,id,"id",servicePin,hostPin,clientPin,"web "+peer]) io.send(line);
        const offer = row.offer = Buffer.from(await io.read(),"hex").toString("ascii");
        const candidates = offer.split(/\r?\n/).filter(l => l.startsWith("a=candidate:"));
        check(candidates.length && candidates.every(l => l.split(" ")[4] === address));
        row.next = "/api/answer";
        return reply(200,{offer,token:row.token,service:row.service,host:row.host});
      }
      if (path === "/api/answer") {
        const answer = sanitize(data.answer);
        const expected = await scope({...row,answer:data.answer});
        for (const line of [Buffer.from(answer).toString("hex"),hex(expected.channel),
            "web",row.viewOnly ? "view" : "control"]) io.send(line);
        const challenge = await io.read();
        const sign = async key => hex(await signLogin(key.signer,unhex(challenge,228),expected));
        const a = await sign(service), b = await sign(host);
        row.proofs = service.raw+a+host.raw+b+row.client;
        row.next = "/api/prove";
        return reply(200,{challenge,service:a,host:b});
      }
      check(path === "/api/prove" && unhex(data.signature,64));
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
      reply(400);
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
          !/^\/api\/(offer|answer|prove|cancel)$/.test(path)) return reply(403);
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
  return {url:origin.origin,id,password,server};
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [out,address,cert,key] = process.argv.slice(2);
  check(out && (!address || (cert && key)));
  const tls = cert && {cert:readFileSync(cert),key:readFileSync(key)};
  const {url,id,password} = await serve(out,{address,port:8443,tls});
  console.log(url+"  ID "+id+"  临时密码 "+password+"  仅供本次调试，请勿转发终端输出。");
}
