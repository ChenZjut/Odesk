# Odesk

轻量远程桌面：一台 Windows 电脑常驻被控，另一台电脑或浏览器随时接进来。仓库包含桌面客户端、自建信令服务、浏览器控制端，以及配套的局域网唤醒中继与按键板固件脚本。

> **仓库状态：归档快照。** 本项目不再维护版本，也不接受 Issue / PR。当前内容为某一时点的完整代码备份，以开源形式发布，供留档与二次开发。

<div align="center">

[![License](https://img.shields.io/badge/license-GPL--3.0--only%20%7C%20LGPL--3.0-2ea44f)](#license)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Web%20%7C%20Server-lightgrey)](#platforms)

</div>

**目录**：[概览](#overview) · [功能](#features) · [预览](#preview) · [平台](#platforms) · [快速开始](#quick-start) · [IP 直连](#lan-direct) · [受信设备](#trusted-devices) · [构建](#build) · [仓库结构](#layout) · [会话控制](#session) · [无人值守与自托管](#unattended) · [常见问题](#faq) · [与上游的差异](#upstream) · [许可](#license) · [文档](#docs)

<a id="overview"></a>

## 概览

Odesk 把远程桌面拆成三个可独立部署的角色：被控端、控制端、信令与中继服务。

- **被控端**：桌面客户端常驻，负责采集屏幕、编码、注入键鼠、转发音频与文件。
- **控制端**：同一个桌面客户端的另一半，或免安装的浏览器控制端。
- **信令服务**：只做设备身份、在线状态、会话协商与 TURN 凭据下发，媒体流不经过服务端；能被穿透时两端直连，否则走中继。

媒体引擎为 [MiniRTC](https://github.com/kunkundi/minirtc)，基于 libnice、libsrtp、OpenH264/AOM/dav1d 与 libyuv，实现 ICE、DTLS、SRTP 与拥塞控制。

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

- 键鼠注入、快捷键、相对鼠标（游戏手柄式的锁定指针）。
- 剪贴板文本同步、双向文件传输、目录浏览。
- 隐私屏、远程音频、按连接记录会话与登录状态。

**Web 控制端**

- 免安装，支持触摸手势、虚拟鼠标、虚拟键盘、文件面板、按设备记忆的滚轮方向。
- 与桌面端共用同一套信令与媒体协议，不额外维护第二套被控端实现。

**服务端与部署**

- 设备身份、在线状态、会话事件、TURN 凭据、管理后台。
- 容器化部署，信令与 TURN 可分离；媒体是否直连由两端 ICE 结果决定。

**局域网唤醒**

- `wol-center/` 提供双网卡中继：一块网卡接内网发送唤醒包，另一块访问云端中继服务。

<a id="preview"></a>

## 界面预览

界面仍在调整，截图待补充。

<!-- 截图占位，设计定稿后替换为实际截图：
![桌面端主界面](desktop/docs/images/desktop-main-zh.png)
![会话与视频设置](desktop/docs/images/desktop-stream-video-settings-zh.png)
![Web 控制端](desktop/docs/images/web-client.png)
-->

<a id="platforms"></a>

## 平台支持

| 平台 | 状态 |
| --- | --- |
| Windows 桌面端 | **控制端 + 被控端**。主要开发与验证平台 |
| Web 控制端 | **仅控制**。支持 WebRTC 的现代浏览器，免安装 |
| Linux / macOS 桌面端 | **控制端 + 被控端**。源码随上游保留，本仓库未做编译与运行验证 |
| `desktop/apps/ios`、`android`、`harmony` | 上游继承代码，当前不维护，不提供安装包 |
| `desktop/apps/cli`、`mcp` | 上游继承代码，当前不维护 |
| 业务服务（配对路由、设备绑定） | 闭源代码，不在本仓库 |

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

<a id="build"></a>

## 构建

依赖：Git、[Xmake](https://xmake.io) 3.1.1 或更新版本、对应平台的 C++ 工具链；Windows 另需 Visual Studio 2022 桌面 C++ 工作负载与 Windows SDK；Web 端需要 Node.js 20+。MiniRTC 已随仓库提供，无需初始化子模块。

**桌面端**

```sh
cd desktop
xmake f -y
xmake -y
```

产物在 `desktop/build/<平台>/<架构>/release/`，Windows 下为 `odesk.exe`。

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

<a id="layout"></a>

## 仓库结构

```
Odesk/
├── desktop/                桌面客户端（控制端 + 被控端）
│   ├── apps/desktop/       主程序：GUI、会话、采集、编码、输入、配置
│   ├── apps/{ios,android,harmony,cli,mcp}   上游继承，未维护
│   ├── libs/               wire 协议层与 controller 控制会话
│   └── deps/submodules/minirtc/             媒体引擎（随仓库提供）
├── server/                 信令、设备身份、在线状态、TURN 凭据、管理后台
├── web/                    浏览器控制端（React + TypeScript）
├── wol-center/             局域网唤醒中继与配套网页
├── firmware/               Luckfox S2 按键板固件脚本
└── docs/                   计划与架构约束
```

一次连接的大致路径：两端向信令服务登录并加入同一会话 → 交换 offer/answer 与 ICE 候选 → 建立 DTLS/SRTP → 视频、音频、控制、文件、剪贴板各走独立数据通道。信令只负责协商，媒体与数据直连或在 TURN 中继上传输。

<a id="session"></a>

## 会话控制

- 标题栏标签切换被控端显示器；视频设置可调整画质、帧率与远程分辨率，分辨率切换不需要断开重连。
- 工具栏提供隐私屏、远端音频与网络状态；剪贴板面板同步文本，文件面板做双向传输与目录浏览。
- 相对鼠标面向游戏：锁定指针并发送相对位移，按 Esc 退出。
- 被控端可只关闭物理显示器输出而不中断会话，适合远程办公时避免本地屏幕泄露。

<a id="unattended"></a>

## 无人值守与自托管

**Windows 无人值守。** 安装版可开启开机自启，服务以 SYSTEM 身份运行，因此锁屏与登录界面同样可以连接，登录后会话继续。服务默认手动启动，由客户端拉起；产物目录移动或重装后若服务未启动，用管理员权限执行：

```powershell
odesk.exe --service-repair
```

**自托管部署。**

1. 将 `server/.env.example` 复制为 `.env`，至少填写 `EXTERNAL_IP`、`COTURN_PUBLIC_HOST` 与 `COTURN_AUTH_SECRET`。
2. 启动服务：`docker compose -f server/compose.yaml up -d --build`。
3. 客户端在「设置 → 通用 → 自托管」填入同一服务地址；控制端与被控端必须指向同一套服务。
4. Web 控制端建议由 nginx 与页面同源反向代理信令；使用自签证书时，需要同时导入当前用户与 `LocalMachine\Root`，否则以 SYSTEM 运行的后台服务无法完成 TLS 握手。

<a id="faq"></a>

## 常见问题

| 现象 | 排查方向 |
| --- | --- |
| 客户端提示「服务器拒绝了本机设备 ID」 | 设备密钥或签名域与服务端不一致，清掉本机 `trusted-devices` 目录后重新配对 |
| 服务不启动，信令完全无连接 | 检查服务的 `ImagePath` 是否仍指向旧产物目录，用 `--service-repair` 修复 |
| Web 端 1080p 只能到 1320×742 | 浏览器 HEVC 常见上限为 level 3.1，保持 H.264 编码档即可 |
| 中继模式下画面糊、帧率起不来 | 公网带宽与 coturn `max-bps` 限制；1080p 需要 8–10 Mbps 以上可用带宽 |
| 手机浏览器连不上信令 | 信令需与页面同源反代，多端口自签证书不会被手机浏览器信任 |

<a id="upstream"></a>

## 与 CrossDesk 的差异

`desktop/` 与 `server/` 以 [CrossDesk](https://github.com/kunkundi/crossdesk) 及其服务端为基座，按 GPL-3.0-only / LGPL-3.0 的义务公开，版权归上游作者。Odesk 的改动集中在：

| 范围 | 改动 |
| --- | --- |
| 品牌 | 名称、图标、默认信令地址、日志与安装包命名统一为 Odesk |
| 主题 | UI 走统一的品牌令牌文件，强调色为翡翠绿，支持浅色 / 深色 / 跟随系统 |
| 编码 | 默认档保持 H.264，避免浏览器 HEVC 的 level 上限把 1080p 压到 1320×742 |
| 光标 | 关闭主机端帧内光标合成，光标统一走 `cursor_state` 通道由控制端自绘 |
| Web 输入 | 为 Web 控制流放行 `text_input` 通道，浏览器可输入可打印字符与中文 |
| 更新入口 | 关闭上游版本检查与赞助、反馈等外链 |
| Web 控制端 | 上游为原生 JavaScript，本仓库为 React + TypeScript 重写，按协议语义实现，不逐文件搬运 |

`web/` 是 Odesk 自研实现，其余组件为上游衍生。

<a id="license"></a>

## 许可与合规

| 组件 | 许可 | 义务 |
| --- | --- | --- |
| `desktop/` | GPL-3.0-only | 分发二进制须同时提供对应源码并保留版权声明；修改版本需标注修改事实 |
| `server/`、`web/`、`wol-center/`、`firmware/` | LGPL-3.0 | 分发时附许可证文本与源码获取方式 |
| `desktop/deps/submodules/minirtc/` | LGPL-3.0-only | 对库本身的修改需公开；发布构建应动态链接并随包提供可替换的动态库 |

- 根 `LICENSE` 是组件许可索引，`THIRD_PARTY_NOTICES.md` 记录第三方组件与未决项。
- NVIDIA SDK 示例与二进制受 SDK EULA 约束，尚未确认，不得进入发布包。
- 代码许可不包含 Odesk 名称、Logo、图标与域名。二次分发可保留代码，但必须移除 Odesk 品牌标识。

<a id="docs"></a>

## 文档

| 文档 | 内容 |
| --- | --- |
| `docs/ODESK-PLAN.md` | 主计划、进度快照与里程碑 |
| `docs/ARCHITECTURE.md` | 许可边界、构建与发布合规门禁 |
| `desktop/docs/` | 桌面端构建、连接、会话、无人值守与自托管说明 |
| `server/docs/` | 服务端部署与管理后台说明 |

## 致谢

感谢 CrossDesk 及其作者 JUNKUN DI 提供的客户端与服务端基座，感谢 MiniRTC 提供的媒体引擎，以及 WebRTC、libyuv、OpenH264、Opus 等第三方组件。

<!-- 界面截图待设计定稿后补充：
![桌面端主界面](desktop/docs/images/desktop-main-zh.png)
![会话界面](desktop/docs/images/desktop-stream-video-settings-zh.png)
-->
