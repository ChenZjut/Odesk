const byId = id => document.getElementById(id);
const home = byId("home"), panel = byId("session"), form = byId("connect");
const device = byId("device"), password = byId("password"), reveal = byId("reveal");
const message = byId("message"), exit = byId("exit"), veil = byId("veil");
let active;

function mask(visible) {
  password.type = visible ? "text" : "password";
  reveal.setAttribute("aria-pressed",String(visible));
  reveal.setAttribute("aria-label",visible ? "隐藏密码" : "显示密码");
}
reveal.onclick = () => mask(password.type === "password");
byId("submit").disabled = false;

function finish(text, leaving = false) {
  if (!active) return;
  const old = active;
  active = null;
  old.abort(leaving ? "pagehide" : "exit");
  panel.hidden = true;
  home.hidden = false;
  message.textContent = text;
  if (!leaving) password.focus({preventScroll:true});
}
exit.onclick = () => finish(exit.textContent === "取消" ? "已取消连接" : "已断开连接");
window.addEventListener("pagehide",() => {
  password.value = "";
  mask(false);
  finish("已断开连接",true);
});
form.onsubmit = async event => {
  event.preventDefault();
  if (active) return;
  const id = device.value.replace(/\s/g,"");
  if (!/^\d{9}$/.test(id) || !/^\d{6}$/.test(password.value)) {
    message.textContent = "请输入 9 位设备 ID 和 6 位临时密码";
    (!/^\d{9}$/.test(id) ? device : password).focus();
    return;
  }
  if (!window.isSecureContext || !window.RTCPeerConnection || !window.crypto?.subtle ||
      !HTMLVideoElement.prototype.requestVideoFrameCallback) {
    message.textContent = "请使用支持视频通话的新版浏览器，通过安全地址连接";
    return;
  }
  const attempt = active = new AbortController();
  const credentials = {id,password:password.value,viewOnly:byId("view").checked};
  password.value = message.textContent = "";
  mask(false);
  home.hidden = true;
  panel.hidden = false;
  function show(title, hint = "", admitted = false) {
    if (active !== attempt) return;
    byId("state").textContent = title;
    byId("hint").textContent = hint;
    veil.hidden = !hint;
    exit.textContent = admitted ? "断开" : "取消";
  }
  show("正在连接","正在验证设备");
  exit.focus();
  try {
    const {connect} = await import("./session.mjs");
    if (active === attempt) await connect(credentials,attempt.signal,show,
      text => { if (active === attempt) finish(text); });
  } catch {
    if (active === attempt) finish("连接未完成，请检查设备和网络后重试");
  } finally { credentials.password = ""; }
};
performance.mark("odesk-form-ready");
