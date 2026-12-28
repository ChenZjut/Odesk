"""06C. Run the Web application in Chrome/Edge against the native synthetic endpoint."""
import json
import sys
from browser import ENGINE, OUT, STATS, host, results, sync_playwright, until

SCRIPT = """
const seen = window.seen = {calls:0,edges:0,frames:[],ack:0,files:0,clock:{}};
const mark = name => seen.clock[name] ??= performance.now();
document.addEventListener('submit',()=>mark('submit'),true);
document.addEventListener('pointerdown',e=>{if(e.target.tagName==='VIDEO') mark('click');},true);
const create = RTCPeerConnection.prototype.createDataChannel;
RTCPeerConnection.prototype.createDataChannel = function(...args) {
  const dc = create.apply(this,args);
  if (dc.id !== 0) return dc;
  seen.pc = this;
  seen.calls++;
  this.addEventListener('connectionstatechange',()=>{if(this.connectionState==='connected')mark('connected');});
  dc.addEventListener('message',async e=>{
    const {decode,Kind,Phase} = await import('/wire.mjs');
    const bytes = new Uint8Array(e.data);
    const m = decode(bytes[2]===69 ? bytes.slice(5) : bytes[2]===83 ? bytes.slice(24) : bytes);
    if(m.kind===Kind.receipt && m.ref===Kind.join && m.phase===Phase.received) mark('prompt');
    if(m.kind===Kind.admit) { seen.owner=m; mark('admit'); }
    if(m.kind===Kind.inputReady) mark('control');
    if(m.kind===Kind.receipt && m.ref===Kind.key && m.phase===Phase.completed && ++seen.ack===2)
      mark('ack');
  });
  const file = seen.file = create.call(this,'fixture',
    {id:4,negotiated:true,ordered:true,protocol:'odesk.test.file.v1'});
  file.binaryType='arraybuffer';
  file.onmessage = async e=>{
    const {decode,encode,receipt,Kind,Phase} = await import('/wire.mjs');
    const bytes = new Uint8Array(e.data);
    if(bytes.length===4 && new TextDecoder().decode(bytes)==='done') {
      seen.done=true;
      return;
    }
    const m=decode(bytes),o=seen.owner;
    if(!o?.control || !seen.clock.feedback ||
       !['source','target','minor','s','g','p'].every(k=>o[k]===m[k]) || m.q!==1n)
      throw Error('wrong file session');
    if(m.kind===Kind.fileBlock && m.t===1n && m.offset===0n && m.data.length===4096 &&
       m.data.every((b,i)=>b===((i*17+1)&255))) {
      seen.files++;
      file.send(encode(receipt(m,Phase.completed)));
      file.send(encode({...m,source:m.target,target:m.source,t:2n,data:m.data.map(x=>x+1)}));
    } else if (m.kind===Kind.receipt && m.ref===Kind.fileBlock && m.t===2n && m.phase===Phase.completed)
      seen.completed=true;
    else throw Error('bad file message');
  };
  return dc;
};
const send = RTCDataChannel.prototype.send;
RTCDataChannel.prototype.send = function(data) {
  if(this.id===0 && data[0]===79 && data[2]===73) seen.edges++;
  if(this.id===2 && data[4]===3) {
    const v=document.querySelector('video'),ctx=document.createElement('canvas').getContext('2d');
    ctx.drawImage(v,12,12,1,1,0,0,1,1);
    seen.frames.push(ctx.getImageData(0,0,1,1).data[0]);
    mark(seen.frames.length===1?'first':'feedback');
  }
  return send.call(this,data);
};
"""
PATH = """async () => {
  const stats=await seen.pc.getStats(), all=[...stats.values()];
  const pair=stats.get(all.find(r=>r.type==='transport')?.selectedCandidatePairId);
  const a=stats.get(pair?.localCandidateId), b=stats.get(pair?.remoteCandidateId);
  const sound=all.find(r=>r.type==='inbound-rtp' && r.kind==='audio');
  return {local:a?.candidateType,remote:b?.candidateType,protocol:a?.protocol,
    peerProtocol:b?.protocol,relay:a?.relayProtocol,state:pair?.state,
    audio:stats.get(sound?.codecId)?.mimeType,packets:sound?.packetsReceived || 0};
}"""


def check(browser, route, row, reject=False):
    page = browser.new_page(viewport={"width": 1280, "height": 720})
    errors, urls = [], []
    page.add_init_script(SCRIPT)
    page.on("pageerror", lambda exc: errors.append(str(exc) if str(exc) in (
        "bad file message", "wrong file session", "malformed", "unsupported") else type(exc).__name__))
    page.on("request", lambda r: urls.append(r.url.split("/")[-1]))
    page.set_default_timeout(14000)
    try:
        with host(["--"+route, "web-reject" if reject else "web-bench"]) as (info, events):
            page.goto(info["url"])
            page.fill("#device", info["id"])
            page.fill("#password", info["password"])
            page.click("#submit")
            page.locator("#state:text('等待对方确认'), #home:not([hidden])").wait_for()
            assert page.is_visible("#state"), page.inner_text("#message")
            assert page.evaluate("!seen.edges && !seen.frames.length && !seen.files")
            assert page.evaluate(STATS)[:2] == [0, 0] and page.evaluate(PATH)["packets"] == 0
            if reject:
                page.locator("#home:not([hidden])").wait_for()
                assert "未同意" in page.inner_text("#message")
                until(page,"seen.pc.signalingState==='closed'")
                assert page.evaluate("!seen.edges && !seen.frames.length && !seen.files && !seen.owner")
                lines, numbers, reason, _ = results(events)
                assert reason == "rejected" and numbers == [0]*5 and lines == ["probe "+" ".join(["0"]*11)]
                assert not errors and all(urls.count(path) == 1 for path in ["offer", "answer", "prove"])
                row.update(clean=True, reason=reason, frames=0, inputs=0, blocks=0,
                           stages=page.evaluate("Object.keys(seen.clock)"))
                return
            page.locator("video[data-active]").click()
            until(page,"seen.done && seen.completed && seen.ack===2 && seen.frames.length===2")
            assert page.evaluate("seen.edges===2 && seen.files===1 && seen.calls===1")
            assert all(urls.count(path) == 1 for path in ["offer", "answer", "prove"])
            row["pixels"] = page.evaluate("seen.frames")
            assert row["pixels"][0] < 75 and row["pixels"][1] > 180
            stamps = page.evaluate("seen.clock")
            row["stages"] = {k: round(v-stamps["submit"], 1) for k, v in stamps.items()}
            assert stamps["prompt"] < stamps["admit"] <= stamps["first"] <= stamps["click"]
            assert stamps["control"] <= stamps["click"] < min(stamps["ack"], stamps["feedback"])
            row.update(firstMs=row["stages"]["first"], ackMs=round(stamps["ack"]-stamps["click"], 1),
                       visibleMs=round(stamps["feedback"]-stamps["click"], 1))
            frames, size, mime = page.evaluate(STATS)
            assert frames == 2 and size > 0 and mime.lower() == "video/h264"
            # A selected ICE pair can be in-progress during a consent check.
            # Sample the same attempt, without resubmitting credentials or input.
            path = row["path"] = page.evaluate(PATH)
            for _ in range(30):
                if path.get("state") == "succeeded" and path["packets"] >= 8:
                    break
                page.wait_for_timeout(100)
                path = row["path"] = page.evaluate(PATH)
            assert path["state"] == "succeeded" and path["protocol"] == path["peerProtocol"] == "udp", path
            if route == "turn":
                assert path["local"] == path["remote"] == "relay" and path["relay"] == "udp", path
            else:
                assert path["local"] in ("prflx", "host") and path["remote"] == "host", path
            assert path["audio"].lower() == "audio/pcmu" and path["packets"] == 8, path
            page.click("#exit")
            until(page,"seen.pc.signalingState==='closed' && seen.file.readyState==='closed'")
            assert not page.evaluate("document.querySelector('video').srcObject")
            lines, numbers, reason, retries = results(events)
            assert reason == "cancelled" and retries == 0 and numbers[:3] == [1, 2, 2], numbers
            assert len(lines) == 3 and lines[0].startswith("click 1 ") and lines[1].startswith("click 0 ")
            assert lines[2].startswith("probe ") and lines[2].endswith(" 1 1 8 0 0 1")
            assert not errors, errors
        if route == "turn":
            row["relay"] = json.loads(events.get(timeout=3))
        row["clean"] = True
    except Exception:
        row["failed"] = True
        row["events"] = page.evaluate("Object.keys(seen.clock)")
        print("Web probe failed", row, errors, flush=True)
        raise
    finally:
        page.close()


if __name__ == "__main__":
    rounds = int(sys.argv[2]) if len(sys.argv) > 2 and sys.argv[2].isdigit() else 20
    assert 0 < rounds <= 20
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=ENGINE, headless=True)
        report = {"browser": ENGINE.name, "version": browser.version, "synthetic": True, "rows": []}
        try:
            report["denied"] = {"route":"turn"}
            check(browser, "turn", report["denied"], reject=True)
            for route in ("direct", "turn"):
                for i in range(rounds):
                    row = {"route": route, "round": i+1}
                    report["rows"].append(row)
                    try:
                        check(browser, route, row)
                        print(route, i+1, row["firstMs"], row["ackMs"], row["visibleMs"], flush=True)
                    finally:
                        path = OUT / ("integration-"+ENGINE.stem+".json")
                        path.write_text(json.dumps(report, indent=2)+"\n", encoding="utf8")
        finally:
            browser.close()
