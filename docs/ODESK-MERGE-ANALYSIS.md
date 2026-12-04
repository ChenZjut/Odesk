# Odesk × CrossDesk 合并分析

> 交付对象：`ODESK-HANDOFF.md` 第 10 节启动指令的 7 项产出。
> 生成时间：2026-12-03
> 分析范围（只读，未改任何代码）：
> - Odesk 源码：`D:\code\remote-desktop`
> - CrossDesk 基线：`D:\code\remote-desktop\.work\crossdesk`、`.work\crossdesk-server`、`.work\crossdesk-web-client`
> 行号以当前工作区文件为准。仓库相对路径均以各自仓库根为起点。

---

## 0. 工作约束

### 0.1 项目定位

**以 CrossDesk 为骨架和引擎，Odesk 为外壳和业务。**

- 新仓库从 CrossDesk HEAD 初始化，不继承 Odesk 的架构、协议和构建方式。
- Odesk 源码只作为“移植素材库”，不作为实现参考。
- 冲突时一律以 CrossDesk 为准（handoff 第 6 节）。

### 0.2 单一事实源

| 场景 | 允许读取 |
|---|---|
| 默认 | 只读 CrossDesk（`.work/crossdesk`、`.work/crossdesk-server`、`.work/crossdesk-web-client`） |
| 移植 UI | 只读 `app.slint`、`main_ui.cpp/.h`、`localization.h` |
| 移植业务 | 只读 `pair_reporter.*`、`recent_connections.*`、`wall_store.*`、`trust_root.*` |
| 浏览器模式 | 只读 `remote_window.cpp`（仅作为 WebView2 容器参考） |
| React 控制台 | 只读 `apps/web-client/src/*`（仅 UI 层） |
| 其他一切 | **不允许**拿 Odesk 实现去反推、修改 CrossDesk 的协议、目录、构建 |

### 0.3 执行规则

1. 一次任务只允许一个主参考源；如必须跨源，动手前说明“读哪几个 Odesk 文件、为什么”。
2. 禁止因为“Odesk 是这么写的”而修改 CrossDesk 的协议、端口、目录或构建脚本。
3. 禁止把 Odesk v1 协议作为兼容分支长期保留；迁移即删除。
4. 禁止同时推进 Odesk P3/P4 与 CrossDesk 迁移（见 1.5）。

---

## 结论先行

1. **当前 Odesk HEAD 不是可端到端运行的基线**。服务端已迁到 CrossDesk v2 扁平协议（`{"type":"login",...}`），但 agent 仍在等 `login_result`、Web 仍发 `{type,v,client}`。仓库处在 P1 完成、P3/P4 未完成的中间态。
   - 证据：`apps/server/src/signaling_server.cpp:578-640`、`:1517-1592`；`apps/desktop-win/agent/core/src/agent.cpp:1007-1017`；`apps/web-client/src/remoteSession.ts:204-208`；`docs/08-功能对齐与复现计划.md:5-10`。
2. **Odesk 服务端已经“长得像” CrossDesk 服务端**：Argon2id、`crossdesk.device-login.v1` 签名域、`join_transmission`、`session_ticket`、`presence`、SQLite 设备库都已存在。真正缺的是 admin、公告、重连凭据、凭据工作队列，以及它独占的配对 API + 静态托管。
3. **Odesk 代码量远小于 handoff 的估算**：可编译源码约 4.1 万行（agent 1.6 万 / core 5.9k / server 9.5k / web 5.1k / protocol 4.9k），不是“10.5k 行服务端 + 146k 客户端”的规模。
4. **WebView2 目前承载的是主画面，不是“内嵌控制台”**：远程会话窗口就是 WebView2 加载 `odesk.local/index.html`，由 Web 页做 WebRTC（`remote_window.cpp:28-31`、`:150-265`、`:455-495`）。因此 handoff 第 5 节“WebView2 只保留为内嵌控制台”是**目标态**，当前实现必须替换。
5. **handoff 的“自研运营后台（账号/计费/审计）”在代码里不存在**。`apps/server` 只有信令 + 配对 + 静态托管，没有任何 admin/账号/计费代码。
6. 两边 Slint 都是 **1.17.1**，UI 合并在技术上可行；冲突点集中在窗口根组件、i18n 体系、会话窗口（WebView2 vs Slint `StreamWindow`）三处。
7. **路线已定：以 CrossDesk 为底座重构，Odesk 只提供产品层**（UI/品牌/React 控制台/配对/U 盘/证书）。因此**停止继续补 Odesk 的 P3/P4**，那部分工作会被直接替换。
8. **域名不是技术必需**：在线模式建议真域名 + Let's Encrypt；离线/U 盘模式保留自签 + 点击信任（见第 9 节）。

---

## 1. Odesk 源码盘点

### 1.1 目录与构建

| 层 | 路径 | 构建入口 |
|---|---|---|
| 工作区 | `D:\code\remote-desktop` | `xmake.lua:1-27`，C++20，MSVC v143 |
| 信令/业务服务端 | `apps/server` | `apps/server/xmake.lua`，target `odesk_signaling` |
| Web 控制端 | `apps/web-client` | Vite + React 19 + Tailwind（`package.json`、`vite.config.ts`） |
| Windows 被控端 | `apps/desktop-win/agent` | target `odesk_agent_tray` → `Odesk.exe`（`agent/shell/windows/xmake.lua:8-24`） |
| 跨端基础层 | `apps/desktop-win/core` | transport / codec / capture / audio / input / clipboard / privacy / display / files / directlink，各自 `xmake.lua` |
| 协议 | `shared/protocol` | v1（`deprecated/`）+ v2（`v2/`），纯 C++ |
| 调试 | `apps/desktop-win/tools/probe` | target `odesk_probe` |

依赖清单（`agent/shell/windows/xmake.lua:1-6`）：

- `libdatachannel`（media + websocket）
- `openh264`
- `nlohmann_json`
- `libopus 1.5.1`
- `slint 1.17.1`
- `openssl3`
- 服务端另有 `argon2`、`sqlite3`
- 客户端静态链接 `WebView2LoaderStatic`（同文件 18-21 行）

### 1.2 规模（含测试，不含 third_party / dist / node_modules）

| 模块 | 行数 | 最大文件 |
|---|---:|---|
| agent（会话 + Slint UI + Win32 壳） | 16,059 | `agent.cpp` 2,945；`main.cpp` 2,867；`app.slint` 5,037 |
| core（采集/编码/传输/输入/音频/文件） | 5,854 | `screen_capture_win.cpp`、`media_foundation_encoder.cpp` |
| server | 9,518 | `signaling_server.cpp` 2,844；`server_config.cpp`；`certificate_bootstrap.cpp` |
| web-client | 5,066 | `SessionView.tsx` 1,449；`remoteSession.ts` 1,133 |
| protocol v1 + v2 | 4,894 | `wire_v2_test.cpp`；`signaling.cpp`(v1) |
| **合计** | **~41,400** | |

> 计数方法：逐文件 `Get-Content | .Count`。不要用 `Measure-Object -Line`，它会漏算无末尾换行的行（例如 `main.cpp` 会少报约 200 行）。

### 1.3 三个入口

- **桌面 UI 入口**：`wWinMain` 在 `agent/shell/windows/src/main.cpp:2709`；单实例互斥 `:2761`；根证书信任 `:2794`。
  - Slint 主窗口根组件 `AppWindow` 在 `agent/shell/slint/ui/app.slint:981`，桌面墙 `DeskWallWindow` 在 `:3668`。
  - C++ 绑定在 `agent/shell/slint/src/main_ui.cpp:113-291`；状态结构在 `main_ui.h:54-114`。
- **会话 / agent 入口**：`Agent::Impl::Start` 在 `agent/core/src/agent.cpp:390`；登录报文 `BuildLogin` `:555`；消息分发 `OnMessage` `:1007`；会话请求 `:1175`；控制通道 `:1482`；采集循环 `:2362`；编码/发送 `:2450`。
- **服务端入口**：`apps/server/src/main.cpp:37-100` → `SignalingServer::Start/Run`；配置 `apps/server/server.ini:1-11`（端口 9099、`web_root=web`、`data_dir=data`）。
- **Web 入口**：`apps/web-client/src/main.tsx:11-15` → `App.tsx`；连接编排 `App.tsx:134-257`；协议与媒体 `remoteSession.ts:145-176`；会话 UI `SessionView.tsx:1026-1223`。

### 1.4 当前运行链路与断点

设计链路（`docs/00-项目状态.md:33-45`）：

```text
被控端 Odesk.exe
  → WSS 9099 登录
  → 服务端身份校验 / 限流 / 会话占用
  → 控制端浏览器（或 WebView2 会话窗口）建立 WebRTC
  → 媒体 P2P 直连，失败走 TURN
```

实际断点（静态审计）：

| 断点 | 证据 | 影响 |
|---|---|---|
| 服务端只接受 v2 扁平登录；带 `v` 字段直接 1008 关闭 | `signaling_server.cpp:578-588` | 当前 Web 的 `login{v:1,...}` 被拒 |
| 服务端登录成功回 `type:"login"` | `signaling_server.cpp:1580-1590` | agent 只处理 `"login_result"`（`agent.cpp:1017`），收不到 |
| agent 仍发 `client` 字段，服务端只读 `client_info` | `agent.cpp:571-573`；`signaling_server.cpp:1617-1619` | 平台信息丢失（非阻断） |
| agent 仍用 `session_request/accept/reject` | `agent.cpp:1175`、`wire/deprecated/signaling.h:26-49` | 与 v2 `join_transmission` 不兼容 |
| Web 仍用 `control/motion/file` + `{t:"..."}` | `remoteSession.ts:1080-1103`、`:276-480` | 与 `data-stream` + `RemoteAction` 不兼容 |

结论：**在动 CrossDesk 合并之前，必须先决定是“补齐 Odesk P3/P4”还是“直接以 CrossDesk 客户端为壳重写”**。两条路的工作量差异见第 6 节。

**路线已定：直接以 CrossDesk 为壳重写。因此 Odesk 的 P3/P4 不再继续投入**——继续补等于把即将被替换的客户端再改一遍。

### 1.5 基线复现清单

你此前已在本机跑通过 CrossDesk（同机服务端 + 被控端，其他电脑控制）。这是本次重构的“已知可用基线”，但必须落成可复现记录，否则新基线起不来时无法区分代码问题与环境问题。B0 阶段需补齐：

| # | 项 | 记录内容 | 验收 |
|---|---|---|---|
| 1 | 代码版本 | 三个仓库的确切 commit / tag（不是“最新”） | `git rev-parse HEAD` 可对照 |
| 2 | 启动顺序 | server / coturn / web / 客户端 的命令与顺序 | 按记录可从空环境重放 |
| 3 | 端口与防火墙 | 9090/9099、3478/5349、UDP 中继段 | 外部电脑可连 |
| 4 | 证书 | 当时用自签还是真证书、如何信任 | WebView2 与浏览器均无警告 |
| 5 | TURN | `COTURN_PUBLIC_HOST`、`COTURN_AUTH_SECRET`、`COTURN_PORT` | 强制走 TURN 时能出画面 |
| 6 | 运行环境 | Windows 版本、客户端版本、显卡/编码器 | 记录可复现的失败模式 |

> `.work` 下是“最新克隆”，不一定等于当时跑通的版本。B0 的第一步是**复现那次成功**，再在其上开新分支。

---

## 2. Odesk 模块 → CrossDesk 映射

标注口径：**直接替换** = 用上游实现顶掉；**需移植** = 保留 Odesk 代码/设计并适配；**保留** = 作为 Odesk 差异化能力留下；**废弃** = 迁移完成后删除。

| # | Odesk 模块（证据） | CrossDesk 对应 | 结论 |
|---|---|---|---|
| 1 | `core/transport`（libdatachannel，`session.cpp:196-203`） | MiniRTC + `rd_*` 传输 | **废弃**（保留 directlink 思路，不保留实现） |
| 2 | `core/capture/platform/windows/*`（DXGI/WGC/GDI） | `platform/windows/screen_capturer/*` | **需移植**：可作为采集后端补充，优先用上游（WGC + 安全桌面） |
| 3 | `core/codec`（Media Foundation H.264 + OpenH264） | MiniRTC 编码器（openh264 / aom / dav1d） | **废弃**，改用 MiniRTC |
| 4 | `core/audio`（WASAPI loopback + Opus） | `speaker_capturer` + MiniRTC 音频 | **需移植**：对照上游 `speaker_capturer_wasapi.cpp` |
| 5 | `core/input`（扫描码/Unicode 注入） | `device_controller` + `windows_input_injector` | **需移植**：合并注入实现，消息改 `RemoteAction.type` |
| 6 | `core/clipboard`（文本） | `clipboard_controller` + `clipboard` 流 | **废弃**协议，保留平台读写函数 |
| 7 | `core/privacy`（`WDA_EXCLUDEFROMCAPTURE`） | `privacy_runtime` + 覆盖层/输入阻断 | **需移植**：上游实现更完整，Odesk 仅作参考 |
| 8 | `core/display`（多屏枚举/切换） | `display_resolution_*` + `display_id` | **需移植** |
| 9 | `core/files`（目录/上传下载） | `file_transfer_manager` + `JNTM/JNTC` | **废弃**协议，保留文件系统工具 |
| 10 | `core/directlink`（TCP 8090，未接入） | LAN/IP 直连（`lan_*`） | **保留**为迁移基础，最终并入上游 LAN |
| 11 | `agent/core`（会话编排/登录/恢复） | `gui/runtime/connection_runtime` + `peer_event_handler` | **废弃**，只保留业务经验（改密 pending、配对上报） |
| 12 | `agent/shell/slint`（`app.slint` 5k 行 + `main_ui.cpp`） | `gui/ui/main_window.slint` + `gui_application.cpp` | **保留设计、需移植**（见第 3 节） |
| 13 | `agent/shell/windows`（Win32 壳/托盘/服务/WebView2） | `platform/windows/*` + `service_host` | **保留品牌层、需移植**；WebView2 会话窗口**废弃** |
| 14 | `apps/web-client`（React 19 控制台） | `crossdesk-web-client`（原生 JS） | **保留 UI、需移植协议**（见第 4 节） |
| 15 | `apps/server/src/signaling_server.cpp` | `crossdesk-server/src/*` | **废弃**信令部分；HTTP 配对/静态托管**需移植** |
| 16 | `/api/pair/report`、`/api/pair/resolve`、`/api/session/verify` | 无对应（CrossDesk 无配对码模型） | **需产品决策**：按 handoff 第 4 节保留为业务层 |
| 17 | `shared/protocol` v1/v2 | `libs/wire`（`remote_action.h`、`stream_names.h`） | **废弃** v1；v2 仅作迁移参照，最终以 `libs/wire` 为准 |
| 18 | 证书自签 + 自动信任根证书 | `docker/generate_certs.sh` + 客户端导入 | **需移植**：便携 U 盘体验依赖自动信任 |
| 19 | 测试（`wire_v2_test.cpp`、`apps/server/tests/*.py`） | 上游 `tests/` | **保留**契约测试思路，重写用例 |
| 20 | 硬件码 / 按键 U 盘（`docs/01-硬件终端形态.md`） | 无 | **保留**为 Odesk 差异化能力 |

---

## 3. 桌面 UI 合并：文件清单与冲突点

### 3.1 要移植的 Odesk 文件

| 文件 | 作用 | 处理 |
|---|---|---|
| `agent/shell/slint/ui/app.slint`（5,037 行） | `AppWindow`（ID/IP/桌面墙三页签）、`DeskWallWindow`、设置/密码/更多菜单 | 拆成 CrossDesk `main_window` 的子组件 + 新 `odesk_*` 组件文件 |
| `agent/shell/slint/src/main_ui.cpp` / `main_ui.h` | 属性同步、34 个回调转发、`MainState` / `WallState` | 改为 `gui_application` 的 UI 适配层；状态结构保留 |
| `agent/shell/slint/src/localization.h`（1,427 行） | 11 种语言、`Tr(key, revision)` | 与上游 `localization/catalog.json`（933,916 B）+ `ui_localization.h` 合并，**二选一** |
| `agent/shell/windows/src/main.cpp`（2,867 行） | 托盘、单实例、便携目录、日志、根证书、更新检查 | 托盘/单实例/便携逻辑移植；窗口创建改由 `gui_application` 负责 |
| `recent_connections.*`、`wall_store.*`、`trust_root.*` | 最近连接 / 桌面墙 / 根证书 | 可直接移植为独立模块 |
| `odesk.rc`、`odesk.ico`、`version.h` | 品牌资源 | 换皮直接复用 |

### 3.2 冲突点（按严重度）

| # | 冲突 | 证据 | 处理 |
|---|---|---|---|
| C1 | **窗口根组件互斥**：Odesk `AppWindow` vs CrossDesk `MainWindow`，二者都是 `Window`，不能嵌套 | `app.slint:981`；`.work/crossdesk/apps/desktop/src/gui/ui/main_window.slint:404` | 保留 CrossDesk `MainWindow` 作宿主，把 Odesk 页面做成 `VerticalLayout`/`Rectangle` 子组件，不保留 Odesk 的 `Window` |
| C2 | **会话窗口路线冲突**：Odesk 远程画面是 WebView2 子窗口；CrossDesk 是 Slint `StreamWindow` + `slint_video_presenter` | `remote_window.cpp:455-495`；`.work/crossdesk/apps/desktop/src/gui/ui/stream_window.slint:373`；`gui_application.cpp:1054-1060` | 会话窗口必须换 Slint；WebView2 只能作为“浏览器模式”独立窗口，不能混进主 UI 树 |
| C3 | **i18n 双体系**：Odesk `Tr()` + `localization.h`；CrossDesk `catalog.json` + 生成头 | `localization.h`；`.work/crossdesk/localization/catalog.json`（933,916 B） | 统一到 CrossDesk catalog，Odesk 文案作为 `odesk.*` 命名空间导入 |
| C4 | **设计令牌/主题**：Odesk `Palette`/`ui_radius.slint` vs CrossDesk `common.slint`/`ui_surface.slint` | `app.slint` 顶部调色板；`common.slint` 23 KB | 把 Odesk 调色板映射为 CrossDesk 令牌，只保留品牌色差异 |
| C5 | **回调命名/签名不同**：Odesk `on_save_settings(string,bool,bool,int)`、`on_connect_remote(string)`；CrossDesk 由 `GuiApplication` 直接绑定 | `main_ui.cpp:145-175`；`gui_application.cpp:1501` | 保留 Odesk 回调语义，改在 `GuiApplication::InitializeUi` 里绑定 |
| C6 | **页面模型不同**：Odesk 用 `page: 0/1` 两页 + 独立 DesktopWall 窗口；CrossDesk 是 `gallery_mode` / 设备墙内嵌 | `app.slint:990`；`gui_application.cpp:1174-1175` | 先保留 Odesk 双页签，桌面墙作为 `gallery` 的第二种视图 |
| C7 | **托盘**：Odesk Win32 `Shell_NotifyIcon`；CrossDesk `win_tray.cpp` | `main.cpp:783` 起；`.work/crossdesk/apps/desktop/src/platform/windows/gui/tray/win_tray.cpp` | 用上游托盘，Odesk 菜单项映射过去（配对码/桌面墙入口） |
| C8 | **版本/更新**：Odesk `version.h` + HTTP 清单；CrossDesk `version_checker` + `updater` + 公钥 | `agent/shell/windows/src/version.h`；`.work/crossdesk/apps/desktop/src/updater/update_core.cpp` | 保留 Odesk 更新源，替换上游 URL 与公钥（handoff 第 7 节） |

### 3.3 建议顺序

1. **C1 + C5**：先让 Odesk 页面在 CrossDesk 主窗口中编译、显示。
2. **C3 + C4**：统一文案与视觉令牌。
3. **C2**：替换会话窗口，接 MiniRTC + Slint 渲染。
4. **C6 / C7 / C8**：随功能逐步收口。

---

## 4. React Web 控制台接 CrossDesk 协议

### 4.1 要改的文件

| 文件 | 现状 | 改法 |
|---|---|---|
| `apps/web-client/src/remoteSession.ts`（1,133 行） | v1 信令 + WebRTC + `control/motion/file` 通道 | **整体重写为协议适配层**：新增 `crossdeskSignaling.ts`，`RemoteSession` 只保留媒体/统计/UI 状态 |
| `apps/web-client/src/App.tsx` | 配对码 `/api/pair/resolve`、`session_request`、`session_resume` | 去掉预校验；登录改 `login{user_id:"web",...}`；连接改 `join_transmission` |
| `apps/web-client/src/SessionView.tsx`（1,449 行） | 菜单：画质/分辨率/剪贴板/文件/隐私/锁鼠标 | 消息体改 `RemoteAction.type 0–17`（含 `touch_frame`）；新增帧率 120/144 能力位 |
| `apps/web-client/src/FilePanel.tsx` | `dir_list` / `file_*` JSON 协商 + `ODFC` 16 KB | 改 `JNTM` 31 B + 64 KB、`JNTC` ack、`crossdesk-file-v1` |
| `apps/web-client/src/desktopBridge.ts` | `window.__ODESK_DESKTOP__` 注入 | 保留；WebView2 模式仅传 `server/target/password` |
| 剪贴板（内联在 `SessionView.tsx`） | `clipboard_set/update` JSON | 改 `web-clipboard` 二进制：16 B 头 + `kind 1–8` |
| `apps/web-client/src/scanCodes.ts` | US 扫描码表 | 保留，映射到 `keyboard{key_value,scan_code,extended,flag}` |

### 4.2 信令消息对照（必须逐条改）

| Odesk（现） | CrossDesk（目标） | 依据 |
|---|---|---|
| `login{v:1,client:{tag,version,platform}}` | `login{user_id:"web",session_resume_version:1,heartbeat_version:1,heartbeat_profile:"web",join_delivery_version:1}` | `.work/crossdesk-web-client/web_client.js:1269-1279` |
| `login_result` | `login{status:"success"|"fail",user_id,error_code,retry_after}` | `web_client.js:1135-1177` |
| `session_request{request_id,target_id,password}` | `join_transmission{transmission_id:"<id>@<pwd>",user_id,request_id}` | `.work/crossdesk-server/src/signal_negotiation.cpp:745-838` |
| `session_accept{request_id,session_id,host,resume_token}` | `user_join_transmission{transmission_id,user_id,status,delivery_id?}` + `join_delivery{request_id,status}` + `session_ticket{transmission_id,host_id,guest_id,token}` | `web_client.js:1178-1200`；`session_recovery.cpp:167` |
| `offer{session_id,sdp}` / `answer{session_id,sdp}` | `offer` / `answer{transmission_id,user_id,remote_user_id,sdp,ice?}` | `signal_negotiation.cpp:945-1050` |
| `ice{session_id,mid,index,candidate}` + `ice_end` | `new_candidate_mid{candidate,mid,ufrag?,sdpMLineIndex?}` | `web_client.js:1388-1414` |
| `session_resume` / `session_hold` / `_ok` / `_denied` | `session_report{transmission_id,guest_id,token,alive}` → `session_resumed` | `session_recovery.cpp:172-240` |
| `presence_subscribe` | `recent_connections_presence{user_id,devices[],subscribe}` → `presence` / `presence_update` | `signal_server.cpp:1717-1750` |
| `turn_credentials{ttl,ice_servers}` | 登录/offer 附 `ice{version,id,expires_at,servers[]}` + `turn_credentials` 刷新 | `web_client.js:793-819` |

### 4.3 DataChannel 对照

| Odesk label | CrossDesk label / protocol | 消息格式 |
|---|---|---|
| `control`（JSON `{t:"..."}`） | `data-stream` / `crossdesk-control-v1` | `{type:0..16,...}`，见 `control.js:2-20` |
| `motion` | `crossdesk-input-v1`（unordered，`maxRetransmits=0`） | 同上，附 `_input_epoch` / `_input_seq` |
| `file`（`ODFC`） | `file` + `file_feedback`，`crossdesk-file-v1` | `JNTM` 31 B / 64 KB、`JNTC` 28 B |
| 无 | `web-clipboard`（unordered） | 16 B 头 + `kind 1–8` |
| 无 | `crossdesk-qos-v1` | `web_qos_hello` / `web_qos` / `web_qos_status` |

### 4.4 验收判定

用 CrossDesk Server + CrossDesk Web 先跑通；React 控制台只替换 `crossdesk-web-client` 的 UI 层，**信令/通道实现直接照 `web_client.js` 移植**，不保留 Odesk v1 分支，避免长期双协议。

---

## 5. 服务端拆分方案

### 5.1 事实基线

| 能力 | Odesk `apps/server` | CrossDesk Server |
|---|---|---|
| 登录 / 设备 ID / 密码 | 已有 v2（Argon2id、`crossdesk.device-login.v1`、SQLite）`device_login.cpp:20-104` | 完整 + Argon2id + 重连凭据 + 凭据队列 |
| 房间 / 票据 / 恢复 | `join_transmission`、`session_ticket`、`session_report`（`signaling_server.cpp:1878` 起） | 完整 + `join_delivery`、`session_route` |
| 配对码 / 硬件码 | `/api/pair/report`、`/api/pair/resolve`、`/api/session/verify`（`:46-50`、`:690-706`） | **无** |
| 静态 Web 托管 | 同端口（`:719-763`） | **无**（仅 `/stats`、`/api/stats`、`/admin*`，`signal_server.cpp:917-919`） |
| admin / 公告 / 风控 | **无** | 完整（`admin_controller.cpp:49-51`） |
| 端口 / 持久化 | 9099 + JSON/SQLite | 默认 9090 + SQLite（`main.cpp:41-44`） |

### 5.2 保留 / 下线

| 接口 | 归属 | 动作 |
|---|---|---|
| WSS 登录、`join_transmission`、`offer/answer/new_candidate_mid`、`session_ticket/report`、`presence`、`turn_credentials` | CrossDesk Server | **保留上游实现，不改协议** |
| `/stats`、`/api/stats`、`/admin*`、公告 | CrossDesk Server | **启用**，作为运营后台入口 |
| `/api/pair/report`、`/api/pair/resolve` | Odesk 业务服务 | **保留**（硬件码是差异化能力） |
| `/api/session/verify` | Odesk 业务服务 | **建议下线**：与 `join_transmission` 重复，保留只会造成两套错误码 |
| `web_root` 静态托管 | Odesk 业务服务 / Nginx | **保留**，从信令进程剥离 |
| `session_request/accept/reject`、`session_hold/resume`、`ice_end`、`devices.json`/`pairs.json` | — | **下线**（v1 迁移完成后删除） |
| `change_password_result` | — | 改回上游 `change_password{status,request_id}` |

### 5.3 设备绑定接口

不改协议，在客户端登录成功回调里上报：

- **CrossDesk 客户端钩子**：`MiniRtcSignalConnected` 分支 `apps/desktop/src/gui/runtime/peer_event_handler.cpp:224-310`。
  - handoff 写 262–310，实际分支从 **224** 行开始；`signal_connected_ = true` 与 `SendClientInfo` 在 **241–245** 行。
  - 远程会话级连接在 **283–289** 行，同一钩子需覆盖两种连接。
- **新增文件**（按 handoff 第 6.7 节隔离）：`odesk/device_bind_reporter.{h,cpp}`，在 `SendClientInfo(...)` 之后异步调用；失败只重试，不阻塞会话。
- **请求**：`POST /devices/bind`，body：

  ```json
  {
    "device_id": "123456789",
    "public_key_fingerprint": "sha256:...",
    "app_version": "1.8.0",
    "platform": "windows",
    "client_ip": "x.x.x.x"
  }
  ```

  鉴权用设备登录签名或短期 HMAC，不复用 6 位密码。
- **业务库**：`device_id ↔ 账号/组织/计费` 映射。Odesk 当前**没有账号系统**，这张表是新增，不是“保留”。

**服务形态建议**：按 handoff 决策，CrossDesk Server 跑 9099 负责信令 + admin；Odesk 业务服务单独端口（如 9443）负责配对、绑定、静态 Web。两者共享 SQLite 只读设备表或走内部 HTTP，不要双写。

---

## 6. 第一批可执行改动清单（按依赖排序）

| # | 改动 | 文件 | 验收标准 |
|---|---|---|---|
| B0 | 锁定基线并建 `odesk-next` 分支；Odesk 0.1 只修阻塞问题 | `.work/crossdesk`（tag `v1.7.8-1-20261201`）、`.work/crossdesk-server`（`v1.1.42`）、`.work/crossdesk-web-client`（`3ccbca1`） | 按 1.5 清单完成一次可复现的成功运行；三个仓库 tag 可对照；`xmake b crossdesk` 成功 |
| B1 | 建立协议单一来源：`RemoteAction.type 0–17`、`stream_names`、`JNTM/JNTC`、`web-clipboard`、`error_code` | ✅ 直接引用 `libs/wire`；新增 `apps/web-client/src/wire/crossdeskWire.ts` + `scripts/check-wire-contract.mjs` | `npm run check:wire` 通过（19 types / 10 streams / JNTM/JNTC / web-clipboard v1）；`error_code` 以服务端 UPPER_SNAKE 为准 |
| B2 | 部署 Server（9090/TLS）+ Coturn，验证 `/stats` / `/admin` | ✅ 原生 `odesk_server.exe` + 自签证书（`D:\code\Odesk\.runtime`，已 gitignore）；Coturn 未安装 | `/stats`、`/admin/`、登录、`/api/admin/overview` 全部 200，未授权 401；TURN 中继待 Linux/容器验证 |
| B3 | 设备绑定上报 | ✅ 新建 `business/` Go 服务（`POST /devices/bind`、`GET /healthz`、`GET /devices`，JSONL 持久化）+ `apps/desktop/src/odesk/business_reporter.*`，调用点 `peer_event_handler.cpp:245-254` | 信令连接后 6ms 到达（16:15:47.619 连接 / .625 入库）；服务不可达时 3 次重试且不阻塞会话；`go test ./...` 5 项通过 |
| B4 | React 控制台换协议：登录/加入/票据/恢复 | ✅ 新增 `web/src/crossdeskSignaling.ts`；重写 `remoteSession.ts` 的信令层（login/join/answer/`new_candidate_mid`/`session_report`/`session_resumed`/断线重连） | 本地 `odesk_server` 实测：登录→加入→收到 64 hex `session_ticket`→offer→ICE 连接→出画面（H265 1920，557 帧 100% 解码）；信令重连后自动重新 join |
| B5 | 控制通道换协议：鼠标/键盘/文本/显示/画质/隐私 | ✅ `remoteSession.ts` 重写输入层：`ping-pong`（`crossdesk-control-v1`）可靠通道 + `crossdesk-input-v1` 移动通道，`web_qos_hello` 升级，输入带 `_input_epoch/_input_seq`；`SessionView.tsx` 透传 `keyCode`、组合键改 VK、画质预设对齐 30/60/120/144 | 本地实测：控制通道协议与移动通道建立；鼠标注入改变主机光标；`host_info` 解析 3 台显示器并可切换出画面；画质切“极致 120fps”无报错；未知 `type` 忽略不崩 |
| B6 | 文件/剪贴板换协议 | ✅ `remoteSession.ts` 重写文件层（`file`/`file_feedback` + `crossdesk-file-v1` 的 JNTM/JNTC 分块与 ACK、`file_browser` 目录 RPC）与剪贴板层（`web-clipboard` HELLO/READY/TEXT/APPLIED）；`FilePanel.tsx` 沿用现有数据源 | 本地实测：100 MB 上传落盘 104857600 字节、100 MB 下载完整接收并保存；剪贴板文本写入主机系统剪贴板，HELLO/READY/APPLIED 全通 |
| B7 | 桌面 UI 壳接入 CrossDesk | ✅ 新增 `gui/ui/brand_style.slint`（Odesk 翡翠绿品牌色）；`WorkbenchStyle`/`ButtonStyle`/`UiSurface`/`CheckBox`/`ToggleSwitch` 统一接品牌色；主窗口顶部改为 Odesk 分段页签（ID 连接 / IP 连接）+ 桌面墙 + 更多，尺寸对齐 Odesk（224×30 / 132×30 / 40×32）；新增翡翠底 + 白色 O 环品牌图标 `resources/linux/odesk_{16..512}.png` 与 `resources/windows/odesk.ico`，主窗口/会话窗口/文件浏览器/通知/关于页/Linux 托盘/服务与辅助进程全部换用新 logo | 构建通过；启动日志 `Slint renderer probe rendered successfully`，主窗口标题 `Odesk` 且响应正常；exe 内嵌图标经提取确认已为翡翠色新 logo；ID/IP 双页签、桌面墙窗口、设置与密码弹窗均沿用 CrossDesk 现有可用实现；无 Slint 运行时错误 |
| B8 | 移除 WebView2 主画面，接 Slint `StreamWindow` | ✅ 基线本身不含 WebView2：全仓无 `WebView2`/`remote_window.cpp`；远程画面统一由 `ui::StreamWindow` + `SlintVideoPresenter` 承载（`gui_application.cpp:4237` `PrepareWindow`、`:4569` `Present`、`:4213` `InitializeStreamWindow`） | 构建产物 exe/dll 中无 `WebView2` 字符串或导入依赖；Slint `StreamWindow` 是唯一远程视频窗口；无需保留浏览器模式 WebView 容器 |
| B9 | 服务端拆分：CrossDesk 信令 + Odesk 业务服务 | ✅ 本仓库 `server/` 只保留 CrossDesk 信令（`/stats`、`/api/stats`、`/admin*`），无配对/静态；`business/` Go 服务新增 `/api/pair/report`、`/api/pair/resolve`、`/api/session/verify`→410，并用 `ODESK_WEB_ROOT` 托管 `web/dist`（SPA 回退）；Web 配对请求改为同源 `/api/pair/resolve`，开发环境由 Vite 代理到 8081 | 端口分离实测：9090 `/stats` 200、`/api/pair/resolve` 404、`/` 404；8081 `/` 200、配对上报→解析一次性换回 `319258520`、二次解析 404、`/api/session/verify` 410；`go test ./...` 11 项通过；`npm run build` 通过 |
| B10 | 品牌换皮 | `config_center.h:157-160`、`version_checker.cpp`、`update_core.cpp`、`localization/catalog.json`、`resources/` | 默认服务器/更新源/图标/文案全部为 Odesk；`grep crossdesk` 仅剩许可证声明 |

**依赖关系**：

- B0 → B1 → B2 → B3
- B1 → B4 → B5 → B6
- B2 + B4 之后才能做 B7 / B8
- B9 可与 B3 并行
- B10 最后

---

## 7. WebView2 只做内嵌控制台是否可行

**可行，但不是“收口”，而是“重做”。**

### 7.1 现状

- `Odesk.exe` 的主会话窗口 = Win32 `HWND` + WebView2 控制器，加载 `https://odesk.local/index.html`，由 Web 页完成 WebRTC。
  - 证据：`remote_window.cpp:28-31`（虚拟域/入口）、`:150-265`（WebView 配置与权限全放行）、`:455-495`（创建/打开/关闭）。
- 它**已经是主视频路径**，不是内嵌控制台；`agent/shell/windows/xmake.lua:18-21` 静态链接 `WebView2LoaderStatic`，`docs/00-项目状态.md:16` 也明确“WebView2 承载 Web 控制端”。

### 7.2 若保留为“内嵌控制台”

必须同时满足：

1. 不再承载 MiniRTC 主画面（主画面改 `StreamWindow` + `slint_video_presenter`）；
2. 只加载 Odesk 自有页面，不加载远程控制会话页；
3. 权限继续全放行（现状 `add_PermissionRequested` 全 ALLOW，`remote_window.cpp:245-253`），但仅限可信虚拟域。

### 7.3 替代点

| 场景 | 替代 |
|---|---|
| 远程画面 | Slint `StreamWindow` + `slint_video_presenter`（`.work/crossdesk/apps/desktop/src/gui/rendering/slint_video_presenter.cpp`） |
| 浏览器模式 / 帮助 / 公告 | WebView2 独立窗口（保留 `remote_window.cpp` 作为通用浏览器容器）或系统默认浏览器 |
| 运营后台 | 系统浏览器访问 CrossDesk `/admin`，不内嵌 |

### 7.4 风险

若产品坚持 WebView2 显示远程画面，就必须同时维护 Odesk Web 的 v1 协议 + CrossDesk 原生客户端两套数据面，与“以 CrossDesk 为底座”直接冲突；且 WebView2 的 H.264 解码/多屏/高帧率能力受浏览器约束，拿不到 MiniRTC 的 120/144 FPS 与低延迟。

---

## 8. 对 handoff 的三处事实修正

| # | handoff 原文 | 实际 | 影响 |
|---|---|---|---|
| 1 | 第 4 节“自研运营后台（账号/计费/审计）保留” | `apps/server` 无 admin/账号代码，只有信令 + 配对 + 静态托管 | 第 5 节“服务端拆两层”的业务层只剩“配对 API + 静态托管”可保留 |
| 2 | 第 4 节“`peer_event_handler.cpp` 第 262–310 行” | `MiniRtcSignalConnected` 分支从 **224** 行开始，登录成功动作在 **241–245** 行，远程会话连接在 **283–289** 行 | 设备绑定钩子接入点需改为 241–245（并覆盖 283–289） |
| 3 | 第 5 节“WebView2 只保留为内嵌控制台” | 当前 WebView2 是主会话窗口 | 这是目标态，迁移时必须替换，不能只“收口” |

---

## 9. 域名与证书：双模式方案

### 9.1 结论

**在线模式用真域名 + Let's Encrypt；离线/U 盘模式保留自签 + 点击信任。** 域名不是技术必需，但能消掉一整类问题，成本很低。

### 9.2 自签方案的真实边界

当前 Odesk 0.1.0-dev 的做法（安装包带自签证书、点击信任）能成立，是因为：

- WebView2 / Edge / Chrome 在 Windows 上共用系统证书库，装一次根证书即可；
- 被控端与客户端的分发由自己控制。

但有四个硬边界：

| # | 边界 | 影响 |
|---|---|---|
| 1 | 手机/平板浏览器不认 Windows 证书库 | 网页端在 iOS/Android 上基本不可用 |
| 2 | Firefox 使用独立证书库 | 需单独导入 |
| 3 | `turns:5349` 也需要证书 | 自签会让部分网络下的中继连不上 |
| 4 | 浏览器“不安全”警告 | 用户转化率与信任度下降 |

### 9.3 上域名后的变化

| 项 | 自签（现在） | 真域名 |
|---|---|---|
| 桌面客户端 | 装根证书 | 开箱即用 |
| WebView2 | 装根证书 | 开箱即用 |
| 手机浏览器 | 基本不可用 | 可用 |
| 网页端单独信任 | 需要 | 不需要 |
| TURN TLS | 需单独处理 | 同一张证书 |
| 运维 | 手动发证书 | certbot 自动续期 |

### 9.4 落地步骤

1. 购买域名（如 `odesk.example.com`），A 记录指向服务器。
2. 用 Caddy 或 Nginx 在 **443** 做 TLS 终止，反代到 CrossDesk Server 的 9090。
   - 客户端连 `wss://odesk.example.com/wss`，无需暴露 9099。
   - 证书用 Let's Encrypt，自动续期。
3. Coturn 用 `turns:odesk.example.com:5349`，复用同一张证书。
4. 网页端从 `https://odesk.example.com` 提供，与信令同源，省掉跨域与单独信任。
5. 保留自签 profile 给无网/U 盘场景：`odesk.local` + hosts + 内置 CA。
6. 客户端侧把服务器地址做成可配置项（CrossDesk 的 `config_center.h:157-160` 本来就是）。

### 9.5 国内环境提醒

服务器在中国大陆且用域名对外提供网页服务，需要 **ICP 备案**；未备案域名指向大陆 IP 会被拦。常见规避方式：服务器放香港/境外，或继续用 IP + 自签只做内网/便携场景。此项不阻塞开发，但需在公开网页端与手机端上线前定下来。

**开发期不必等域名**：继续用自签 + `odesk.local` 即可；等要做公开网页端和手机端前，再补域名与 443 反代。

---

## 附录 A：证据索引

### A.1 Odesk

| 主题 | 位置 |
|---|---|
| 工作区构建 | `xmake.lua:1-27` |
| 客户端构建/依赖 | `apps/desktop-win/agent/shell/windows/xmake.lua:1-24` |
| Slint UI 根组件 | `apps/desktop-win/agent/shell/slint/ui/app.slint:981`、`:3668` |
| Slint 回调绑定 | `apps/desktop-win/agent/shell/slint/src/main_ui.cpp:113-291` |
| 桌面入口 | `apps/desktop-win/agent/shell/windows/src/main.cpp:2709` |
| agent 登录 | `apps/desktop-win/agent/core/src/agent.cpp:555`、`:1007-1085` |
| agent 会话/控制 | `agent.cpp:1175`、`:1482`、`:2362`、`:2450` |
| 传输层 | `apps/desktop-win/core/transport/src/session.cpp:196-203` |
| WebView2 会话窗口 | `apps/desktop-win/agent/shell/windows/src/remote_window.cpp:28-31`、`:150-265`、`:455-495` |
| 服务端入口 | `apps/server/src/main.cpp:37-100` |
| 服务端分发 | `apps/server/src/signaling_server.cpp:578-640` |
| 服务端 HTTP/静态 | `signaling_server.cpp:46-50`、`:690-706`、`:719-763` |
| 服务端 v2 登录 | `signaling_server.cpp:1517-1592` |
| 服务端加入会话 | `signaling_server.cpp:1878` |
| 服务端密码/签名 | `apps/server/src/device_login.cpp:20-104` |
| 服务端配置 | `apps/server/server.ini:1-11` |
| Web 入口 | `apps/web-client/src/main.tsx:11-15` |
| Web 连接编排 | `apps/web-client/src/App.tsx:134-257` |
| Web 信令/通道 | `apps/web-client/src/remoteSession.ts:204-208`、`:236`、`:945-1018`、`:1080-1103` |
| Web 会话 UI | `apps/web-client/src/SessionView.tsx:1026-1223` |

### A.2 CrossDesk

| 主题 | 位置 |
|---|---|
| 客户端构建目标 | `.work/crossdesk/apps/desktop/xmake/targets.lua:850-872` |
| Slint 版本 | `.work/crossdesk/apps/desktop/xmake/options.lua:61`（1.17.1） |
| 客户端入口 | `.work/crossdesk/apps/desktop/src/app/main.cpp:355` |
| 主窗口组件 | `.work/crossdesk/apps/desktop/src/gui/ui/main_window.slint:404` |
| 会话窗口组件 | `.work/crossdesk/apps/desktop/src/gui/ui/stream_window.slint:373` |
| UI 初始化 | `.work/crossdesk/apps/desktop/src/gui/application/gui_application.cpp:1501` |
| 会话窗口创建 | `gui_application.cpp:1054-1060` |
| 登录信号回调 | `.work/crossdesk/apps/desktop/src/gui/runtime/peer_event_handler.cpp:224-310` |
| 设备登录状态机 | `.work/crossdesk/apps/desktop/src/gui/runtime/device_login.cpp:17-58` |
| 默认信令地址 | `.work/crossdesk/apps/desktop/src/config_center/config_center.h:157-160` |
| 本地化目录 | `.work/crossdesk/localization/catalog.json`（933,916 B） |
| 服务端入口/端口 | `.work/crossdesk-server/src/main.cpp:41-53` |
| 服务端消息分发 | `.work/crossdesk-server/src/signal_server.cpp:1656-1755` |
| 服务端登录 | `.work/crossdesk-server/src/signal_negotiation.cpp:279-535` |
| 服务端加入/投递 | `signal_negotiation.cpp:745-943` |
| 会话票据/恢复 | `.work/crossdesk-server/src/session_recovery.cpp:167`、`:172-240` |
| 服务端 HTTP 路由 | `signal_server.cpp:917-919` |
| 管理后台路由 | `.work/crossdesk-server/src/admin/admin_controller.cpp:49-51`、`:334`、`:371-408` |
| Web 信令发送 | `.work/crossdesk-web-client/web_client.js:733-769` |
| Web 信令分发 | `web_client.js:1113-1238` |
| Web 登录 | `web_client.js:1269-1279` |
| Web Offer | `web_client.js:1283-1320` |
| Web DataChannel | `web_client.js:1500-1523` |
| Web 控制协议 | `.work/crossdesk-web-client/control.js:2-20`、`:504-565` |
| Web 剪贴板 | `.work/crossdesk-web-client/clipboard.js:99-133` |
| Web 文件传输 | `.work/crossdesk-web-client/file_transfer.js:98-138` |

### A.3 相关文档

| 文档 | 用途 |
|---|---|
| `D:\code\Odesk\docs\ODESK-HANDOFF.md` | 上游决策与第 10 节要求 |
| `D:\code\remote-desktop\docs\08-功能对齐与复现计划.md` | 逐项协议对照、差距编号（G01–G53）、阶段计划（P0–P7） |
| `D:\code\remote-desktop\docs\03-CrossDesk差距分析.md` | 功能差距与历史实现说明 |
| `D:\code\remote-desktop\docs\00-项目状态.md` | Odesk 当前形态（部分描述已过时，见第 1.4 节） |

---

## 附录 B：非技术版摘要

1. 我们不是把两套代码拼在一起，而是**换底盘**：用 CrossDesk 做新的底座。
2. CrossDesk 已经在本机跑通过（服务端 + 被控端 + 其他电脑控制），这是我们的起点。
3. Odesk 原来的“发动机”不用了：传输、编码、会话协议、自研信令服务端全部替换。
4. Odesk 保留的是“车壳和内饰”：界面、品牌、图标、文案、React 网页控制台。
5. Odesk 还保留两个差异化能力：配对码/硬件码、U 盘便携与证书自动信任。
6. 服务端跑两个进程：CrossDesk 管连接和后台，Odesk 业务服务管配对码和网页。
7. 网页控制台保留界面，只把底层协议换成 CrossDesk 的。
8. 远程画面以后由 CrossDesk 原生渲染，WebView2 只做“浏览器模式”。
9. 现在不要把时间花在继续改 Odesk 客户端上，那部分会被替换。
10. 域名先不急：开发期继续用自签证书；要做公开网页/手机端前再申请。

