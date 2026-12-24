<div align="center">
  <img src="desktop/docs/images/odesk-banner.svg" width="420" alt="Odesk 标识：翡翠绿圆角图标与双色文字标识" />
  <p>轻量远程桌面。一台电脑常驻被控，另一台电脑或浏览器随时接进来。</p>
  <p>
    <a href="#quick-start">快速开始</a> ·
    <a href="#build">构建</a> ·
    <a href="#lan-direct">IP 直连</a> ·
    <a href="#self-hosting">自托管</a> ·
    <a href="#docs">文档</a> ·
    <a href="docs/ARCHITECTURE.md">架构</a>
  </p>
</div>

<div align="center">

[![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS%20%7C%20Web-blue?style=flat)](#platforms)
[![Build](https://img.shields.io/github/actions/workflow/status/ChenZjut/Odesk/desktop-build.yml?branch=main&style=flat&label=build)](https://github.com/ChenZjut/Odesk/actions/workflows/desktop-build.yml)
[![License](https://img.shields.io/badge/license-GPL--3.0--only%20%7C%20LGPL--3.0-2ea44f?style=flat)](#license)

</div>

<a id="overview"></a>

## 概览

Odesk 是一个轻量的远程桌面项目，把远程桌面拆成三个可独立部署的角色：被控端、控制端、信令与中继服务。

- **被控端**：桌面客户端常驻，负责采集屏幕、编码、注入键鼠、转发音频与文件。
- **控制端**：同一个桌面客户端的另一半，或免安装的浏览器控制端。
- **信令服务**：只做设备身份、在线状态、会话协商与 TURN 凭据下发，媒体流不经过服务端；能穿透时两端直连，打不通时走中继。

媒体引擎为 [MiniRTC](https://github.com/kunkundi/minirtc)，基于 libnice、libsrtp、OpenH264/AOM/dav1d 与 libyuv，实现 ICE、DTLS、SRTP 与拥塞控制。

内容导航：[产品特色](#highlights) · [功能](#features) · [平台支持](#platforms) · [构建](#build) · [快速开始](#quick-start) · [IP 直连](#lan-direct) · [受信设备](#trusted-devices) · [界面预览](#preview) · [会话控制](#session) · [无人值守](#unattended) · [自托管](#self-hosting) · [已知限制](#limits) · [与上游的差异](#upstream) · [许可](#license) · [文档](#docs)

> **项目状态：开发中。** 功能与配置项仍在变动，Windows 桌面端是主要开发与验证平台。欢迎提 Issue 与 PR；改动前请先读 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 里的许可边界与构建门禁。

<a id="highlights"></a>

## 产品特色

Odesk 不比功能数量，比的是装得轻、常驻开销低、随时能接进来。

| 特色 | 说明 |
| --- | --- |
| **浏览器零安装** | 控制端只要有支持 WebRTC 的现代浏览器就能接入，手机、平板、临时借用的电脑都不用先装客户端 |
| **一套协议两端复用** | Web 端与桌面端共用同一套信令与媒体协议，被控端不必为浏览器再养第二套实现 |
| **直连优先，中继兜底** | 两端 ICE 打得通就直连，打不通才走 TURN；媒体与数据都不经过信令服务 |
| **局域网也能接** | IP 直连默认端口 `52888`，同一网段或 VPN 内不依赖任何中心服务 |
| **只放信任的设备进来** | 可选受信设备白名单，密码之外再校验控制端设备密钥，只知道 ID 与密码进不来 |
| **光标不重影** | 远端光标走独立的 `cursor_state` 通道，由控制端自绘，不在视频帧里合成 |
| **办公优先的画质策略** | 默认 H.264 保证浏览器兼容，再按对端能力升 H.265 / AV1；帧率与画质按需调整，不常驻高功耗 |
| **服务端可自托管** | 信令、TURN 与管理后台都在仓库里，容器化部署，数据不必出自己机器 |

<a id="features"></a>

## 功能

**连接与身份**

- 9 位设备 ID + 连接密码，经信令服务配对。
- 局域网 IP 直连，默认端口 `52888`，不依赖中心服务。
- 可选受信设备白名单：密码之外再校验控制端设备密钥，仅知道 ID 与密码无法接入。
- 设备身份使用本机生成的密钥对，重装或换机后需重新配对。

**画面**

- Windows 采集后端按 DXGI → WGC → GDI 顺序回退，静态桌面由 WGC 空闲刷新兜底。
- 默认 H.264，按对端能力协商 H.265 / AV1；支持硬件编码与硬件解码路径。
- 多显示器切换、远程分辨率调整、帧率与画质偏好。
- 远端光标走独立 `cursor_state` 通道，由控制端自绘，避免帧内合成导致的双光标。

**会话控制**

- 键鼠注入、快捷键、相对鼠标（锁定指针，面向游戏）。
- 剪贴板文本同步、双向文件传输、目录浏览。
- 隐私屏、远端音频，按连接记录会话与登录状态。

**Web 控制端**

- 免安装，支持触摸手势、虚拟鼠标、虚拟键盘、文件面板、按设备记忆的滚轮方向。
- 与桌面端共用同一套信令与媒体协议，不额外维护第二套被控端实现。

**服务端**

- 设备身份、在线状态、会话事件、TURN 凭据、管理后台。
- 容器化部署，信令与 TURN 可分离；媒体是否直连由两端 ICE 结果决定。
- 按连接记录登录拒绝原因，日志可关联客户端诊断 ID。

**局域网唤醒**

- `wol-center/` 提供双网卡中继：一块网卡在内网发送唤醒包，另一块访问云端中继服务。

<a id="platforms"></a>

## 平台支持

| 平台 | 状态 |
| --- | --- |
| Windows 桌面端 | **控制端 + 被控端**。主要开发与验证平台，Windows 10+ x64 |
| Web 控制端 | **仅控制**。支持 WebRTC 的现代浏览器，免安装 |
| Linux / macOS 桌面端 | **控制端 + 被控端**。源码随上游保留，本仓库未做编译与运行验证 |
| `desktop/apps/cli`、`mcp` | 上游继承代码，当前不维护 |
| 业务服务（配对路由、设备绑定） | 闭源代码，不在本仓库 |

<a id="build"></a>

## 构建

依赖：Git、[Xmake](https://xmake.io) 3.1.1 或更新版本、对应平台的 C++ 工具链；Windows 另需 Visual Studio 2022 桌面 C++ 工作负载与 Windows SDK；Web 端需要 Node.js 20+。MiniRTC 已随仓库提供，无需初始化子模块。

```sh
git clone https://github.com/ChenZjut/Odesk.git
cd Odesk
```

**桌面端**

```sh
cd desktop
xmake f -y
xmake -y
```

产物在 `desktop/build/<平台>/<架构>/release/`，Windows 下为 `odesk.exe`。安装包、签名与 CI 配置见 [desktop/docs/BUILD.md](desktop/docs/BUILD.md)（[English](desktop/docs/BUILD_EN.md)）。

**服务端**

```sh
cd server
xmake -y
```

或直接容器化部署，环境变量见 `server/.env.example`：

```sh
docker compose -f server/compose.yaml up -d --build
```

**Web 控制端**

```sh
cd web
npm install
npm run build
```

产物为 `web/dist` 静态文件。建议由 nginx 与页面同源反向代理信令，避免多端口自签名证书在手机浏览器上不被信任。

<a id="quick-start"></a>

## 快速开始

### 按设备 ID 连接

1. **部署服务端。** 运行 `server/`，在其 `.env` 中填写公网出口地址与 TURN 配置。
2. **准备被控端。** 在需要被控的电脑上运行桌面客户端，等待状态变为「已连接服务器」，在「本机桌面」处记下设备 ID 与连接密码。
3. **发起连接。** 另一台电脑运行桌面客户端，或在浏览器打开已部署的 Web 控制端，输入设备 ID 与密码，等待画面出现。

被控端与信令服务必须使用同一套部署；升级时先更新服务端，再更新客户端。

<a id="lan-direct"></a>

### 局域网 IP 直连

1. 在双端打开桌面客户端，把左上角模式切换到 IP 直连；若按钮被隐藏，在「设置 → 通用 → 网络」中打开直连后保存。
2. 控制端填入被控端显示的 `IP:端口`，例如 `192.168.1.20:52888` 或 `[2001:db8::20]:52888`，端口省略时按 `52888` 处理。
3. 输入被控端当前的直连密码。

直连要求两端在同一局域网或 VPN 内网络可达，允许 TCP 与 UDP；直连会话不依赖信令服务，也不产出 TURN 中继。

<a id="trusted-devices"></a>

### 只允许受信设备（可选）

桌面端的受信设备限制默认关闭，开启后同时作用于 ID 连接与 IP 直连。

1. 控制端在「设置 → 通用 → 隐私 → 管理受信设备」中复制本机配对信息。
2. 被控端在同一对话框粘贴并添加，保存立即生效。
3. 被控端勾选「仅允许受信设备」并保存，之后按正常流程连接。

配对信息只含公钥、设备名与 ID，不含私钥与密码，应通过可信渠道交换。信任是单向的，双向控制需要在两端分别添加。

<a id="preview"></a>

## 界面预览

**桌面端主界面（ID 模式）**

<p align="center">
  <img src="desktop/docs/images/desktop-main-zh.png" width="800" alt="Odesk 桌面端 ID 模式主界面" />
</p>

**IP 直连模式**

<p align="center">
  <img src="desktop/docs/images/desktop-lan-zh.png" width="800" alt="Odesk 桌面端 IP 直连模式" />
</p>

**双向文件传输**

<p align="center">
  <img src="desktop/docs/images/desktop-files-zh.png" width="960" alt="Odesk 双栏文件传输面板" />
</p>

**会话与视频设置**

<p align="center">
  <img src="desktop/docs/images/desktop-stream-video-settings-zh.png" width="960" alt="Odesk 会话工具栏与视频设置" />
</p>

**Web 控制端**

<p align="center">
  <img src="desktop/docs/images/web-client.png" width="960" alt="Odesk Web 控制端" />
</p>

<a id="session"></a>

## 会话控制与设置

- 标题栏标签切换被控端显示器；视频设置可调整画质、帧率与远程分辨率，分辨率切换不需要断开重连。
- 工具栏提供隐私屏、远端音频与网络状态；剪贴板面板同步文本，文件面板做双向传输与目录浏览。
- 相对鼠标面向游戏：锁定指针并发送相对位移，按 Esc 退出。
- 被控端可只关闭物理显示器输出而不中断会话，适合远程办公时避免本地屏幕泄露。

<a id="unattended"></a>

## 无人值守

**Windows 无人值守。** 安装版可开启开机自启，服务以 SYSTEM 身份运行，因此锁屏与登录界面同样可以连接，登录后会话继续。服务默认手动启动，由客户端拉起；产物目录移动或重装后若服务未启动，用管理员权限执行：

```powershell
odesk.exe --service-repair
```

便携版与 Debug 构建不提供该开关，能力与限制见 [desktop/docs/USER_GUIDE.md](desktop/docs/USER_GUIDE.md)（[English](desktop/docs/USER_GUIDE_EN.md)）。

<a id="self-hosting"></a>

## 自托管

1. 在 `server/` 中把 `.env.example` 复制为 `.env`，设置 `EXTERNAL_IP`、`INTERNAL_IP`、`COTURN_AUTH_SECRET` 和 `COTURN_STATELESS_NONCE_SECRET`。`COTURN_PUBLIC_HOST` 留空时使用公网 IP。
2. 使用匹配的服务端镜像，固定 `ODESK_IMAGE` 版本并按[部署说明](server/docs/DEPLOYMENT.md)启动。在源码目录直接使用 Compose 时先运行 `docker compose config -q`，再运行 `docker compose up -d --no-build`。若需自建镜像，先按[源码构建步骤](server/docs/DEPLOYMENT.md#build)准备对应架构的 `dist/odesk_server`。
3. 客户端在「设置 → 通用 → 自托管」填入同一服务地址；控制端与被控端必须指向同一套服务。
4. Web 控制端建议由 nginx 与页面同源反向代理信令；使用自签证书时，需要同时导入当前用户与 `LocalMachine\Root`，否则以 SYSTEM 运行的后台服务无法完成 TLS 握手。

部署细节见 [server/docs/DEPLOYMENT.md](server/docs/DEPLOYMENT.md)（[English](server/docs/DEPLOYMENT_EN.md)），客户端侧见 [desktop/docs/SELF_HOSTING.md](desktop/docs/SELF_HOSTING.md)。

<a id="limits"></a>

## 已知限制

| 限制 | 说明 |
| --- | --- |
| 验证范围 | 主要验证 Windows 桌面端，另有 Web 和手机 Safari 分项验收。各项记录见[提交核对](docs/ODESK-ISSUES.md#已有验收证据) |
| 10-bit / BT.709 色彩 | CPU 回读路径固定走 BT.601，`ODESK_COLOR_709` 开关实测与默认档无差别，暂不生效 |
| 浏览器 HEVC 分辨率上限 | 浏览器 HEVC 常见上限为 level 3.1，1080p 会被压到 1320×742，因此默认编码档保持 H.264 |
| 中继带宽 | 0.4.3 原生中继每路视频目标上限 2.6 Mbps。3 Mbps 共用出口还要承担音频、重传和更新下载，实际画质以接收端为准。见[测试方案](docs/ODESK-ISSUES.md#当前排期与验收) |
| CLI / MCP | 继承自上游，当前不维护，不提供安装包 |
| 自动更新 | 安装版支持版本检查。应用内安装要求平台和安装路径受支持、构建嵌入公钥且清单验签通过。仅 Windows 支持空闲自动安装，便携版需手动替换。见[升级说明](desktop/docs/UPDATER.md) |

<a id="upstream"></a>

## 与 CrossDesk 的差异

`desktop/` 与 `server/` 以 [CrossDesk](https://github.com/kunkundi/crossdesk) 及其服务端为基座，按 GPL-3.0-only / LGPL-3.0 的义务公开，版权归上游作者。Odesk 的改动集中在：

| 范围 | 改动 |
| --- | --- |
| 品牌 | 名称、图标、默认信令地址、日志与安装包命名统一为 Odesk |
| 主题 | UI 走统一的品牌令牌文件，强调色为翡翠绿，支持浅色 / 深色 / 跟随系统 |
| 编码 | 默认档保持 H.264，避免浏览器 HEVC 的 level 上限把 1080p 压到 1320×742 |
| 光标 | 按会话选择光标呈现方式。Web 路径标记画面内嵌光标，避免浏览器再绘制一个指针 |
| Web 输入 | 为 Web 控制流放行 `text_input` 通道，浏览器可输入可打印字符与中文 |
| 更新入口 | 使用 Odesk 版本清单和下载地址。构建与发布配置见[升级说明](desktop/docs/UPDATER.md) |
| Web 控制端 | 上游为原生 JavaScript，本仓库为 React + TypeScript 重写，按协议语义实现，不逐文件搬运 |

`web/` 是 Odesk 自研实现，其余组件为上游衍生。

<a id="license"></a>

## 许可与合规

| 组件 | 许可 | 义务 |
| --- | --- | --- |
| `desktop/` | GPL-3.0-only | 分发二进制须同时提供对应源码并保留版权声明；修改版本需标注修改事实 |
| `server/`、`web/`、`wol-center/`、`firmware/` | LGPL-3.0 | 分发时附许可证文本与源码获取方式 |
| `desktop/deps/submodules/minirtc/` | LGPL-3.0-only | 对库本身的修改需公开；发布构建应动态链接并随包提供可替换的动态库 |

- 根 `LICENSE` 是组件许可索引，[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 记录第三方组件与未决项。
- NVIDIA SDK 示例与二进制受 SDK EULA 约束，尚未确认，不得进入发布包。
- 代码许可不包含 Odesk 名称、Logo、图标与域名。二次分发可保留代码，但必须移除 Odesk 品牌标识。

<a id="docs"></a>

## 文档与反馈

| 文档 | 内容 |
| --- | --- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 许可边界、构建与发布合规门禁 |
| [desktop/docs/README.md](desktop/docs/README.md) | 桌面端文档索引：构建、连接、会话、无人值守 |
| [desktop/docs/USER_GUIDE.md](desktop/docs/USER_GUIDE.md) | 用户指南：安装、连接、会话控制、设置 |
| [desktop/docs/FAQ.md](desktop/docs/FAQ.md) | 常见问题：连接失败、画面空白、权限、文件接收 |
| [server/docs/DEPLOYMENT.md](server/docs/DEPLOYMENT.md) | 服务端部署与运维 |
| [server/docs/ADMIN.md](server/docs/ADMIN.md) | 管理后台 |

桌面端「主菜单 → 反馈与建议 → 导出诊断日志」可取到完整日志。提 Issue 时请附上故障时间、两端操作系统与客户端版本、连接方式与复现步骤，并先检查日志与截图中是否包含隐私信息。欢迎在 [Issues](https://github.com/ChenZjut/Odesk/issues) 反馈问题或提交 PR。

## 致谢

感谢 CrossDesk 及其作者 JUNKUN DI 提供的客户端与服务端基座，感谢 MiniRTC 提供的媒体引擎，以及 WebRTC、libyuv、OpenH264、Opus 等第三方组件。
