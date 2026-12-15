# Odesk 主计划（Web 优先 + 办公为主 / 游戏为加分项）

> 本文件是**唯一有效的主计划**，取代已删除的 `ODESK-CLIENT-VISUAL-SPEC.md` 与 `ODESK-CAPTURE-PERF-PLAN.md`。
> 定位：轻量化远程桌面，**主打 Web 端随时控制**；办公为主线路，游戏为加分线路。
> 平台范围：Web 端 + 桌面客户端（Windows / Linux / macOS）+ 服务端。**iOS / 鸿蒙 / Android 不在范围内。**

---

## 0. 硬约束（不可协商）

| # | 约束 | 说明 |
|---|---|---|
| H1 | **每次开工先读本文件** | 必须先读「5. 进度快照」，据此汇报"进行到哪一步"，再动代码。禁止凭记忆推断进度。 |
| H2 | **每完成一项立即更新本文件的进度快照** | 状态改成「已完成」并填提交号；不做完不写，不提前写。 |
| H3 | **严格照 `.work` 上游复现，不自创** | 动手前先在 `.work` 定位上游文件与行号并写进提交说明；找不到依据先问用户。 |
| H4 | **一次只改一个主题** | 独立构建 + 独立提交，禁止混合提交。 |
| H5 | **不新增文档** | 除本文件外不再新建 md；计划与基线信息写进提交信息。本文件允许更新。 |
| H6 | **不改协议、不做兼容分支** | 沿用上游 CrossDesk 信令/媒体协议，不引入 v1 兼容层。 |
| H7 | **每项可独立回滚** | 保留旧路径兜底，不做不可逆替换。 |
| H8 | **不混用办公与游戏参数** | 默认办公档；游戏档必须手动开启，不常驻高功耗。 |
| H9 | **桌面端按 Windows / Linux / macOS 三平台维护** | 移植上游桌面端改动时不裁剪平台；单平台无法本地验证的代码需在提交说明标注验证状态。 |

---

## 1. 基线（每次核对上游以此为准）

| 仓库 | 路径 | 当前基线 commit | 说明 |
|---|---|---|---|
| 桌面端上游 | `.work/crossdesk` | `78ce34a8`（v1.7.10-20261211） | Odesk 导入自 `v1.7.8-1-20261201`，之后落后 440 个提交。注意 `origin/main` 停在 2026-02-12，是死线，开发线在发布标签上 |
| 服务端上游 | `.work/crossdesk-server` | `8855bb5`（v1.1.53-20261214） | Odesk 已对齐该版本（`8415967`），原先停在 `5d15c38` |
| Web 上游 | `.work/crossdesk-web-client` | `681bf82`（2026-12-13） | 已同步该提交（`21d37cf`，React 重写按语义实现）；此前为 `a0c0ca6` |
| MiniRTC | `desktop/deps/submodules/minirtc` | `7455218` | 上游已升 `19446f0`（`253aba35` AV1 回退、`713d2a1d` VideoToolbox），本仓库暂锁不动 |

**对齐度实测（文件级对比，非估算）**

| 模块 | Odesk 文件数 | 上游文件数 | 缺失 |
|---|---|---|---|
| `desktop/apps/desktop/src` | 545 | 616 | 77（Windows 相关约 60） |
| `server/src` | 56 | 56 | 0（已对齐 v1.1.52） |

**核心判断**：媒体引擎版本一致 → 游戏时延的优化战场在**采集 / 编码 / 输入注入 / 呈现**四段，不在传输层。

---

## 2. 产品定位与取舍

- **Web 端 = 办公随时接一下**：免安装、看文档、改代码、传文件、剪贴板。护城河。
- **桌面端 = 被控端常驻 + 游戏/重负载控制端**：低时延、相对鼠标、全屏多屏。加分项。
- **桌面端三平台同源维护**：Windows / Linux / macOS 共用同一套上游实现，不裁剪平台功能。
- 两端共用同一个被控端实现，不做第二套。
- **Web 端不追 120fps / 相对鼠标**，否则维护成本翻倍。

**与 ToDesk / 网易 UU / 向日葵的差异点**：不比功能全，比安装轻、常驻开销低、Web 零安装可用。

---

## 3. 缺口与上游依据

### P0 — 办公基线（不做完不能算可用产品）

| 项 | 上游依据 | 状态 |
|---|---|---|
| Web 文件面板改动收尾 | 无（本仓库在途改动） | 已完成（`ae0e11b` 等） |
| 服务端：按连接记录登录拒绝原因 | `crossdesk-server 2bc2c8b` | 已完成（`ff293bc`） |
| 服务端：日志关联客户端 diagnostic ID | `crossdesk-server 5d15c38` | 已完成（`033a931`） |
| 非默认输出设备音频采集 | `e9fafbeb`（前置 `61a143c7`） | 已完成（B-1~B-3，Windows 已验证；Linux/macOS 待 CI） |
| 无人值守稳定性 | `unattended_power.h` + `024b87d3`（信令 2 分钟重试） | 已完成（`51354b0`；重试早已在仓库中） |
| 服务端：默认限制 coturn 中继目标 | `crossdesk-server a1e2ef3` | 已完成（`64317ee`） |

### P1 — 游戏地基（先测量，再改）

| 顺序 | 能力 | 上游依据 | 现状证据 |
|---|---|---|---|
| 1 | 相对鼠标 + 锁定光标 | `17401f3e`、`locked_mouse_motion.h` | `relative` 命中 13 vs 上游 87 |
| 2 | 真实光标渲染 | `cursor_image.*`、`native_cursor_win.cpp` | 已移植（M3-2，`2360e99`~`be2ef7e`）；`bbf5cdca` 帧内合成方案经实测不适用（见 M3-2 结论） |
| 3 | HEVC 编解码路径 | `56c151fa` 拆分 H.264/H.265 | 已移植（M3-3，`0bd46de`，默认仍 H.264） |
| 4 | DXGI 事件驱动采集 | `dxgi_capture_schedule.h`、`a63cd3a6` | 已移植（M3-4 `24d1dd4`；`b40c100a` 待做） |
| 5 | 全屏与独立显示窗口 | `stream_fullscreen.*`、`display_window_frames.*` | 文件全缺 |
| 6 | AMD AMF / NVENC 恢复 | `78fe6047`、`4fe87adf`、`44415f3f` | `amf` 命中 2 vs 10 |
| 7 | 键鼠时序与键位完整性 | `1dea8ca9`、`e22ca79a`、`f44e95e5` | 待逐项核对 |

### P2 — 差异化与轻量化

| 项 | 上游依据 |
|---|---|
| IP 直连 | `host_ip_policy.h`、`c6c5dc26`、`019d9710` |
| 仅查看模式 | `1d045496` |
| 剪贴板同步开关 + 4MiB | `c7d3fe5e`、`1f9fb73d` |
| 关闭物理显示器隐私屏 | `08d5ea89`、`privacy_display_off.*` |
| Web 首屏拆包 | 无（当前 370KB JS / 115KB gzip） |
| 服务端内存优化 | `1780484`、`84a7715` |

### 明确不跟

HDR 色调映射、iOS / 鸿蒙 / Android 相关提交、游戏手柄与触屏映射、赞助条、后台 UI 重设计。

### 3.1 里程碑来源标注（M3~M6）

每项动手前按此表决定走"照上游移植"还是"自研方案先确认"。**标为自研的项没有上游提交，必须先向用户说明方案再动手（H3）。**

**M3 游戏地基 —— 上游 4/5**

| 项 | 来源 | 上游依据 | Odesk 现状 |
|---|---|---|---|
| 相对鼠标 | 上游 | `17401f3e` add relative mouse mode for desktop games | `relative_mouse` 命中 1 vs 上游 16 |
| 光标渲染 | 上游 | `4806c8e7`、`4106e838`、`41b3859a`、`8b115faa`、`f4690f59` | 已移植（M3-2，`2360e99`~`be2ef7e`） |
| HEVC | 上游 | `56c151fa` split H.264 and H.265 options | 已移植（M3-3，`0bd46de`） |
| DXGI 调度 | 上游 | `a63cd3a6` event-driven wakeups、`1126f1fc` idle refresh、`b40c100a` recover stalled WGC | `dxgi_capture_schedule.h` 缺失 |
| 四段时延埋点 | **自研** | 无（`5892bb09` 是移动端诊断导出） | 无 |

**M4 全屏与多屏 —— 全部上游**

| 项 | 来源 | 上游依据 |
|---|---|---|
| 独立显示窗口/标签 | 上游 | `2ad546ed` remote display tabs and separate viewing windows、`6d3f5a6d`、`7b7a0336` |
| 全屏 | 上游 | `24c4355e` taskbar fullscreen、`69fae2cf` fullscreen shortcuts、`959ebd5e` popup flicker |
| 多显示器切换 | 上游 | 同上 `2ad546ed`（display tabs） |

**M5 差异化 —— 上游 4/5**

| 项 | 来源 | 上游依据 |
|---|---|---|
| IP 直连 | 上游 | `c6c5dc26` connection mode + IP-only unattended、`019d9710` IP-only policy、`9f610ffc` |
| 仅查看 | 上游 | `1d045496` add view-only mode |
| 剪贴板 | 上游 | `c7d3fe5e` global sync toggle、`1f9fb73d` 4MiB、`7df10bd4` per-device toggle |
| 隐私屏 | 上游 | `08d5ea89` privacy mode disables physical displays、`dc60f6c0`、`2fb0a001` |
| Web 首屏优化 | **自研** | 无（Web 为 Odesk 自研 React 重写） |

**M6 游戏模式 profile —— 上游 1/2**

| 子项 | 来源 | 说明 |
|---|---|---|
| 游戏模式入口（相对鼠标开关、Esc 退出提示） | 上游 | `17401f3e`；上游 `stream_window.slint` 已有 `game-mode`、`exit-game-mode`、`game-mode-exit-hint`、`game-mouse-available` |
| 办公/游戏双档参数（帧率、码率、编码器、音频缓冲） | **自研** | 上游无桌面双档；`3a94fc83` 的 video presets 只覆盖 iOS/鸿蒙 |
| 音频缓冲 80ms / 20ms 双档 | **自研** | 上游 `882b6783` 是 Opus 内容类型 profile，不是缓冲长度 |

---

## 4. 时延目标（游戏轨道验收标准）

| 分段 | 指标 | 办公目标 | 游戏目标 |
|---|---|---|---|
| 采集 | 帧捕获间隔抖动 | ≤ 4ms | ≤ 2ms |
| 编码 | 单帧 p95 | ≤ 12ms | ≤ 8ms |
| 传输 | 局域网单向 | — | < 10ms |
| 输入 | 注入到画面反馈 | ≤ 60ms | ≤ 40ms |
| 呈现 | 掉帧率 | < 0.5% | < 0.2% |

**游戏总目标：局域网输入到画面 < 80ms，同城公网 < 120ms。**
先测量再优化：未拿到四段基线数据前，不得改动采集/编码参数。

**办公与游戏的参数冲突（必须做成两套 profile）**

| 参数 | 办公档 | 游戏档 |
|---|---|---|
| 音频缓冲 | 80ms（防爆音） | 20ms（低滞后） |
| 帧率 | 30~60fps | 60~120fps（跟随显示器） |
| 码率 | 低 | 高 |
| 编码器 | 自动（兼容优先） | HEVC 优先，按能力协商降级 H.264 |

---

## 5. 进度快照（每次开工先读这里）

> 最后更新：2026-12-14（服务端对齐 v1.1.53 + Web 同步上游 `681bf82` + Q1 Web 键盘已修复并真机验证 + Q1~Q7 继续排期）

| 里程碑 | 内容 | 状态 | 提交 |
|---|---|---|---|
| M0 | Web 文件面板改动收尾 + 手机 Safari 实测 + 基线写入提交说明 | 已完成 | `287b90b`、`ae0e11b`、`5d2dd7b`、`5fb8846`、`207bb7b`、`9cf682c`、`daaa863` |
| M1 | 服务端可观测（`2bc2c8b` + `5d15c38`）+ 桌面端时延四段测量埋点 | 已完成（服务端两项；桌面端埋点按决策并入 M3） | `ff293bc`、`033a931` |
| M2 | 办公可用：非默认输出音频、无人值守稳定性、coturn 限制 | 已完成（三平台音频链已补齐，含 macOS 虚拟麦克风入口；Windows 已验证；Linux/macOS 待 CI） | `64317ee`、`51354b0`、`8de0742`、`c1ae64c`、`0b73ce5`、`1635c2e`、`34eeea7` |
| M3 | 游戏地基：相对鼠标 → 光标渲染 → HEVC → DXGI 调度（上游 4/5，时延埋点自研） | 进行中（4/5：上游四项全部落地；四段时延埋点待做） | `6689150`、`2360e99`、`8f36c70`、`fa886f7`、`e3a3728`、`be2ef7e`、`0bd46de`、`8c1b2e5`、`24d1dd4`、`684434e` |
| M4 | 全屏与多屏：独立显示窗口、全屏、多显示器切换（全部上游） | 待开始 | — |
| M5 | 差异化：IP 直连、仅查看、剪贴板、隐私屏（上游）+ Web 首屏优化（自研） | 待开始 | — |
| M6 | 游戏模式：入口照上游 `17401f3e`；办公/游戏双档参数自研 | 待开始 | — |
| G0 | 基线重建第一组：采集与虚拟显示层换上游 `v1.7.10` | 代码完成，构建通过；真机四项待验证 | `4053639` |
| G1 | 基线重建第二组：界面与主题（27 个 `.slint` 三方合并） | 已完成，Windows 构建通过；真机待验证 | `9f2a136`、`f7ab581` |
| G2 | 基线重建第三组：`apps/desktop/src` 全量换上游 `v1.7.10` + MiniRTC 升 `19446f0` + 重放 R1~R5（原 G3/G4 的 platform 与构建文件一并落地） | 代码完成，Windows 构建通过；真机待统一验证 | `76ff1b6` |
| S1 | 服务端对齐上游 `crossdesk-server v1.1.53`（全量换树 + 品牌化 + 部署定制重放 + Web 端 TURN 凭据收口） | 代码完成，Windows 构建与两项测试通过；服务器仍跑 12-08 旧二进制，待部署 | `ab24daa`、`8415967` |
| W1 | Web 端同步上游 `crossdesk-web-client 681bf82`：按设备记忆的垂直滚轮翻转 | 已完成，`npm run build` 通过；真机待验 | `21d37cf` |

**G0 真机待验证四项**：分辨率 1920x1080 与 1680x1050 来回切能切回、Web 端单光标、日志全程 DXGI 无 `advancing from`、帧率与采集耗时无回退。

**G1 已落地**（`9f2a136` + `f7ab581`）：27 个 `.slint` 三方合并完成（130 处冲突块逐块裁定：结构/布局/回调/属性/文案取上游，颜色字体取 `brand_style` 令牌，import 取上游再追加品牌层），随上游引入 `DisplayWindow` 独立显示窗口、`LinuxTitlebar`、主题设置行、会话解锁对话框、`HostCursorPosition`/`StreamCursorSprite` 光标模型、`secure-attention-available`。Odesk 自有项在合并中保住：视频画面拖放发送文件（补回 `can-drop-file`/`file-dropped` 与 `DropArea`）、隐私屏纯黑画面开关（补回 `privacy-black-screen(-available)` 与设置行）、主题三档属性（`theme-index`/`system-dark`/`theme-options`）。C++ 侧同步适配上游接口：`wayland-titlebar` 取消统一 `custom-titlebar`、`ip-direct-enabled-draft` 改由 `network-mode-index` 推导、privacy 属性按上游重命名、LAN 连接增加 view-only 参数、光标缩放改为 C++ 计算 `remote-cursor-bitmap-scale`、删除随上游改名的三条文案注入。

**G2 已落地**：`apps/desktop/src` 按上游 `v1.7.10` 全量替换（`gui/`、`platform/`、`common/`、`config_center/`、`network/`、`privacy/`、`tools/`、`updater/`、`version_checker/`、`device_controller/`，外加 `libs/wire` 与 `libs/controller`），排除 `gui/ui/`（G1 已合并）与 Odesk 自有 `odesk/business_reporter.*`。新增上游文件 59 个、wire 头 2 个（`remote_cursor_bitmap.h`、`remote_cursor_presentation.h`）。**MiniRTC 由 `7455218` 升到 `19446f0`**（用户决策；提供 `MiniRtcStartTrackedJoin` 等连接进度接口与 `screen_bitrate.h`，补丁来自 `github.com/kunkundi/minirtc` mcp 分支，55 文件 +1303/−413）。

重放清单：R1 主题（`SystemPrefersDark()` 读 `AppsUseLightTheme`、`ApplyThemeMode()` 同步 main/wall、启动与 `ResetSettingsUi` 各调用一次、`Tick` 每 2 秒轮询、保存 `SetTheme`）；R2 更新入口（`UpdateServiceAvailable()` + `set_update_service_available`，关闭时状态回 `Idle`）；R3 品牌删除（赞助三回调、GitHub 反馈回调、`on_open_website`；`on_open_manual_download` 仅在 `download_url` 非空时打开）；R5 视频画面拖放发送文件（`can-drop-file`/`file-dropped` + `DecodeDroppedPath` + `ProcessSelectedFile`）。**R4 隐私黑屏不再单列**：上游 `PrivacyScreenMode`（含 black / 关物理显示器）已覆盖该能力，删除自有 `IsPrivacyBlackScreen` 与 slint 的 `privacy-black-screen` 开关行，避免两个入口互相覆盖。

品牌回填：信令默认 `121.40.139.130`、`odesk_service.exe`、凭据 `org.odesk.*`、日志名 `odesk-*`、更新包名 `odesk-*`、版本服务 `version.odesk.online`（地址留空 → `UpdateServiceAvailable()` 恒 false，不请求上游域名）。构建文件：`targets.lua` 给 `rd_log` 补 `common` include、`unattended_config` 增加 `OESK_VERSION` 定义与 `rd_log` 依赖、`odesk` 链接补 `Oleacc`。删除上游已重构的 Odesk 文件：`remote_resolution_store.*`（改由 `remote_display_settings_store.*`）、`privacy_window_visibility.h`。

**G2 验证状态**：`xmake -y` 通过，`odesk.exe` 47.7 MB。**真机一律未测**（按用户要求 G0~G4 全部移植完再统一测）。Linux/macOS 源码已随上游更新但本地未编译，待 CI（H9）。

**G2 登录被拒修复**（`24745fe`）：真机首次联调时客户端底部显示“服务器拒绝了本机设备 ID”。排查结论：信令服务 `121.40.139.130:9099`（`/opt/odesk/server`，systemd，12-08 构建）实测支持 `device_key` 挑战登录，数据库 `devices` 表中 `913893987` 的 `login_public_key` 与本机 `%APPDATA%\Odesk\trusted-devices\identity.json` 推导的公钥完全一致，服务端与密钥均正常；根因是 G2 换树把域分隔串带回上游 `crossdesk.*`，与服务端校验的 `odesk.device-login.v1` 不一致，签名校验失败后服务端返回 `AUTHENTICATION_FAILED`。逐项对照 `4d91185` 回退：`device_login.cpp`（`odesk.device-login.v1`）、`trusted_devices.cpp`（`odesk.device-trust.v1`、`odesk-pairing`）、`unlock_runtime.cpp` / `unlock_exchange.cpp`（`odesk.*-unlock.*`）、`lan_identity.cpp`（`odesk.lan.password.v1`）、`lan_transport.cpp`（`/odesk/lan/v2`、`odesk.lan.v2`）、`privacy_band_guard.cpp`（品牌文案与 `RuntimeBroker_odesk.exe`）。同时补诊断链路：`DeviceLogin::LastFailure()` 记录最近失败码，经 `PublishLocalHostStatus` 同步给 GUI，日志输出 `Machine host login rejected: <code>`（host 日志在 SYSTEM 账户目录，客户端读不到）。验证：服务端实测以本机私钥按 `odesk.device-login.v1` 签名返回 `login success`；`xmake -y` 通过，`odesk.exe` 47.7 MB。

**G2 UI 文案与可见性修复**（`ab60bf0`）：真机检查发现设置「主题」标签、主题下拉「浅色/深色」、关于页两条诊断入口与反馈附件提示整行为空白；根因是 `localization::Literal` 未命中翻译表时返回空串，上述 6 个 key 在 `localization_data.h` 缺失，已补齐（786→792 行，×12 语言）。托盘右键菜单固定白色背景刷，系统深色菜单调色板下白底白字导致「显示主界面 / 设置 / 退出」不可见，改为交由系统着色。关于页第三方许可数据中的 crossdesk 组件（id、name、文档正文共 3 处）改为 odesk / Odesk。启动日志新增 `UI localization applied`（language/theme/languages/themes）用于确认运行时文案状态。

**G2 资源补齐**（`35a355b`）：与上游 1.7.10 逐文件比对发现虚拟声卡安装链缺失——`vb_cable_setup.cpp` 已移植，但 `install_vb_cable.ps1`、`VBCABLE_Driver_Pack46.zip` 与 RC 的 `VBCABLE_INSTALL` 资源均未带入，`targets.lua` 也缺驱动包复制与 RC 哈希依赖。已按上游补齐，并把脚本中的 `SOFTWARE\CrossDesk` 改为 `SOFTWARE\Odesk`（与 C++ 读取的 `VbCablePendingRestart` 键对齐），同时补入 `AMF-LICENSE.txt`。比对结论：`libs` 57=57 完全一致；`apps/desktop/src` 仅差品牌改名、赞助删除、Odesk 自有 UI 与上游测试文件；minirtc 已升至 `19446f0`。

**S1 服务端对齐 v1.1.52**（`ab24daa`）：本地 `server` 原本是「更早上游 + 品牌化」，无自有业务文件（唯一自有产物是 `odesk-logo.png`），因此按整树替换对齐。执行内容：(1) `src/`、`tests/`、`docs/`、`updater/`、`windows/`、`thirdparty/`、`.github/`、`compose.update.yaml`、`.env.example` 全量取上游 `f3bf658`，89 个文件；(2) 品牌改名 `crossdesk`→`odesk`（保留 LAN 协议串、`crossdesk.lan.v2` 等线上串不动），管理会话 cookie `cd_admin_session`→`odesk_admin_session` 共 6 处，管理端 Web 静态资源（`index.html`/`admin.js`/`admin-theme.css`）文案与 logo 引用同步改名，删除与 `odesk-logo.png` 重复的 `crossdesk-logo.png`，`updater/crossdesk-update.py` 改名 `odesk-update.py`；(3) 修复换树引入的 CSRF 头不一致——`admin.js` 发 `X-CrossDesk-CSRF` 而服务端校验 `X-Odesk-CSRF`，会让管理端所有 POST 返回 403，已统一为 `X-Odesk-CSRF`；(4) 重放 Odesk 部署定制：`main.cpp` 支持 `ODESK_LOG_DIR`/`ODESK_CERTS_DIR`/`ODESK_DB_PATH` 覆盖并使用三参 `SignalServer(port, certs_dir, db_path)` 构造，Linux 默认路径改 `/var/log/odesk`、`/var/lib/odesk/certs`、`/var/lib/odesk/db/odesk-server.db`；(5) 部署配置以上游为基合并本地项（`ODESK_UPDATE_DIR`、updater 双挂载、`ODESK_ADMIN_PORT`/`ODESK_ADMIN_BIND`、`ODESK_ADMIN_SESSION_HOURS`、`ODESK_RISK_*`），证书域名保留 `signal.odesk.online`；(6) `xmake.lua` 保留本地 `asio 1.32.0`/`websocketpp 0.8.2` 依赖并补 `src/signal_admin_listener.cpp`。验证：`xmake -y` 通过（124s，`odesk_server.exe` 链接成功），`server/src` 内 `crossdesk` 仅剩 About 页指向上游仓库的 GitHub URL（无 Odesk 对应仓库，保留可用链接）。**服务器未部署**：`/opt/odesk/server` 仍是 12-08 构建，新二进制（含按连接记录登录拒绝原因、runtime settings、通知、admin update 等）待在服务器上重编或用 CI 产物替换。

**S1 追加对齐 v1.1.53**（`8415967`）：上游 2026-12-14 发布 `v1.1.53`（`8855bb5`），相对 `v1.1.52` 仅 2 个提交，已逐文件取上游新版覆盖（这 5 个源文件在本地与 `v1.1.52` 完全一致，故替换即等价 patch）。内容：(1) `0257a1d` **Web 控制端不再领取 TURN 凭据**——新增 `IsWebControllerId(web-*)`，`IceServerConfigIssuer::Issue` 对 Web 只保留 `stun:` 条目（混合组保留其中 STUN 项），`SignalNegotiation::AddTurnCredentials` 与 `turn_credentials` 消息对 Web 直接拒绝（`reason: Web controllers use the host's relay`），`presence_manager` 改用统一判定；(2) `8855bb5` 管理端总览设备/会话面板等高（`admin.css`）。`docs/DEPLOYMENT(_EN).md` 同步补充说明，品牌保持 odesk。验证：`xmake -y` 通过（67.4s），`signal_negotiation_test`、`presence_manager_test` 均 exit=0。**行为前提**：Web 会话的中继候选只由被控桌面端（设备 ID 领 TURN）提供，Web 端仅直连或被控端中继；与 Q7（P2P/中继）同块逻辑，部署后需真机复测中继场景，并确认浏览器能 UDP 访问被控端的中继地址与端口。

### 真机测试问题清单（2026-12-12，已定位根因，**均未改动代码**）

Web 端真机联调（被控端 172.18.68.86 → 浏览器）发现以下问题，按主题独立排期，每项一次构建 + 一次提交。

**Q1 Web 键盘：字母数字与中文无法输入** —— **已完成（`7247f1c`）**，处置见本节末「Q1 修复记录」。现象：Tab / Shift / Enter / 方向键正常，可打印字符与中文全部无效，剪贴板可用。根因：Web 端按键分两路，扫描码走 `sendKey`，可打印字符走 `sendText`（`web/src/remoteSession.ts:470-473`），后者首行 `if (!text || !this.hostSupportsTextInput) return;` 直接丢弃且无提示。`hostSupportsTextInput` 来自 host 的 `supports_text_input`（`gui/runtime/peer_event_handler.cpp:835`），取值 `keyboard_capturer_ && keyboard_capturer_->SupportsTextInput()`（`gui/features/devices/session_device_manager.cpp:1025`），被控端以服务/无人值守方式运行时键盘采集器可能为空。第二道门槛在 host 接收侧：`text_input` 必须来自 `keyboard_label_` 通道否则丢弃（`gui/runtime/peer_data_callbacks.cpp:481-482`），而同段的 `video_settings` 已为 Web 加上 `kWebControlStream` 白名单，`text_input` 没有。方案：为 `text_input` 增加 `kWebControlStream` 白名单；确认无人值守 host 下 `keyboard_capturer_` 的创建条件，必要时改为按会话创建；`sendText` 被丢弃时给出可见提示。

**Q2 Web 鼠标双影** —— **已完成（`d0e037c`）**，**2026-12-15 真机验证通过（双光标消失）**。处置：在 `gui_application.cpp` 的光标状态发送循环里，对 `PrivacySessionPolicy::IsWebController` 的会话把 `render_mode` 改为 `embedded`、`visible=false`、`shape=none`，桌面控制端保持 `separate`；Web 端 `SessionView` 本就有 `embedded` 时不画本地光标的逻辑，无需改动。现象：画面中出现两个光标且移动不同步，低帧率下更明显。根因：Windows 采集器在 Init 前无条件启用 Web 光标帧（`gui/features/devices/session_device_manager.cpp:194`），导致主帧不画光标（`platform/windows/screen_capturer/screen_capturer_win.cpp:104-113`），而发给 Web 的帧副本由 `PrepareWebCursorFrame` 把光标 `DrawIconEx` 合成进去（同文件 740-786）；但光标状态消息按主帧判断，`SharedCapturedCursorState().IsEmbedded()` 为 false → 上报 `separate`（`gui/runtime/cursor_state_provider.cpp:63-64`、`platform/windows/input/windows_cursor_state.h:25-30`），Web 端据此再自绘一个（`web/src/SessionView.tsx:709-713`）。方案：Web 会话上报 `embedded`（或不再合成 Web 帧光标），使两端语义一致；上游同款代码，属上游遗留问题。

**Q3 画质不清晰 / 分辨率停在 720P / 帧率上限 30**。根因：中继服务器 coturn 被 `max-bps=375000`（375 kbps）硬限速，而 720p30 屏幕内容推荐 4 Mbps、1080p60 需 17 Mbps（`deps/submodules/minirtc/src/api/screen_bitrate.h:27-32`）。已处理：`/etc/turnserver.conf` 改为 `max-bps=2400000`（备份 `turnserver.conf.bak.20261212214227`），重启后连接恢复直连、帧率稳定 30。仍需：服务器公网带宽 3 Mbps 仅够 720p30，1080p30 需 8–10 Mbps、1080p60 需 20 Mbps（中继时双向占用）。`screen_bitrate.h` 的 `ScreenQualityMaxPixels()` 中「低」档本身就把上限设成 1280×720，选择「帧率优先」会优先降分辨率，属预期行为。

**Q4 画面偏暗**。根因候选：host 把桌面转 NV12 时使用 BT.601 limited（`platform/windows/screen_capturer/dxgi_nv12_frames.cpp:207-212`，`YCbCr_Matrix = 0`、`Nominal_Range 16_235`），而浏览器对 720p 以上 H.264 默认按 BT.709 解码，深色界面会发闷偏色；若被控端开启 HDR，还会走 `hdr_capture.cpp:110` 的 HDR 路径，缺少色调映射时整体偏暗。方案：核对并统一色彩矩阵/范围标记；确认 HDR 场景是否需 tone-mapping。未验证，需在修完 Q3 后复测。**2026-12-14 复核**：全链只有一处可切换矩阵——`dxgi_nv12_frames.cpp:206-212` 的 `VideoProcessorSetStreamColorSpace`（当前 `YCbCr_Matrix = 0` 即 BT.601、`Nominal_Range 16_235`），Web 帧光标合成用的 `libyuv::ARGBToNV12` / `NV12ToARGB` 同样是 BT.601 limited，两侧内部自洽。因此偏暗只可能来自「解码端假设 ≠ 601」：浏览器按码流 VUI 判断色彩，H.264 SPS 未写 colour_description 时 720p 以上按 BT.709 解，才会出现色偏。两条互斥修法：(a) 采集转换改 BT.709（一行 `YCbCr_Matrix = 1`，但光标合成要同步换 709 变体）；(b) 让编码器在 SPS VUI 写死 BT.601。**这两项都会在真实画面上直接变颜色，必须真机 A/B 才能定，不凭推断改**；HDR 色调映射按第 3 节「明确不跟」不做。**2026-12-15 实施**：已加实验开关 `ODESK_COLOR_709`（`2ebb464`，`dxgi_nv12_frames.cpp` 的 `OutputH709()`），设置非空且不为 `0` 时输出 BT.709，未设置时保持 BT.601（行为不变），因此同一份二进制即可 A/B、无需二次构建。709 模式下 Web 光标小块仍走 601（光标低彩度，先看整体亮度与色偏）。构建通过（`build ok, 295.953s`），`odesk.exe` 47,784,960 字节。**2026-12-15 真机实测：带 `ODESK_COLOR_709=1` 与默认 601 对比无可见差别**。代码侧解释：`DxgiNv12Frames`（含该 VideoProcessor 色彩空间设置）只在「显示器不在 `cpu_readback_monitors_` 且旋转为 identity」时才创建（`screen_capturer_dxgi.cpp:362-366`），命中 CPU 回读时走 libyuv 601；因此该开关在这台机的出图路径上不生效的可能性最大。**判定：偏暗现象当前可接受，Q4 降级为已知限制，不再改色彩矩阵**；开关保留（默认 601，零影响），若日后复现需先确认出图走的是 GPU NV12 还是 CPU 回读，再从编解码器 VUI 方向查。

**Q5 声音：回响、杂噪、音质远差于本机直听** —— **定性为上游固有限制，暂不单独立项（2026-12-15）**。用户在上游 CrossDesk 上复测出同样效果，说明这不是 Odesk 移植引入的回归。代码侧同时排除三条嫌疑：①麦克风不是回响源（`microphone_runtime.cpp` 启动门槛要求控制端先发 `microphone_request`，Web 端无 `getUserMedia`）；②同一控制器不会收两遍音频（`ConnectedControllers()` 是以 id 为键的 map）；③采集器每会话只启动一次（`odesk.log` 每段会话仅一条 `System audio capture started (attempt 1)`）。**2026-12-15 追加更正**：进程回环（`VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK`）的采集点在端点静音之前，因此“静音本机扬声器后仍有回声”不能作为排除采集侧的依据，此前那条推断作废。原始根因分析：(a) 回响——被控端用 WASAPI 进程回环采集，模式为 `PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE` 且只排除 Odesk 自身进程树（`platform/windows/speaker_capturer/process_audio_loopback.cpp:34-42`），浏览器不在排除列表，Web 端在同一台机器播放时形成「采集→编码→播放→再采集」闭环；(b) 音质——采集格式固定 48 kHz / **1 声道** / S16（同文件 64-65 行），立体声被强制下混，且采集的是所有进程的混音；(c) 杂噪——10 ms Opus 帧 + 丢包补偿与低码率。方案：采集排除浏览器进程或改用 `INCLUDE_TARGET_PROCESS_TREE` 定向采集；声道改为 2 并同步 Opus stereo；提高音频码率并加静音门限。验证方法：用另一台设备打开 Web，若回响消失即确认同机回采。**2026-12-14 复测补充（推翻根因 a）**：用户是在另一台机器用浏览器测试的，控制端未开麦克风，且把被控端本机扬声器静音后回响依旧存在——三条同时成立即排除了「同机浏览器回采」和「扬声器→麦克风」两类声学回路，回声来自数字链路（同一路音频被重复上送或重复播放）。下一步需要被控端日志证据：`%LOCALAPPDATA%\Odesk\logs\odesk.log` 的 `Capture delivery` 统计与 `minirtc.log` 的音频包计数，确认是「一个 controller 被遍历两次」还是「采集回调重叠」，在拿到证据前不改采集代码。另：单声道与 Opus stereo 需要改 minirtc 硬编码的 `AudioEncoder(48000, 1, 480, ...)`（`ice_transport_controller.cpp:3644`、`datachannel_transport.cpp:724`）并同步 SDP，属媒体协议变更，与 H6 冲突；已核对 minirtc 上游（`origin/mcp` 最新提交为视频侧 Quick Sync / HEVC 修复，音频最新提交 `3558a4c` 本仓库已包含），**不存在靠升级 minirtc 修好音频的路径**。**2026-12-15 收尾**：上文“方案”与“取证要求”全部作废——上游同样复现即证明属上游音频链路固有表现，不是 Odesk 回归；采集固定 48 kHz／单声道／S16 与 Opus 硬编码 `(48000, 1, 480)` 的约束不变，改单声道或立体声都属媒体协议变更（H6），因此不单独修复，并入 M6「音频缓冲 80ms/20ms 双档」时统一评估，届时可一并比较音频码率与缓冲对听感的影响。

**Q6 剪贴板同步远端经常失败，需要多次尝试** —— **已完成（`9cb9cb9`）**，**2026-12-15 真机验证通过（一次点击即成功）**。复核结论：`clipboard_controller.cpp` 里「新写入覆盖旧写入并回调旧写入失败」的语义**已经存在**（`TryQueueRemoteText` 的 supersede 分支），被控端 Busy 也会每 50 ms 重试，因此文档原先判断的“单槽位直接失败”不准确；真正让用户需要反复点击的是 Web 端——`sendClipboardText` 对 `rejected` 回执与 5 秒超时一律直接上报失败，且本地 `clipboardPending` 同时只允许一笔在途写入。处置：Web 端拆出退避重试外壳，仅对「远端未能写入剪贴板 / 等待远端写入剪贴板超时 / 正在同步剪贴板 / 网络繁忙」四类可恢复错误按 120 ms、320 ms 间隔重试三次，通道未就绪与文本超限仍立即上报。**未真机验证**。现象：Web 面板发送文本到远端常失败，反复点若干次才成功。根因：Windows 写入剪贴板时 `OpenClipboard` 失败返回 `Busy`（`platform/windows/clipboard.cpp:86`），controller 的重试只有**一个** `pending_write_` 槽位（`gui/features/clipboard/clipboard_controller.cpp:465-475`）——上一笔正在等待重试时，新的一笔直接以失败回执返回，而 Web 端等待远端回执只有 5 秒（`web/src/remoteSession.ts:630-637`），于是表现为“同步失败、多点几次才行”。另外 `Superseded`（剪贴板在此期间被其它程序改动）未进入重试分支。方案：`pending_write_` 改为小队列或“新写入覆盖旧写入并回调旧写入失败”；`Superseded` 同样短重试；Web 端对 `Busy` 类失败做 2–3 次自动退避重试。排查时还确认：先在本机复制（改变 ChangeCount）再发送成功率更高，与该重试条件吻合。

**Q7 P2P 退化为中继**。现象：早期测试为 P2P 直连，后期只有中继。服务器 ICE 配置正常（`/etc/odesk/server.env` 同时含 `EXTERNAL_IP`/`COTURN_PUBLIC_HOST`/`COTURN_AUTH_SECRET`，服务端会同时下发 `stun:` 与 `turn:`，见 `server/src/signal_server.cpp:59-85`；coturn `external-ip=121.40.139.130/172.26.44.16` 配对正确）。残留候选原因：双方 NAT 打洞失败；或 minirtc 由 `7455218` 升至 `19446f0` 后 ICE/libnice 行为变化（`relay_upgrade`、TURN UDP 路由修订）。现状：解除 coturn 限速并重启后连接已恢复直连，暂不追查；若复现，用旧构建对比并检查被控端（SYSTEM 账户）日志中的候选对选择。**与 S1 追加项的关联**：服务端升到 `v1.1.53` 后 Web 控制端不再领 TURN 凭据，中继只能由被控端提供；该版本部署后若 Web 在中继场景连不上，优先查被控端是否已拿到 TURN 凭据并上报 relay 候选。

**W1 Web 同步上游 `681bf82`**（`21d37cf`）：上游 Web 端 2026-12-13 新增按设备记忆的垂直滚轮翻转（refs #930），实现为原生 JS（`control.js` 的 `invertWheel`、`session_controls.js` 的偏好读写、`index.html` 磁贴、`styles.css` 激活态）。本仓库 Web 是 React/TS 重写，无法逐文件搬运，按语义等价实现：偏好键 `odesk.mouse.invertWheel:` + `JSON.stringify([origin, pathname, deviceId])`（URL 解析失败退化为整串地址）；只在垂直滚轮翻转 `step`，水平滚轮与 50ms 节流不变；控制菜单「远程控制」页在「虚拟鼠标」前新增「翻转滚轮方向」磁贴，仅观看模式下隐藏；`RemoteSession` 新增只读 `signalingUrl`。验证：`npm run build` 通过（44 modules，JS 371.5 kB / gzip 115.0 kB）。**未真机验证**：磁贴交互与远端实际滚动方向需连接真实设备确认。

**Web 与服务端的联动确认**：Web 端连接参数只来自登录回包 `ice`（`web/src/odeskSignaling.ts` 的 `resolveIceServers`），`turn_credentials` 消息仅记录失败日志（`web/src/remoteSession.ts`）。服务端 `v1.1.53` 起 Web 控制端只拿到 STUN、不再签 TURN 凭据，因此 Web 端无需改动代码即可适配——中继候选改由被控桌面端提供。

**Q1~Q7 与上游对照（2026-12-14，查 `.work/crossdesk` 与 `.work/crossdesk-web-client`）**

| 问题 | 上游对应改动 | 是否已在基线 | 对照结论 |
|---|---|---|---|
| Q1 Web 键盘 | 无。上游 Web 端（`control.js`）完全不发 `text_input`，只发扫描码；桌面端 `peer_data_callbacks.cpp` 也只认 `keyboard_label_` 的 `text_input` | — | 上游靠「不做文本注入」规避，代价是 Web 端无法输入中文。我们的文本注入是新能力，上游没有对应路径，因此被控端白名单必须与自有通道同步（即 `7247f1c` 的改法） |
| Q2 双光标 | `79c94383`、`c053327f`、`eaf3a897`（Windows 显示流/独立窗口/隐私屏）；`89d3155`（Web 虚拟鼠标） | 全部已在基线 | 上游统一约定就是 `separate_cursor = !PrivacySessionPolicy::IsWebController(remote_id)`，但**只在独立显示窗口路径实现**，主流路径的 cursor_state 没有 Web 分支；且上游 Web 端根本不自绘光标。我们的 React 重写自绘光标才暴露双影，`d0e037c` 与上游约定一致 |
| Q3 画质/720P | 无 | — | 带宽限制，非代码问题 |
| Q4 偏暗 | 无专门提交 | — | 上游同样 BT.601 limited，差异在解码端假设，需真机 A/B |
| Q5 回声 | `a03fd3ff`（SystemAudio profile）、`882b6783`（per-stream Opus profile）、`ca998850`（跨回调保样本）、`2f6619cc`（起播预缓冲） | 全部已在基线 | 上游**没有**针对回响的提交。另核对：上游 Web 端无 `getUserMedia`，我方 Web 也无；被控端两条音轨（`audio_label_` 系统声 + `kMicrophoneStream`）在 Web 端只会播放最后到达的一条，不存在双轨同播。所以回声仍是「被控端重复上送或采集重叠」，必须拿到 `Capture delivery` 与 minirtc 音频统计才能定位 |
| Q6 剪贴板 | `5471b12d`（写入争用后重试）、`cc076b4a`（读忙/自写重试）、`f731d147`（文件回环去重） | 全部已在基线 | 被控端的 Busy 重试与 supersede 早就在基线里，与我们复核结果一致；上游 Web 端 `clipboard.js` 与我们改前完全同构（单槽 `pending` + 5 秒超时 + 无重试），`9cb9cb9` 的退避重试是上游没有的改进 |
| Q7 IP 直连 | `c6c5dc26`、`019d9710` | 部分 | 已恢复直连，暂不追 |

**结构性结论**：上游 Web 端是原生 JavaScript（`web_client.js`/`control.js`/`clipboard.js`），我方是 React 重写，Q1、Q2、Q6 三个问题的差异**全部出在重写层**，被控端代码与上游一致。后续 Web 侧改动应优先对齐上游 JS 的行为语义，而不是新增并行能力。

**在途未提交改动**（截至最后更新）：无。Q1 已完成（`7247f1c`）并真机验证；Q2 已完成（`d0e037c`）并真机验证通过；Q6 已完成（`9cb9cb9`）并真机验证通过；Q4 真机实测 709 与 601 无差别，降级为已知限制（开关保留、默认不变）；Q5 定性为上游固有限制、并入 M6 统一评估。Q3 的服务器侧 `max-bps` 已调整（375000 → 2400000）；Q7 已恢复直连。**构建约定（2026-12-14 起）**：被控端就是开发机，`xmake` 覆盖 `odesk.exe` 会中断真机远程会话，因此 C++ 改动只提交源码、不在本机编译，由用户在一次会话里统一构建验证。

**Q1 修复记录**（`7247f1c`）：根因是通道白名单而非能力协商——Web 的可打印字符与中文走 `text_input`，被控端只放行来自 `keyboard_label_` 的 `text_input`，而 Web 控制端的可靠通道标签是 `data-stream`（`kWebControlStream`），同一段代码里的 `video_settings` 早已按该标签放行。改动三处：`peer_data_callbacks.cpp` 为 `text_input` 增加 `kWebControlStream` 放行；`remoteSession.ts` 的 `sendText` 改为返回布尔值并新增 `textInputSupported`；`SessionView.tsx` 三处文本发送统一走本地 `sendText`，仅在确实不支持时提示一次。同时核实并否决了原假设：Windows 的 `DeviceControllerFactory::Create(Keyboard)` 无条件创建 `PlatformKeyboardCapturer`，`Initialize()` 也总是创建，`SupportsTextInput()` 在 Windows/macOS 恒为 true，`InjectRemoteText` 走 `SendInput` 不依赖键盘钩子。验证：web `npm run build` 通过，桌面端编译与链接通过，真机复测 Web 端字母与中文均可上屏。



**M3-1 验证状态**（`6689150`）：Windows 真机确认——控制端工具栏在“隐私 / 音量”之间出现手柄按钮，说明 `supports_relative_mouse` 协商与新 UI 均已生效。**相对鼠标手感、锁定光标、Esc 退出、游戏内表现未验证**：当前无手柄、无可测游戏，留待有环境补测，不阻塞 M3-2。

**M3-2 验证状态**（`2360e99`~`be2ef7e`，上游 5 个提交）：Windows 构建逐提交通过（`odesk.exe` 45,778,432 字节 / 18:43）。**未做真机验证**——远端光标位图、热点对齐、高 DPI 尺寸、多控制端与断连恢复均需两端实机对照，本轮按用户要求先推进、留待有环境补测。Linux/macOS 未本地编译，待 CI（`native_cursor_mac.mm` 为 ObjC，`screen_capturer_wayland_pipewire.cpp` 补了 bitmap 采样分支）。

**M3-2 已落地能力**：`supports_cursor_image` 能力协商 + 连接 epoch、独立 `cursor_image` 可靠流（PNG/base64，两端 FIFO 64 条同序淘汰）、`use_remote_cursor` 偏好（设置页开关，默认开）、Slint `cursor-bitmap` 图层（按视频 contain 比例换算热点）、Windows/macOS 原生窗口光标（`native_cursor_win.cpp` / `native_cursor_mac.mm`）。Odesk 与上游的差异只有两处：未移植 `1d045496` 仅观看模式（不涉及），`native_cursor.h` 在公共 include 区无条件包含以便 Linux 仍可编译。

**M3-3 验证状态**（`0bd46de`，上游 `56c151fa`）：Windows 构建通过（`odesk.exe` 45,777,408 字节 / 18:57）。**未做真机编码协商验证**——H.264 / H.265 / AV1 三档分别与 Web 端、桌面端互通及画质表现均未实测。Linux/macOS 未本地编译（`headless_settings.cpp` 属 Linux 路径），待 CI。

**M3-3 已落地能力**：编码档位由「合并档 + AV1」拆成 H.264 / H.265 / AV1 三档（持久化值 `H264=3`、`H265=2`、`AV1=1`，旧值 0 在 `Load` 时迁移回写），设置页下拉改为硬编码三项（宽度 228px→104px），无头控制台同步为 `h264 / h265 / av1` 并兼容旧值 `h264/h265`，`GetPreferredVideoCodec` 支持 `MiniRtcVideoCodec::H264Only`（本仓库 minirtc `7455218` 已含该枚举，**无需升级 submodule**）。Odesk 与上游的差异（有意保留）：**默认档仍为 H.264**——Odesk 原合并档刻意优先 H.264，因为浏览器 HEVC 通常只协商到 level 3.1，会把 1080p 压到 1320x742；上游本次默认迁到 H.265。旧值 0 因此迁移到 H.264，无头控制台旧值 `h264/h265` 同样映射到 `h264`。若后续 Web 端 HEVC 协商能力修复，再评估切回 H.265 默认。

**M3-4 进度（DXGI 调度，上游 3 提交全部完成）**

| 上游提交 | 内容 | 状态 |
|---|---|---|
| `1126f1fc` | WGC 空闲刷新按点等待（`Sample()` 返回下次截止时间、1s 静态刷新续排） | 已完成（`8c1b2e5`） |
| `a63cd3a6` | DXGI 事件驱动采集调度（新增 `dxgi_capture_schedule.h`，按上次结果分档节奏、`AcquireNextFrame` 超时计算、阻塞期间释放 `switch_mutex_`） | 已完成（`24d1dd4`） |
| `b40c100a` | WGC 卡死恢复与 FrameMailbox 重构 | 已完成（`684434e`，两处裁剪见下） |

**M3-4 验证状态**：三项均 Windows 构建通过（最终 `odesk.exe` 45,778,944 字节 / 20:18，`wgc_plugin.dll` 578,048 字节 / 20:13）。**未做真机时延测量与 WGC 异常路径验证**——事件驱动唤醒对采集抖动的影响、高刷屏 85% 守卫、WGC 静态桌面重复帧、帧池重建（改分辨率/HDR）、采集项被关闭后的自动恢复、切换显示器时在途帧丢弃，均需实机覆盖；上游自带的调度单测不在仓库内，未移植。

**M3-4 `b40c100a` 的两处裁剪**
1. 未引入 `ReportsIdleFrames()`（依赖上游后加的 WGC 插件 idle 重复帧导出，Odesk 插件无此导出）。`CheckCaptureProgress` 固定走上游"旧插件"分支：收到过帧即视为静态桌面健康，与移植前行为一致，不会误判卡死。
2. 未升级 minirtc（上游本次 `be1da31c → e18aefff` 关键帧组装）。Odesk 固定 `7455218`，且 `.work/crossdesk` 子模块未 checkout 无法核对差异；升级会改变两端协商，留作单独评审。影响：丢包后依赖关键帧组装恢复的环节可能不完整，WGC 卡死恢复本身不受影响。

**M3-2 缺口结论：`bbf5cdca` 不适用于 Odesk（2026-12-11 实测确认）**

曾按上游移植该提交（`cfa6fad`，16 文件），真机测试 Web 端出现**双光标**，已整体回退（`23333a1`），只保留一条修正：`cursor_state_provider` 的 `embedded` 只取 `SharedCapturedCursorState()`，不再用 DXGI 实时指针平面反推（控制端看到的是上一帧，指针状态领先像素会误判"已嵌入"反而不画光标）。

根因是架构前提不同，不是移植错误：

| | 上游 crossdesk | Odesk |
|---|---|---|
| 共享帧 | 不含光标 | 不含光标（`ShouldCaptureCursor()` 恒 false，避免 CPU 回读掉帧） |
| Web 端光标 | 帧内烘入（`PrepareWebCursorFrame`），客户端不自绘 | **按 `cursor_state` 独立通道自绘** |
| 结果 | 单光标 | 帧里一份 + 客户端一份 = 双光标 |

**结论固化**：Odesk 的光标统一走"独立 `cursor_state` 通道 + 控制端自绘"，任何后端都不得把光标烘进共享帧。因此上游 `bbf5cdca` 的 `EnableWebCursorFrames` / `PrepareWebCursorFrame` / `SetPointerRefresh` / `OdeskSetWgcPointerRefresh` 整套**不再引入**；以后看到上游此类改动直接跳过，不要重复尝试。`b40c100a` 也按此前提评估（它不含光标合成逻辑，不受影响）。

**本地化资源坑**：`localization_data.h` 与 `localization/catalog.json` 存在历史漂移——`proxy_*`、`microphone_*` 等 126 条文案只在头文件里，直接跑 `localization/generate.py` 会把它们删掉（其中 33 条 `X(...)` 仍被代码引用，编译会挂）。新增文案按上游做法**手工改头文件三处**（`kTranslationRows` 行、`kNamedTranslations` 命名键、`kSlintLiterals` 的 `X()`），`catalog.json` 暂不动；若要统一生成，需先把缺失键补回 catalog。

**构建产物坑（已踩过，记下来避免重犯）**：本机存在两套产物——`desktop\build\windows\x64\release`（`cd desktop && xmake -y` 产出，**唯一有效**）与 `d:\code\Odesk\build\windows\x64\release`（早期配置遗留，`OdeskService` 的 `ImagePath` 指向它）。2026-12-11 曾因实际运行旧产物导致“手柄不显示”误判。判据：`odesk.exe` 为 45,712,384 字节 / 时间 16:56，或 `Get-CimInstance Win32_Process` 查 `ExecutablePath`。

**服务 ImagePath 失效 → 信令完全不连（2026-12-11 晚排查，已修复）**：旧产物目录被删后，`OdeskService` 的 `ImagePath` 仍指向 `d:\code\Odesk\build\windows\x64\release\odesk_service.exe`，该文件已不存在。症状链条明确，不是"网络连不上阿里云信令"：

1. `odesk.log` 每次点状态栏重连都紧跟一条 `service_host.cpp:2952 StartServiceW failed, error=2`（2 = ERROR_FILE_NOT_FOUND）；
2. GUI 停在 `GUI waiting for persistent host status`，`session_helper` 一次都不启动（日志停在旧的退出记录）；
3. 进程只有一条 `Listen`、**没有任何到 `9099` 的出站连接**，`minirtc.log` 也不再增长——信令客户端根本没启动；
4. 服务端本身正常：`121.40.139.130:9099` TCP 通、TLS 握手通、`GET /` 返回 404（wss 端口无根路由属正常）。

修复方式（需管理员，用 App 自带命令，不要手写 `sc config`，PowerShell 引号易被 mangle）：
```powershell
Start-Process 'D:\code\Odesk\desktop\build\windows\x64\release\odesk.exe' -ArgumentList '--service-repair' -Verb RunAs -Wait
```
验证判据：`sc qc OdeskService` 的 `BINARY_PATH_NAME` 指向 `desktop\build\...`；`session_helper` 重新出现 `stage=user-desktop`；`odesk.log` 出现 `local_host_application.cpp:370 GUI connected to the persistent host channel`（不再出现 `authentication rejected`）；`Get-NetTCPConnection` 能看到到 `9099` 的 Established。注意该服务是"手动启动"，不常驻，每次开 App 时由 App 拉起。

**M0 验收结果**：2026-12-11 手机 Safari 实测通过——系统键盘可唤起、文件选择器返回后面板保持、面板配色跟随主题、双指手势/缩放/横竖屏/大文件下载均正常。

**M1 完成**：服务端两项已按上游提交完成（`ff293bc` 登录拒绝原因、`033a931` 日志关联 diagnostic ID）。桌面端时延埋点按决策跳过，并入 M3——M3 本身要改采集/编码链路，届时在真实改动点上埋点，避免重复实现。

**M2 已完成**：coturn 中继限制（`64317ee`）、无人值守待机稳定（`51354b0`）、三平台音频链（B-1~B-3）全部落地并构建通过。

**音频项采用 B 方案（整提交移植，不裁剪平台）**，依据：桌面端范围含 Linux/macOS（H9）。实测逐文件可应用性——把上游补丁的 `crossdesk` 归一化为 `odesk` 并加 `--ignore-whitespace` 后，25 个文件里 13 个可直接应用，其余集中在品牌文案/本地化/Linux 音频/macOS 资源。执行顺序：

| 步骤 | 内容 | 验证 |
|---|---|---|
| B-1 ✅ | `61a143c7` 音频核心（controller-only audio playback）（`8de0742`） | Windows 构建通过 |
| B-2 ✅ | `e9fafbeb` 非默认输出设备音频（Windows）（`c1ae64c`） | Windows 构建通过；待真机实测 |
| B-3 ✅ | 麦克风转发链：`048686cf`（`0b73ce5`）+ `405c1e24` 与 `61a143c7` 的 Linux 部分（`1635c2e`） | Windows 构建通过；Linux/macOS 待 CI |
| B-4 | 三平台验收 | 你实测 + CI |

**B-3 遗留项已关闭**（`34eeea7`）：按上游 `048686cf` 套用权限面板卡片重构——标题改用 `system-permissions`、卡片数组扩为三项（无障碍 / 录屏 / 内置虚拟麦克风）、第三项按钮触发 `install-virtual-microphone` 且可用性跟随 `microphone-installer-available`、确定按钮追加 `microphone-installed && !microphone-restart-required`。整段 diff 与上游逐行一致，差异仅在主题 token（`OdeskTheme.overlay` / `OdeskTheme.surface` / `WorkbenchStyle.muted`）。macOS 上虚拟麦克风入口现已可见；本机仅 Windows 编译验证。

**已知平台欠账（不阻塞 B-4，但影响三平台可用）**：文件数对比（`platform/<os>` 递归，2026-12-11 实测）macOS 52/59 缺 7、Linux 65/69 缺 4、Windows 148/168 缺 20。音频相关缺口（`muted_audio_tap.*`、`virtual_microphone/odesk_microphone.cpp`）已在本轮补齐；剩余缺口随 M3~M6 逐项定位补齐。

---

## 6. 纪律

1. 每项动手前先在 `.work` 里定位对应上游文件与行号，写进提交说明；找不到上游依据的，先问你，不自创。
2. 一次只改一个主题，独立构建 + 独立提交。
3. 不新增文档，计划和基线信息记在提交信息里。

---

## 7. 待确认决策

1. 游戏控制端是否只做桌面端（Web 端不追低时延）？建议：是。
2. 音频是否做双缓冲档位（办公 80ms / 游戏 20ms）？建议：是。
3. HEVC 是否默认（不兼容时自动降级 H.264）？建议：按协商能力自动。

---

## 8. 基线重建方案（2026-12-12 决策）

**结论**：放弃"独立分叉 + 逐提交 cherry-pick"，改为"上游为基座 + 自有补丁层"。旧历史保留成分支 `archive/presplit` 供对照与回滚。

**依据（实测）**

| 项 | 数据 |
|---|---|
| 导入基线 `1ea76c3` 的性质 | 单根提交，与上游无共同祖先；实测与上游 `v1.7.8-1-20261201` 仅差 9 行改名 |
| 因此 `merge` / `rebase` | 不可用，只能整树替换 |
| 上游更新速度 | 总 537 提交，导入后新增 440（截至 `v1.7.10-20261211`） |
| 我们同步了多少 | 33 个 desktop 提交里只有 16 条是"移植上游"，覆盖不到 5% |
| 我方改动面 | 966 个文件，与上游同期改动重叠 383 个（40%） |
| 分类结果 | A 纯改名 474 / B 移植上游 23 / C 品牌 24 / C 自研 148（核心平台） |
| C 类与上游比对 | 与上游完全一致 41、差异 ≤20 行 51、21–100 行 37、>100 行 37、**上游无 6** |
| 真自研（上游不存在） | `brand_style.slint`、`business_reporter.*`、`odeskMicrophone-Info.plist`、`check-requires-lock.py`、`xmake-mirror.lua` |

**分组执行（每阶段独立构建 + 独立提交，可单独回滚）**

| 阶段 | 范围 | 说明 |
|---|---|---|
| G0 | 采集与虚拟显示器 | `screen_capturer/` 38 文件 + `virtual_display/` 5 文件 + `cursor_state_provider.cpp`。该范围内无自研文件，上游 6 个修复直接命中"切换分辨率切不回去"（`1b65a988`、`62748d72`）。**已完成 `4053639`** |
| G1 | 界面与主题 | 27 个 `.slint` 三方合并（实测零冲突 14 个、共 104 处冲突：纯颜色 47、含结构 57） |
| G2 | 应用与运行时 | `gui_application.cpp`（854 行新增中仅约 62 行需重放）、`gui_runtime`、`peer_*`、`config_center` |
| G3 | 音频与输入 | 上游已覆盖我们的自研（`c2d4e199`、`0fdca35b` 等），以上游为准 |
| G4 | 构建与打包 | `xmake/*.lua`、`nsis_script.nsi`、`scripts/*`，改名脚本覆盖 |

**主题重放（G1 的详细方案）**

- 令牌唯一存放处 `brand_style.slint`（82 行、43 个令牌）；上游无此文件，整树替换不覆盖，天然保留。
- 取值规则：布局/回调/属性/文案/新功能取上游；颜色/字体取令牌；import 取上游 + 追加 `brand_style.slint`。
- 已决定：**深色全量支持所有窗口**；**上游新增语义色复用现有令牌，不扩表**；**翡翠绿借本次与上游新版对比度对齐**。
- C++ 侧约 54 行：`ConfigCenter::THEME{LIGHT,DARK,SYSTEM}`、`SystemPrefersDark()` 读 `AppsUseLightTheme`、`ApplyThemeMode(int)`、Tick 每 2 秒轮询、`InitializeUi`/`ResetSettingsUi`/`PersistSettingsFromUi` 三处接入；缺省 `LIGHT`，旧配置零迁移。

**必须保住的裁剪**

1. 关闭主机端光标合成（`443f005`）——双光标根因，上游默认仍开。实现位置是 `session_device_manager.cpp` 的 `ShouldCaptureCursor()` 恒返回 false（不在 G0 替换范围，天然保留），不是 `screen_capturer_dxgi.cpp`。
2. `b40c100a` 裁剪一**已取消**：G0 换入上游 `wgc_plugin_entry.cpp` 后插件导出 `OdeskWgcFrameIsRepeat`，`ReportsIdleFrames()` 成立，`CheckCaptureProgress` 走上游新分支。
3. `b40c100a` 裁剪二：minirtc 暂锁 `7455218`（上游已升 `19446f0`），换树后已确认能编过。
4. 默认编码档保持 H.264（M3-3 结论）。
5. HDR 采集（上游 `hdr_capture.*`、`hdr_tone_map_math.h`）是新采集层的硬依赖，G0 随之引入；"不跟 HDR" 指不做色调映射调参与画质打磨，SDR 输出下 `ReadHdrWhiteScale` 返回 0，管线不启用。

---

## 9. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-11 | 建立本文件；合并原视觉规格与采集性能计划；加入 H1~H8 硬约束与进度快照机制；按"办公为主 + 游戏加分"重排里程碑 |
| 2026-12-11 | M0 代码收尾：在途 Web 改动按主题拆成 4 个提交（文件面板 / 协议层 / 移动端交互 / 视口与 PWA），工作区转干净；仅剩真机实测 |
| 2026-12-11 | M0 完成：真机实测通过。期间修复 iOS 系统键盘无法唤起（`9cf682c`）与文件选择器返回后面板消失（`daaa863`）；M1 启动 |
| 2026-12-11 | M1 服务端部分完成：`ff293bc` 移植 2bc2c8b（登录拒绝原因按连接记录），`033a931` 移植 5d15c38（日志关联 diagnostic ID）；桌面端埋点待确认方案 |
| 2026-12-11 | 决策：桌面端时延埋点跳过，并入 M3（改采集/编码时同步埋点）；M2 启动 |
| 2026-12-11 | M2 完成 2/3：`64317ee` 移植 a1e2ef3（coturn 中继限制）、`51354b0` 移植 8c794d4e（无人值守待机）；`e9fafbeb` 受前置 `61a143c7` 阻塞，待定移植范围 |
| 2026-12-11 | 范围修正：桌面端扩为 Windows/Linux/macOS（新增 H9）；音频项定为 B 方案整提交移植，拆 B-1~B-4 |
| 2026-12-11 | B-1 `8de0742`（仅控制端播放/静音本机输出）+ B-2 `c1ae64c`（非默认输出设备音频）完成，Windows 构建通过；B-3 因 Linux 麦克风转发链（405c1e24）未移植而受阻 |
| 2026-12-11 | M2 完成：按 L-A 方案补齐三平台音频——`0b73ce5` 麦克风转发（048686cf）、`1635c2e` Linux 麦克风与仅控制端播放（405c1e24 + 61a143c7 Linux 部分）；Windows 构建通过，Linux/macOS 待 CI，macOS 权限面板入口为遗留项 |
| 2026-12-11 | 新增 3.1 里程碑来源标注：M3 上游 4/5（埋点自研）、M4 全上游、M5 上游 4/5（Web 首屏自研）、M6 入口上游+双档参数自研；同时把"不跟"清单里的 macOS/Linux 移除，与 H9 对齐 |
| 2026-12-11 | M2 彻底收口：`34eeea7` 补上 macOS 权限面板虚拟麦克风入口（上游 `048686cf`），B-3 遗留项关闭；平台欠账改为实测文件数对比（macOS 缺 7 / Linux 缺 4 / Windows 缺 20）。下一步进入 M3 |
| 2026-12-11 | M3 启动：`6689150` 移植上游 `17401f3e` 相对鼠标与游戏模式（含 `relative_mouse_motion.h`、Slint 工具栏 game-button、Esc 退出、相对位移走可靠通道）。Slint 依赖侧 `1.19.1-relative-mouse*` 与上游 HEAD 哈希一致，未改动。Windows 构建通过，Linux/macOS 待 CI |
| 2026-12-11 | M3-1 真机确认：手柄入口已出现（能力协商与新 UI 生效）；因无手柄/无游戏，手感类验证留待后续补测。同日排掉“两套构建产物”导致的误判，已记入快照。下一步 M3-2 光标渲染（上游 5 个提交） |
| 2026-12-11 | M3-2 完成（`2360e99` 位图与热点同步、`8f36c70` 缩放与位图流修正、`fa886f7` 远端光标显示偏好、`e3a3728` 原生窗口光标、`be2ef7e` 缩放与销毁加固）：上游 5 个提交全部落地，Windows 逐提交构建通过；真机行为与 Linux/macOS 编译待补。同时记录本地化 catalog 漂移的坑。下一步 M3-3 HEVC（`56c151fa`） |
| 2026-12-11 | M3-3 完成（`0bd46de` 移植上游 `56c151fa` 拆分 H.264/H.265）：编码档位三选一，设置页与无头控制台共用顺序，旧值 0 迁移回写，`H264Only` 直接可用（minirtc 已含，无需升级 submodule）。Odesk 差异：默认档保留 H.264（浏览器 HEVC 只到 level 3.1，会压 1080p），上游默认迁 H.265。Windows 构建通过，真机编码协商与 Linux/macOS 编译待补。下一步 M3-4 DXGI 事件驱动调度 |
| 2026-12-11 | M3-4 进行中：`8c1b2e5` 移植 `1126f1fc`（WGC 空闲刷新按点等待）、`24d1dd4` 移植 `a63cd3a6`（DXGI 事件驱动调度 + 新 `dxgi_capture_schedule.h`，阻塞期间释放 `switch_mutex_`），Windows 构建通过。第三个提交 `b40c100a`（WGC 卡死恢复）因需整体改造 WGC 回调为 `FrameMailbox`、且涉及 minirtc 升级与 `screen_capturer_win.cpp` 配对改名，暂缓并记入快照前置条件。同时发现 M3-2 缺口：上游 `bbf5cdca` WGC 光标一致性未移植 |
| 2026-12-11 | 排掉"连不上阿里云信令"：根因是 `OdeskService` 的 `ImagePath` 指向已删除的旧产物目录（`StartServiceW error=2`），导致 GUI 停在等待常驻被控端、信令客户端从未启动；服务端 TCP/TLS 实测正常。用 `odesk.exe --service-repair`（管理员）修复并验证通过。已记入"构建产物坑"。同时约定：本地提交不推送，避免触发 CI 消耗额度 |
| 2026-12-11 | `bbf5cdca` 移植后真机双光标，已回退（`23333a1`）并固化结论：Odesk 光标统一"独立 `cursor_state` + 控制端自绘"，不把光标烘进共享帧；上游 `EnableWebCursorFrames`/`PrepareWebCursorFrame`/`SetPointerRefresh` 整套不适用，后续同类改动直接跳过。仅保留 `cursor_state_provider` 的 embedded 判定修正 |
| 2026-12-11 | M3-4 收口（`684434e` 移植 `b40c100a`）：WGC 回调改 `FrameMailbox`（不再抢会话锁）、`frame_event` 共享、`last_backend_delivery_tick_` 替代布尔量、采集指标除零与门禁修复。两处裁剪：不引入 `ReportsIdleFrames()` 插件导出（走"旧插件"分支），不升级 minirtc（关键帧组装留待单独评审）。M3 上游项 4/5 完成，剩自研的四段时延埋点 |
| 2026-12-12 | 上游拉到 `v1.7.10-20261211`（距导入基线 440 提交 / 634 文件）。确认 `origin/main` 停在 2026-02-12 是死线，开发线在发布标签上；minirtc 已被上游升到 `19446f0` |
| 2026-12-12 | 决策转向：放弃逐提交 cherry-pick，改"上游为基座 + 自有补丁层"（见第 8 节）。依据是 966 个改动文件中 92 个（53%）的 C 类文件与上游一致或仅差 ≤20 行，真正上游不存在的自研只有 6 个文件 |
| 2026-12-12 | `gui_application.cpp` 三方比对完成：我们 854 行新增中，6 个"移植上游"提交 362 行直接丢弃，`2e45b0a` 的 401 行经 17 个符号核对有 13 个上游 1:1 已有（`SyncSessionUnlock` 函数体 73 行 vs 73 行仅差 8 行），真自研只剩主题 48 行 + 关更新入口 6 行 + 删赞助条 9 行 |
| 2026-12-12 | 主题重放方案定稿并拍板三项：深色全量支持所有窗口、上游新增语义色复用现有令牌不扩表、翡翠绿借本次对齐上游新版对比度。实测 27 个 slint 三方合并：零冲突 14 个，104 处冲突（纯颜色 47、含结构 57），集中在 `main_window` 43 与 `stream_window` 35 |
| 2026-12-12 | G0 完成（`4053639`，保险分支 `archive/presplit`）：采集与虚拟显示层 39 文件整目录换为上游 `v1.7.10`，改名后逐文件校验一致（53/53）。两处 API 适配：光标嵌入判定改上游 `CapturedFrameMetadata` 机制（`0a33340` 的 usbmmidd 语义由 `software_cursor_output_` 承接）；HDR 采集作为新采集层硬依赖一并引入（SDR 下不启用）。xmake 新增 `windows_hdr_capture` 目标。`b40c100a` 裁剪一因插件已导出 `OdeskWgcFrameIsRepeat` 而取消。Windows 完整构建通过（`odesk.exe` 45,836,800 / 10:27），真机四项待验证。下一步 G1 主题 |
