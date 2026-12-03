# Odesk × CrossDesk 合并交接说明

> 用途：带到另一台电脑，作为 agent 的分析输入。
> 生成时间：2026-12-02
> 本机参考源码：`D:\Code\Odesk\reference\`（crossdesk / crossdesk-server / crossdesk-web-client / minirtc）

---

## 1. 背景与目标

- 产品名：Odesk（远程桌面）。
- 现状：已完成一版自研，release 在 `D:\software\Odesk-win-x64-portable-0.1.0`，但功能与成熟开源项目 CrossDesk 对不齐，维护混乱。
- 已确认的决策：
  1. **以 CrossDesk 为底座**（客户端 + 信令服务端 + Web 客户端）。
  2. **保留 Odesk 的四项资产**：桌面 UI 与品牌、React Web 控制台、自研服务端与后台、WebView2 会话方案。
  3. 客户端按 GPL-3.0 开源发布（已接受）。
- 待确认：WebView2 是“产品必须用它显示远程画面”，还是“历史实现，可改原生渲染”。这决定走 A 还是 B 路线（见第 7 节）。

---

## 2. 已从 Odesk release 验证的事实

产物目录：`D:\software\Odesk-win-x64-portable-0.1.0`

| 观察 | 结论 |
|---|---|
| `Odesk.exe` 9.45 MB + `slint_cpp.dll` 14.9 MB | 桌面端为 Slint C++，与 CrossDesk 同一 UI 框架 |
| 二进制含 `libdatachannel`、`OpenH264`、`NVENC`、Opus | 数据面是标准 WebRTC，硬件 H.264 + Opus |
| `config.ini` 指向 `wss://<公网IP>:9099` | 自有信令服务，同端口托管 Web |
| `web/assets/index-*.js` 304 KB，含 React/useState/RTCPeerConnection/WebSocket/ICE | Web 控制端是 React + Vite + WebRTC |
| `data/device_key.json` 字段：`private_key` / `public_key` / `version` | 设备身份用非对称密钥，思路与 CrossDesk 接近 |
| `data/credentials.json` 明文保存 6 位密码 | **安全风险**，开源/外发前必须改 |
| `data/webview2/EBWebView` | 会话容器使用了 WebView2 |
| release 内含 `data/`（私钥、日志、凭据） | 发布包不应包含用户态数据 |

### 关键性能证据（`data/odesk.log`）

```
2560x1440, kbps=4000, 实际 fps 6~26, backlog_peak 216~860ms, drop 0~15
encode 15.7ms, capture 6~11ms
```

判断：发送端缺少 pacing/BWE，采集-编码队列堆积。libdatachannel 只提供 WebRTC 传输，不提供拥塞控制策略、自适应码率、FEC；MiniRTC 这些是现成的。这是选择 CrossDesk 数据面的主要依据。

---

## 3. CrossDesk 侧的关键事实（已在本机核实）

| 组件 | 规模 | 技术栈 | 许可证 |
|---|---|---|---|
| crossdesk 客户端 | 桌面端约 146k 行 + libs 7.9k | C++17 / Xmake / Slint | GPL-3.0-only |
| minirtc（子模块） | 约 73k 行 | libnice / libsrtp / openh264 / aom / dav1d / libyuv / openfec | LGPL-3.0 |
| crossdesk-server | 约 10.5k 行 | websocketpp + asio / SQLite / Coturn | LGPL-3.0 |
| crossdesk-web-client | 约 8.5k 行 | 原生 HTML/JS + WebRTC | LGPL-3.0 |

连接架构见 `crossdesk/docs/connection-architecture.md`：
- ID 模式：双方 WSS 登录 → Join → offer/answer → ICE → P2P 或 TURN。
- IP 直连：控制端直连被控端 WSS（默认 52888）→ HostOnly ICE，不依赖中心服务。

---

## 4. 目标架构

```
┌──────────── Odesk 品牌层（保留） ────────────┐
│ 桌面 Slint UI/主题/文案   React Web 控制台    │
│                           运营后台（账号/计费/审计）│
└──────────┬──────────────────────────┬────────┘
           │ 合并 UI                   │ HTTP/API
┌──────────▼──────────────────────────▼────────┐
│           CrossDesk 内核（上游）              │
│ apps/desktop 平台层：采集/输入/音频/服务/更新  │
│ MiniRTC：ICE/DTLS/SRTP/BWE/FEC/多编码器       │
│ crossdesk-server：信令/身份/在线/TURN/后台    │
└───────────────────────────────────────────────┘
```

### 服务端必须拆成两层

| 能力 | 归属 |
|---|---|
| 设备 ID/密码、登录挑战、在线状态 | CrossDesk Server |
| WSS 信令、SDP/ICE 转发、临时 TURN 凭据 | CrossDesk Server |
| 账号、组织、设备归属、计费、审计、告警 | Odesk 自研后台（保留） |
| 静态 Web 托管 | Odesk 后台或 Nginx（保留） |

对接方式（不改协议）：
1. 客户端登录成功回调里上报设备身份：`crossdesk/apps/desktop/src/gui/runtime/peer_event_handler.cpp` 第 262–310 行（`MiniRtcSignalConnected` 分支），以及 `device_login.cpp` 的注册流程。新增 `POST /devices/bind`，带 `device_id`、公钥指纹、版本。
2. 自研后台维护 `device_id ↔ 账号/组织` 映射，做授权、审计、计费。
3. 将来需要 SSO/一次性凭据，再最小 fork `crossdesk-server/src/signal_negotiation.cpp` 的 Join 校验（LGPL 允许，改过的库开源）。

**不要做**：把自研服务端改成兼容 CrossDesk 协议。挑战签名、ICE 下发、会话恢复、限流都要对齐，等于重写那 10.5k 行，且每次上游升级都要追。

---

## 5. 四项资产的落点

| 资产 | 落点 | 关键动作 |
|---|---|---|
| 桌面 UI 与品牌 | 合并进上游客户端 | 两边都是 Slint；先换主窗口/会话窗口/设置三块 |
| React Web 控制台 | 换上游 Web 的 UI，不换协议 | 信令适配照 `crossdesk-web-client/web_client.js` 的 `parseSignalingMessage` / `sendSignaling` / `receiveRemoteIceCandidate` / `applyDynamicTurnCredentials` |
| 自研服务端与后台 | 降级为业务服务 | 按第 4 节拆两层 |
| WebView2 会话方案 | 只保留为内嵌 Web 控制台/浏览器模式 | 主视频路径改用 Slint + MiniRTC 原生渲染 |

### WebView2 的边界

- 原生会话：MiniRTC → Slint 直接渲染（H.264/H.265/AV1，低延迟）。
- WebView2：内嵌 React 控制台、帮助页或“浏览器模式”入口，不承载主画面。
- 如果产品必须用 WebView2 显示远程画面，就等于保留旧 libdatachannel 路径，与“CrossDesk 做底座”冲突，需改走“以 Odesk 为底座、移植上游功能”的路线。

---

## 6. 合并顺序

1. 定基线：上游锁 release tag，建 `odesk-next`；Odesk 0.1 冻结，只修阻塞问题。
2. Branding 基线：只改品牌/图标/默认服务器/更新公钥。验收：上游全功能可用（文件、剪贴板、多屏、DeskHub、服务、更新）。
3. 桌面 UI 移植：Slint 组件逐个换，底层继续调上游 runtime。
4. Web 协议适配：React 保留设计，信令与 DataChannel 消息对齐上游；上游 Web 先兜底。
5. 后台拆分：设备上报、账号绑定、审计先接上。
6. WebView2 收口：只留内嵌控制台场景。
7. 上游同步：业务改动隔离在 `odesk/` 目录 + 少量 hook，按 tag rebase。

---

## 7. 换皮点（CrossDesk 客户端，相对仓库路径）

| 位置 | 改什么 |
|---|---|
| `apps/desktop/src/config_center/config_center.h` 第 179–181 行 | 默认信令 `api.crossdesk.cn:9099` |
| `apps/desktop/src/version_checker/version_checker.cpp` 第 110–158 行 | 版本检查地址与下载页 |
| `apps/desktop/src/updater/update_core.cpp` 第 25–150 行 | 下载源、`CROSSDESK_UPDATE_PUBLIC_KEY` |
| `apps/desktop/src/gui/ui/main_window.slint` 第 4032 行 | 官网链接 |
| `apps/desktop/src/gui/ui/about_panel.slint` 第 218 行 | 关于页链接 |
| `localization/catalog.json` | 产品名与文案（约 397 处含 CrossDesk） |
| `apps/desktop/resources/{windows,macos,linux}/` | 图标、manifest、rc、desktop 文件 |
| `apps/desktop/xmake/targets.lua`、`apps/desktop/scripts/{windows,macos}/` | 产物名、安装目录、Bundle ID、签名 |
| `crossdesk-server/docker/generate_certs.sh`、`.env.example`、`src/admin/web/` | 证书 CN、镜像名、后台标题/logo |
| `crossdesk-web-client/index.html`、`manifest.json`、`CNAME` | 标题、图标、WSS 配置 |

换皮脚本只改白名单文件，跳过 `deps/thirdparty` 和协议字符串，不要全局替换 `crossdesk`。

---

## 8. 风险清单

1. 编解码专利：H.265 商用需授权；OpenH264 的 Cisco 豁免只覆盖官方二进制；开源项目建议默认 AV1/H.264 并说明。
2. `usbmmidd_v2` 虚拟显示器驱动带广告页/商业版条款，商用需替换。
3. 上游是单作者项目，分支名混乱（`mcp`/`cli`），提交频繁；务必锁 tag。
4. 平台缺口：Linux Wayland 不支持采集；移动端不能当被控端。
5. 安全：Odesk 当前 `credentials.json` 明文密码；CrossDesk 的 IP 直连只有 6 位密码，公网暴露需自加限流与证书管理。
6. 商标：不能沿用 CrossDesk 名称与 logo，GPL 要求保留版权声明。

---

## 9. 到另一台电脑后的准备

### 9.1 需要带过去的东西

- 本文件 `ODESK-HANDOFF.md`。
- Odesk 源码（在另一台电脑上，需提供路径）。
- **不要**带 `credentials.json`、`device_key.json`、日志、含明文密码的配置。

### 9.2 重新拉取参考源码（不必拷贝整目录）

```powershell
cd D:\Code\Odesk
git clone --depth 1 https://github.com/kunkundi/crossdesk.git reference/crossdesk
git clone --depth 1 https://github.com/kunkundi/crossdesk-server.git reference/crossdesk-server
git clone --depth 1 https://github.com/kunkundi/crossdesk-web-client.git reference/crossdesk-web-client
```

`minirtc` 子模块若网络失败，用压缩包：

```powershell
curl.exe -L -o reference/minirtc.zip https://codeload.github.com/kunkundi/minirtc/zip/refs/heads/mcp
Expand-Archive reference/minirtc.zip -DestinationPath reference/minirtc -Force
# 再把 reference/minirtc/minirtc-mcp 的内容放到 reference/crossdesk/deps/submodules/minirtc
```

### 9.3 工具链

- Visual Studio 2022（Desktop C++ + Clang）
- Xmake ≥ 3.1.1（CMake 3.x、Rust 1.92、Slint 由 Xmake 首次构建自动拉取）
- 构建命令：

```powershell
cd reference/crossdesk
xmake f -c -p windows -a x64 -m release --CROSSDESK_VERSION=1.7.8 --USE_CUDA=false -y
xmake b -vy crossdesk
```

---

## 10. 给另一台电脑 agent 的启动指令（直接复制）

```text
你在 Windows 上协助我做 Odesk 远程桌面项目的代码合并分析。先读 D:\Code\Odesk\ODESK-HANDOFF.md，
它是上一轮分析的结论，不要重新论证路线，直接在此基础上工作。

背景：
- Odesk 是自研远程桌面，源码在本机（请先定位并确认路径），已有 0.1.0 release。
- 已决定以 CrossDesk（GPL-3.0 客户端 + LGPL 服务端/Web/MiniRTC）为底座。
- 必须保留 Odesk 的：桌面 Slint UI 与品牌、React Web 控制台、自研服务端与运营后台、WebView2 会话方案（仅内嵌控制台，不承载主视频）。
- 服务端要拆成“信令交给 CrossDesk Server / 业务留在 Odesk 后台”。

请按顺序产出，不要改代码：
1. 盘点 Odesk 源码：目录结构、构建系统、模块清单、代码行数、依赖，以及 UI/服务端/Web 三部分的入口文件。
2. 做一张“Odesk 模块 → CrossDesk 对应模块”的映射表，标注：可直接替换 / 需要移植 / 保留 / 废弃。
3. 列出把 Odesk 桌面 UI 合并到 CrossDesk 客户端的具体文件清单和冲突点（两边都用 Slint）。
4. 列出 React Web 控制台接 CrossDesk 协议需要改的文件与消息类型（参考 crossdesk-web-client/web_client.js）。
5. 列出服务端拆分方案：哪些接口保留、哪些下线、设备绑定接口怎么加（客户端回调位置见 handoff 第 4 节）。
6. 给出第一批可执行的改动清单（按依赖排序），每项写清文件路径和验收标准。
7. 单独回答：WebView2 只做内嵌控制台是否可行，有哪些替代点。

输出用中文，结论先行，所有结论必须带文件路径和行号依据。不要输出泛泛而谈的建议。
```

---

## 11. 待确认

- Odesk 源码路径（另一台电脑上）。
- WebView2 是否必须承载远程画面。
- 自研服务端使用什么语言/框架（影响业务后台保留方式）。
