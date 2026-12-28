"""06A/B. Actual browser + native synthetic host. Never launch screen.exe from this test."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
from queue import Queue
import re
import subprocess
import sys
import threading
import time
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
OUT = Path(sys.argv[1]).resolve()
EDGE = "--edge" in sys.argv
ENGINE = (Path(os.environ["ProgramFiles(x86)"]) / "Microsoft/Edge/Application/msedge.exe" if EDGE
          else Path(os.environ["ProgramFiles"]) / "Google/Chrome/Application/chrome.exe")
CASES = ["control", "late", "resize", "view", "downgrade", "wait", "reject", "stop", "refresh", "unload",
         "early", "unpainted"]
OBSERVE = """
const seen = window.seen = {calls:0, edges:0, order:[], videos:0, ack:0};
if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia=()=>{
  seen.micRequested=true;
  throw Error("Web must not request a microphone");
};
// Capture the visible prompt atomically. The automated decision can close
// it between the driver's wait and its second round trip to read the text.
new MutationObserver(()=>{
  const state=document.querySelector('#state'),hint=document.querySelector('#hint');
  if (state?.textContent==='等待对方确认' && hint?.getClientRects().length)
    seen.approval=hint.textContent;
}).observe(document,{subtree:true,childList:true});
const create = RTCPeerConnection.prototype.createDataChannel;
RTCPeerConnection.prototype.createDataChannel = function(...args) {
  const dc = create.apply(this,args);
  if (dc.id === 0) {
    seen.calls++;
    seen.pc = this;
    this.addEventListener('track', e => { if (e.track.kind==='audio') seen.sound=e.track; else {seen.track = e.track; seen.videos++;} });
    dc.addEventListener('message', async e => {
      const {decode,Kind,Phase} = await import('/wire.mjs');
      const bytes = new Uint8Array(e.data);
      if (bytes[0] === 79 && bytes[2] === 69) return;
      const m = decode(bytes[2]===83 ? bytes.slice(24) : bytes);
      if (m.kind === Kind.inputReady) seen.order.push('control');
      if (m.kind === Kind.admit) seen.order.push('admit');
      if (m.kind === Kind.receipt && m.ref === Kind.key && m.phase === Phase.completed) seen.ack++;
    });
  } else seen.meta = dc;
  return dc;
};
const send = RTCDataChannel.prototype.send;
RTCDataChannel.prototype.send = function(data) {
  if (this.id === 2 && data[4] === 1 && seen.withholdReady) return;
  if (this.id === 2 && seen.held) {
    seen.held.push(data);
    return;
  }
  if (this.id === 0 && data[0] === 79 && data[2] === 73) seen.edges++;
  if (this.id === 2 && data[4] === 3) {
    seen.order.push('present');
    if (seen.holdPaint) {
      seen.holdPaint=false;
      seen.held=[data];
      seen.releasePaint=()=>{
        const packets=seen.held;
        seen.held=null;
        for (const packet of packets) send.call(this,packet);
      };
      return;
    }
  }
  return send.call(this,data);
};
"""
STATS = """async () => {
  const stats = await seen.pc.getStats();
  const r = [...stats.values()].find(x=>x.type==='inbound-rtp' && x.kind==='video');
  return [r?.framesDecoded || 0,r?.bytesReceived || 0,stats.get(r?.codecId)?.mimeType || ''];
}"""


def until(page, expression, timeout=6):
    end = time.monotonic()+timeout
    while not page.evaluate(expression):
        assert time.monotonic() < end, (expression, page.inner_text("body"))
        page.wait_for_timeout(40)


def check_start(page, requests, url, mobile):
    page.goto(url)
    assert page.locator("#submit").is_enabled()
    assert sorted(requests) == ["/", "/entry.mjs", "/style.css"], requests
    assert page.evaluate("seen.calls") == 0
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert page.locator("#submit").bounding_box()["y"]+48 <= page.viewport_size["height"]
    if mobile:
        assert not page.is_visible(".intro")
    else:
        assert page.is_visible(".intro")
    page.fill("#device", "123")
    page.fill("#password", "123456")
    page.click("#submit")
    assert "9 位" in page.inner_text("#message") and len(requests) == 3
    page.click("#reveal")
    assert page.get_attribute("#password", "type") == "text"
    page.click("#reveal")


def results(queue):
    lines = []
    while True:
        line = queue.get(timeout=10)
        if line == "idle":
            break
        lines.append(line)
    assert len(lines) >= 2 and lines[-2].startswith("screen ") and lines[-1].startswith("closed "), lines
    fields = lines[-2].split()
    assert fields[6] == "1", lines
    return lines[:-2], [int(n) for n in fields[1:6]], fields[7], int(fields[8])


def exercise(browser, info, case, queue):
    mobile = case in ("late", "downgrade")
    page = browser.new_page(viewport={"width": 390, "height": 844} if mobile else {"width": 1280, "height": 720},
                            has_touch=mobile, is_mobile=mobile, device_scale_factor=2 if mobile else 1)
    errors, requests = [], []
    # The synthetic owner stops autonomously. Record the actual interactive
    # transition even if the test driver is descheduled until after shutdown.
    script = OBSERVE
    if case == "late":
        # Stop the host at the presentation gate until the pre-control tap
        # has actually finished. A slow runner may take longer than 750 ms.
        script += "seen.holdPaint = true;"
    if case == "unpainted":
        script += "seen.withholdReady = true;"
    if case == "stop":
        script += """
        const capture = """ + STATS + """;
        new MutationObserver(() => {
          if (document.querySelector('video[data-active]') && !seen.active) {
            seen.active = capture();
          }
        }).observe(document,{subtree:true,attributes:true,attributeFilter:['data-active']});
        """
    page.add_init_script(script)
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("request", lambda r: requests.append(urlparse(r.url).path))
    page.set_default_timeout(24000)
    cdp = page.context.new_cdp_session(page)
    cdp.send("Network.enable")
    cdp.send("Network.setCacheDisabled", {"cacheDisabled": True})
    cdp.send("Network.emulateNetworkConditions", {"offline": False, "latency": 50,
             "downloadThroughput": 375000, "uploadThroughput": 375000})
    check_start(page, requests, info["url"], mobile)
    starts.append(round(page.evaluate("performance.getEntriesByName('odesk-form-ready')[0].startTime")))
    if case == "downgrade":
        page.set_viewport_size({"width":320, "height":568})
        assert page.evaluate("document.documentElement.scrollWidth<=320")
        assert page.locator("#submit").bounding_box()["y"]+48 <= 568
    if "--snapshots" in sys.argv and case in ("control","late","downgrade"):
        page.reload()
        page.screenshot(path=OUT/("browser-"+case+".png"))
    page.fill("#device", info["id"])
    if case == "control":
        assert page.evaluate("""async () => {
          const {receiveFile}=await import("/receive.mjs");
          const data=new TextEncoder().encode("abc");
          const task={size:3,sha256:"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            chunks:[{offset:0,data}]};
          for (const fault of ["open","write","close"]) {
            const fail=()=>{throw Error(fault)};
            const handle={getFile:async()=>({size:0}),createWritable:fault==="open"?fail:
              async()=>({write:async()=>{},abort:async()=>{},[fault]:fail})};
            try { await receiveFile({...task,handle}); return false; }
            catch(e) { if (e.message!==fault) return false; }
          }
          const root=await navigator.storage.getDirectory();
          const name=crypto.randomUUID();
          const handle=await root.getFileHandle(name,{create:true});
          try {
            const result=await receiveFile({...task,handle});
            return result.state==="complete" && await (await handle.getFile()).text()==="abc";
          } finally { await root.removeEntry(name); }
        }""")
        bad = str((int(info["password"])+1) % 1000000).zfill(6)
        page.fill("#password", bad)
        page.click("#submit")
        page.locator("#home:not([hidden])").wait_for()
        assert "不正确" in page.inner_text("#message") and not page.input_value("#password")
        assert page.evaluate("seen.calls === 0")
        assert "/api/answer" not in requests
        requests.clear()
    page.fill("#password", info["password"])
    if case == "view":
        page.check("#view")
    page.click("#submit")
    until(page,"!!seen.approval || !document.querySelector('#home').hidden",24)
    assert re.search(r"[0-9A-F]{4} [0-9A-F]{4} [0-9A-F]{4}", page.evaluate("seen.approval || ''")), (
        page.inner_text("#message"), errors, requests)
    assert not page.input_value("#password")
    assert requests.count("/api/offer") == requests.count("/api/answer") == requests.count("/api/prove") == 1
    assert page.evaluate("!localStorage.length && !sessionStorage.length")
    if case in ("wait", "early"):
        page.wait_for_timeout(200)
        assert page.evaluate(STATS)[:2] == [0, 0]
        page.mouse.click(360, 240)
        assert page.evaluate("seen.edges === 0 && !seen.order.length")
        if case == "early":
            # Even a premature media-ready message cannot bypass local approval.
            page.evaluate("() => { const b=new Uint8Array(80); b.set([79,68,86,49,1]); seen.meta.send(b); }")
            page.wait_for_timeout(200)
            assert page.evaluate(STATS)[:2] == [0, 0]
        page.click("#exit")
    elif case == "unpainted":
        # An admitted session with no first frame must remain unclassified.
        page.locator("#state:text('已获允许')").wait_for()
        assert page.evaluate("seen.order.includes('admit') && !seen.order.includes('present')")
        assert page.evaluate(STATS)[:2] == [0, 0]
        page.click("#exit")
    elif case == "reject":
        page.locator("#home:not([hidden])").wait_for()
        assert "未同意" in page.inner_text("#message")
    else:
        video = page.locator("video")
        if case == "late":
            page.get_by_text("已显示画面，等待控制就绪").wait_for()
            page.touchscreen.tap(190, 415)
            assert page.evaluate("seen.edges === 0 && !seen.order.includes('control')")
            page.evaluate("seen.releasePaint()")
        if case in ("view", "downgrade"):
            page.locator("#state:text-is('仅观看')").wait_for()
            page.click("#picture summary")
            page.click('[data-scene="1"]')
            page.locator("#confirmation:text-is('已确认 · 性能办公')").wait_for()
            page.click('[data-scene="2"]')
            page.locator("#confirmation:text-is('已确认 · 游戏性能')").wait_for()
            assert "目标" in page.inner_text("#effect")
            assert page.evaluate("!localStorage.length && !sessionStorage.length")
            page.click("#picture summary")
            page.locator(".remote-pointer:visible").wait_for()
            assert video.evaluate("v => getComputedStyle(v).cursor === 'none'")
            video.tap() if mobile else video.click()
            assert page.evaluate("seen.edges === 0 && !seen.order.includes('control')")
        elif case == "stop":
            until(page,"!!seen.active")
            assert page.evaluate("seen.order.includes('present') && seen.order.includes('control')")
        else:
            page.locator("video[data-active]").wait_for()
        if case == "sound":
            assert video.evaluate("v => v.muted")
            assert page.evaluate("seen.pc.getStats().then(s=>!Array.from(s.values()).some(r=>r.type==='inbound-rtp' && r.kind==='audio' && r.bytesReceived>0))")
            assert page.evaluate("seen.sound.kind === 'audio' && !seen.pc.getSenders().some(s=>s.track)")
            page.click("#sound")
            until(page, "seen.pc.getStats().then(s=>Array.from(s.values()).some(r=>r.type==='inbound-rtp' && r.kind==='audio' && r.totalAudioEnergy>0))")
            assert not video.evaluate("v => v.muted")
            page.click("#sound")
            assert video.evaluate("v => v.muted")
        else:
            assert not page.is_visible("#sound")
        assert page.evaluate("!seen.micRequested")
        assert page.evaluate("seen.videos === 1 && seen.track.kind === 'video'")
        decoded, size, mime = page.evaluate("seen.active" if case == "stop" else STATS)
        assert decoded >= 1 and size > 0 and mime.lower() == "video/h264", (decoded, size, mime)
        if case in ("control", "late", "resize"):
            order = page.evaluate("seen.order")
            assert order[0] == "admit" and (order.index("control") < order.index("present")) == (not mobile), order
            if mobile:
                page.touchscreen.tap(180, 102)  # black bar
                assert page.evaluate("seen.edges") == 0
                page.set_viewport_size({"width": 844, "height": 390})
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                page.touchscreen.tap(30, 220)  # black bar after rotation
                assert page.evaluate("seen.edges") == 0
            if case == "resize":
                assert video.evaluate("v=>v.videoWidth") == 1920
            video.tap() if mobile else video.click()
            until(page, "seen.ack === 2 && seen.order.filter(x=>x==='present').length === 2")
            if case == "resize":
                page.locator("video[data-active]").wait_for()
                assert video.evaluate("v=>v.videoWidth") == 1280
            assert page.evaluate("seen.edges") == 2 and page.evaluate(STATS)[0] == 2
        if case == "stop":
            page.locator("#home:not([hidden])").wait_for()
            assert "停止共享" in page.inner_text("#message")
        elif case == "unload":
            page.goto("about:blank")
        else:
            page.click("#exit")
    if case != "unload":
        until(page, "seen.pc.signalingState==='closed' && seen.track.readyState==='ended'")
        assert not page.evaluate("document.querySelector('video').srcObject")
        assert page.is_visible("#home") and not page.input_value("#password")
    clicks, numbers, reason, refresh = results(queue)
    assert not errors, errors
    assert reason == {"reject":"rejected", "stop":"stopped"}.get(case, "cancelled") or (
        case == "unload" and reason == "interrupted"), reason
    if case in ("wait", "reject", "early"):
        assert numbers == [0]*5, numbers
    elif case == "unpainted":
        assert numbers[:3] == [1, 0, 0] and not clicks, (numbers, clicks)
    elif case in ("control", "late", "resize"):
        assert numbers[:3] == [1,2,2] and len(clicks) == 2, (numbers, clicks)
        assert numbers[4] == (2 if case == "resize" else 1)
        assert [c.split()[1] for c in clicks] == ["1","0"]
        assert clicks[0].split()[2:] == clicks[1].split()[2:]
        assert all(32000 < int(v) < 33500 for v in clicks[0].split()[2:]), clicks
    else:
        assert numbers[:3] == [1,1,1] and not clicks, (numbers, clicks)
    assert refresh == int(case == "refresh")
    print(case, reason, numbers, "click edges", len(clicks), flush=True)
    page.close()


@contextmanager
def host(modes):
    proc = subprocess.Popen(["node", ROOT/"web_server.mjs", OUT, *modes],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    events = Queue()
    try:
        info = json.loads(proc.stdout.readline())
        def read():
            for line in proc.stdout:
                events.put(line.strip())
        reader = threading.Thread(target=read, daemon=True)
        reader.start()
        yield info, events
    finally:
        proc.stdin.close()
        proc.wait(timeout=32)
        reader.join(timeout=2)
    assert proc.returncode == 0


def arrival(browser, case):
    temporary = case in ("assist", "pair")
    mode = case if temporary or case in ("unknown", "loginRequired", "nodeOffline", "serviceOffline") else "normal"
    requests = []
    wake = not temporary and case != "reload"
    with host(["web-control"] if case == "reload" else ["--"+mode, "web-control"]) as (info, events):
        page = browser.new_page(viewport={"width":390, "height":844}, has_touch=True, is_mobile=True)
        page.set_default_timeout(18000)
        page.add_init_script(OBSERVE)
        page.on("request", lambda r: requests.append(urlparse(r.url).path))
        page.goto(info["url"] + ("/#"+case if temporary else ""))
        if case != "pair":
            page.fill("#device", info["id"])
        if case != "assist":
            page.fill("#password", info.get("pairCode", info["password"]))
        page.click("#submit")
        if wake:
            page.locator("#wake").wait_for()
            assert page.evaluate("seen.calls === 0") and not page.input_value("#password")
            page.tap("#wake")
            page.get_by_text("等待家中节点上线").wait_for()
            if case in ("unknown","loginRequired"):
                prompt = "开机结果未知" if case == "unknown" else "请先在远端电脑登录"
                page.get_by_text(prompt,exact=False).wait_for()
            else:
                if case not in ("cancel","nodeOffline"):
                    page.get_by_text("请求已发送，等待电脑响应").wait_for()
                    assert page.inner_text("#exit") == "停止等待"
                if case in ("connect","serviceOffline"):
                    page.get_by_text("电脑已响应，等待远控服务启动").wait_for()
                    assert page.evaluate("seen.calls === 0")
                if case != "connect":
                    page.click("#exit")
                    before = case in ("cancel","nodeOffline")
                    page.get_by_text("唤醒任务已取消" if before else "已停止等待",exact=False).wait_for()
                    page.wait_for_timeout(3000 if case == "stop" else 400)
            assert requests.count("/api/wake") == 1
        if case not in ("connect","assist","pair","reload"):
            assert page.is_visible("#home") and page.evaluate("seen.calls === 0")
            assert "/api/answer" not in requests
        else:
            until(page,"!!seen.approval",24)
            assert page.evaluate(STATS)[:2] == [0,0]
            page.locator("video[data-active]").wait_for()
            page.tap("video")
            until(page,"seen.ack === 2 && seen.order.filter(x=>x==='present').length === 2")
            if case == "reload":
                # send() only queued the second presentation. Let the ordered
                # channel drain and observe the next host pulse before teardown.
                page.evaluate("""() => seen.meta.addEventListener('message', e => {
                  if (new Uint8Array(e.data)[4] === 8 && !seen.meta.bufferedAmount) seen.drained = true;
                })""")
                until(page,"seen.drained === true")
                page.reload()
                page.get_by_text("没有可用的恢复凭据",exact=False).wait_for()
                assert not page.input_value("#password") and page.evaluate("seen.calls === 0")
                assert page.evaluate("!history.state")
            else:
                page.click("#exit")
            clicks, counts, reason, _ = results(events)
            # A reload can close SCTP before the cancel receipt, just like pagehide.
            # Require the same clean worker exit and no second offer in either order.
            if case == "reload":
                assert requests.count("/api/offer") == 1
                assert reason in ("cancelled","interrupted"), reason
            else:
                assert reason == "cancelled", reason
            assert len(clicks) == 2 and counts[:3] == [1,2,2], (clicks,counts)
            if temporary:
                if case == "pair":
                    page.fill("#password", info["pairCode"])
                page.click("#submit")
                page.get_by_text("配对码已失效" if case == "pair" else "本次现场协助未开放",exact=False).wait_for()
                assert page.evaluate("seen.calls === 1")
            assert requests.count("/api/answer") == requests.count("/api/prove") == 1
        assert page.evaluate("!localStorage.length && !sessionStorage.length")
        page.close()
    if wake:
        assert events.get(timeout=2) == ("sends 0" if case in ("cancel","nodeOffline") else "sends 1")
    assert events.empty()
    print("06B", case, "passed", flush=True)


starts = []
if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=ENGINE,headless=True)
        print(ENGINE.name, browser.version, flush=True)
        try:
            if "--arrival" not in sys.argv:
                with host(["web-sound","web-downgrade"]) as (info, events):
                    exercise(browser, info, "sound", events)
                    exercise(browser, info, "downgrade", events)
                with host(["web-wait" if c == "early" else "web-"+c for c in CASES]) as (info, events):
                    for scenario in CASES:
                        exercise(browser, info, scenario, events)
                    print("form ready, ms", starts)
            for case in ("reload","connect","cancel","stop","unknown","pair","assist","nodeOffline","serviceOffline","loginRequired"):
                arrival(browser,case)
        finally:
            browser.close()
