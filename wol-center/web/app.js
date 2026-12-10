// Odesk 远程唤醒页面：直接调用同源 wol-center 接口，无构建依赖。
const state = {
  targets: [],
  relays: [],
};

const listEl = document.querySelector("#target-list");
const emptyEl = document.querySelector("#empty");
const countEl = document.querySelector("#count");
const chipEl = document.querySelector("#relay-chip");
const bannerEl = document.querySelector("#banner");
const formEl = document.querySelector("#add-form");
const formMsgEl = document.querySelector("#form-msg");
const REFRESH_MS = 5000;

let formMsgTimer = 0;

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  let payload = {};
  try {
    payload = await response.json();
  } catch {
    payload = {};
  }
  if (!response.ok || payload.ok === false) {
    throw new Error(payload.error || `请求失败（${response.status}）`);
  }
  return payload;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function timeAgo(value) {
  if (!value) return "—";
  const at = new Date(value).getTime();
  if (!Number.isFinite(at)) return "—";
  const diff = Date.now() - at;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return new Date(at).toLocaleString("zh-CN");
}

function setFormMessage(text, tone) {
  formMsgEl.textContent = text;
  if (tone) {
    formMsgEl.dataset.tone = tone;
  } else {
    delete formMsgEl.dataset.tone;
  }
  window.clearTimeout(formMsgTimer);
  if (text) {
    formMsgTimer = window.setTimeout(() => setFormMessage(""), 4000);
  }
}

function showBanner(text) {
  bannerEl.textContent = text;
  bannerEl.hidden = false;
}

function hideBanner() {
  bannerEl.hidden = true;
}

function renderRelayChip() {
  const online = state.relays.filter((relay) => relay.online);
  if (state.relays.length === 0) {
    chipEl.dataset.state = "offline";
    chipEl.textContent = "中继未连接";
    return;
  }
  if (online.length > 0) {
    chipEl.dataset.state = "online";
    chipEl.textContent = `中继在线 · ${online.map((relay) => relay.id).join("、")}`;
    return;
  }
  const latest = state.relays
    .slice()
    .sort((a, b) => new Date(b.last_seen) - new Date(a.last_seen))[0];
  chipEl.dataset.state = "offline";
  chipEl.textContent = latest
    ? `中继离线 · 最后心跳 ${timeAgo(latest.last_seen)}`
    : "中继未连接";
}

function targetState(target) {
  if (target.online) return "online";
  if (target.waking) return "waking";
  return "offline";
}

function renderTargets() {
  listEl.replaceChildren();
  emptyEl.hidden = state.targets.length > 0;
  countEl.textContent = state.targets.length ? `${state.targets.length} 台` : "";

  for (const target of state.targets) {
    const card = el("article", "target");
    card.dataset.state = targetState(target);

    const dot = el("span", "dot");
    dot.setAttribute("aria-hidden", "true");

    const main = el("div", "target-main");
    main.append(el("strong", null, target.name || target.ip));
    const mac = target.mac || "MAC 待学习";
    main.append(el("span", null, `${target.ip} · ${mac}`));

    const status = el("div", "target-status");
    if (target.online) {
      status.append(el("div", null, "在线"));
    } else if (target.waking) {
      status.append(el("div", null, "唤醒中"));
    } else {
      status.append(el("div", null, "离线"));
    }
    status.append(
      el("div", "muted", target.last_wake_at ? `唤醒 ${timeAgo(target.last_wake_at)}` : "尚未唤醒"),
    );

    const actions = el("div", "target-actions");
    const wakeButton = el("button", "btn-wake", target.waking ? "唤醒中" : "唤醒");
    wakeButton.type = "button";
    wakeButton.disabled = Boolean(target.waking);
    wakeButton.addEventListener("click", () => wakeTarget(target));

    const removeButton = el("button", "btn-remove", "×");
    removeButton.type = "button";
    removeButton.title = "移除设备";
    removeButton.setAttribute("aria-label", `移除 ${target.name}`);
    removeButton.addEventListener("click", () => removeTarget(target));

    actions.append(wakeButton, removeButton);
    card.append(dot, main, status, actions);
    listEl.append(card);
  }
}

async function refresh() {
  try {
    const payload = await api("/api/wake/targets");
    state.targets = payload.targets || [];
    state.relays = payload.relays || [];
    renderTargets();
    renderRelayChip();
    hideBanner();
  } catch (error) {
    showBanner(`无法连接唤醒服务：${error.message}`);
  }
}

async function wakeTarget(target) {
  try {
    await api(`/api/wake/targets/${target.id}/wake`, { method: "POST" });
    setFormMessage(`已下发唤醒指令：${target.name}`, "ok");
    await refresh();
  } catch (error) {
    showBanner(`唤醒失败：${error.message}`);
  }
}

async function removeTarget(target) {
  if (!window.confirm(`确定移除「${target.name || target.ip}」？`)) return;
  try {
    await api(`/api/wake/targets/${target.id}`, { method: "DELETE" });
    await refresh();
  } catch (error) {
    showBanner(`移除失败：${error.message}`);
  }
}

formEl.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(formEl);
  const body = {
    name: (data.get("name") || "").toString().trim(),
    ip: (data.get("ip") || "").toString().trim(),
    mac: (data.get("mac") || "").toString().trim(),
    relay_id: (data.get("relay_id") || "").toString().trim(),
  };
  if (!body.ip) {
    setFormMessage("请填写 IP 地址", "error");
    return;
  }
  try {
    await api("/api/wake/targets", {
      method: "POST",
      body: JSON.stringify(body),
    });
    formEl.reset();
    setFormMessage("已添加", "ok");
    await refresh();
  } catch (error) {
    setFormMessage(error.message, "error");
  }
});

// 页面隐藏时暂停轮询，回到前台立即刷新一次。
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});

refresh();
window.setInterval(() => {
  if (!document.hidden) refresh();
}, REFRESH_MS);
