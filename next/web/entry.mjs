const byId = id => document.getElementById(id);
const home = byId("home"), panel = byId("session"), form = byId("connect");
const device = byId("device"), password = byId("password"), reveal = byId("reveal");
const message = byId("message"), exit = byId("exit"), veil = byId("veil");
const wake = byId("wake");
const entry = location.hash === "#pair" ? "pair" : location.hash === "#assist" ? "assist" : "password";
const pairing = entry === "pair", help = entry === "assist";
let active, generation = 0;
// Only a boolean hint for this history entry. No ID, password, ticket or authority.
function restored() {
  if (!history.state?.odeskConnected) return;
  history.replaceState(null,"");
  message.textContent = pairing ? "上次配对已结束，请向对方申请新码" :
    help ? "上次协助已结束，请对方重新开启" : "没有可用的恢复凭据，请重新输入设备 ID 和临时密码";
}
window.addEventListener("pageshow",restored);
if (pairing || help) {
  document.querySelector("h2").textContent = pairing ? "一次性配对" : "请求现场协助";
  form.querySelector("p").textContent = pairing ? "输入对方提供的配对码。每个码仅可使用一次，仍需对方确认。" :
    "仅在对方已开启本次协助时可用。请告知对方，在电脑上核对指纹并确认。";
  device.hidden = device.disabled = device.labels[0].hidden = pairing;
  password.disabled = password.parentElement.hidden = password.labels[0].hidden = help;
  byId("ordinary").hidden = false;
  if (pairing) {
    password.labels[0].textContent = "一次性配对码";
    password.placeholder = "8 位配对码";
    password.maxLength = 8;
  }
  byId("submit").textContent = help ? "请求确认" : "配对并连接";
}

function mask(visible) {
  password.type = visible ? "text" : "password";
  reveal.setAttribute("aria-pressed",String(visible));
  reveal.setAttribute("aria-label",visible ? "隐藏密码" : "显示密码");
}
reveal.onclick = () => mask(password.type === "password");
byId("submit").disabled = false;

function finish(text, reason = "ended") {
  if (!active) return;
  const old = active;
  active = null;
  wake.hidden = true;
  wake.onclick = null;
  old.abort(reason);
  if (reason !== "pagehide" && history.state?.odeskConnected) history.replaceState(null,"");
  panel.hidden = true;
  home.hidden = false;
  message.textContent = text;
  if (reason !== "pagehide") (help ? device : password).focus({preventScroll:true});
}
exit.onclick = () => finish(exit.textContent === "断开" ? "已断开连接" : "已取消连接","exit");
window.addEventListener("pagehide",() => {
  password.value = "";
  mask(false);
  finish("已断开连接","pagehide");
});
form.onsubmit = async event => {
  event.preventDefault();
  if (active) return;
  const id = device.value.replace(/\s/g,"");
  const badId = !pairing && !/^\d{9}$/.test(id);
  if (badId || (!help && !(pairing ? /^\d{8}$/ : /^\d{6}$/).test(password.value))) {
    message.textContent = pairing ? "请输入 8 位配对码" : help ? "请输入 9 位设备 ID" : "请输入 9 位设备 ID 和 6 位临时密码";
    (badId ? device : password).focus();
    return;
  }
  if (!window.isSecureContext || !window.RTCPeerConnection || !window.crypto?.subtle ||
      !HTMLVideoElement.prototype.requestVideoFrameCallback) {
    message.textContent = "请使用支持视频通话的新版浏览器，通过安全地址连接";
    return;
  }
  const attempt = active = new AbortController();
  const epoch = ++generation;
  const credentials = {id,entry,password:password.value,viewOnly:byId("view").checked};
  password.value = message.textContent = "";
  mask(false);
  home.hidden = true;
  panel.hidden = false;
  function show(title, hint = "", admitted = false, action) {
    if (active !== attempt) return;
    byId("state").textContent = title;
    byId("hint").textContent = hint;
    veil.hidden = !hint;
    exit.textContent = admitted ? "断开" : action?.stop ? "停止等待" : "取消";
    if (admitted && !history.state?.odeskConnected) history.replaceState({odeskConnected:true},"");
    wake.hidden = !action?.run;
    wake.onclick = action?.run ?? null;
  }
  show("正在连接","正在验证设备");
  exit.focus();
  try {
    const {connect} = await import("./session.mjs");
    if (active === attempt) await connect(credentials,attempt.signal,show,
      text => { if (active === attempt) finish(text); },
      text => { if (!active && generation === epoch) message.textContent = text; });
  } catch {
    if (active === attempt) finish("连接未完成，请检查设备和网络后重试");
  } finally { credentials.password = ""; }
};
performance.mark("odesk-form-ready");
