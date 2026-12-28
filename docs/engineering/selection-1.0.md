# 02B · Odesk 1.0 技术选型

[开发排期](plan-1.0.md#next) · [行为约束](session-1.0.md#handoff) · [开源对照](baseline-review.md#references) · [产物基线](#size) · [传输](#transport) · [编解码](#codec) · [采集与呈现](#graphics) · [界面](#ui) · [小服务器](#node) · [验证和成本](#gates)

**03A–03C 进度。** [原生 CI 与回放](plan-1.0.md#03a-status)已覆盖 Windows x64、macOS arm64、Linux x64 和 arm64。03A 覆盖 SDK 运行时、独立 H.264 往返和匿名模拟。[03B 消息契约](protocol-1.0.md)和[03C 匿名回放](plan-1.0.md#03c-status)已通过四平台五组原生 CI。真实端到端互通、首帧、待机、功耗和容量待测。06C 决定是否继续主路线，13B 用同条件数据定版。平台能力在 17–18 和集中真机验收后逐项开放。

| 决策 | 首选 | 什么结果会改变选择 |
| --- | --- | --- |
| 自研范围 | OdeskRTC 拥有设备与授权、会话、屏幕帧、输入、每路画质与公平分配、异常恢复和可观测性。三端沿用 C++ 工程和 xmake，Web 用同一消息契约 | 传输后端可替换，业务逻辑不得依赖某个库的对象或线程。0.4.x 独立作对照，1.0 不交付 MiniRTC 过渡版 |
| 传输 | 桌面优先验证原生 libwebrtc，浏览器内建 WebRTC，直连优先，保留 coturn。只发布一套桌面后端 | 先量构建与体积。如果跨端打包、限速、硬件帧或恢复过不了关，改验 libdatachannel + libnice，必须补齐收发和拥塞反馈 |
| 编解码 | H.264 先通，H.265、AV1 按双方实效择优，桌面 Opus 双向，Web 接收系统声。平台硬件优先，保留可复现的 H.264 软件路径 | 能启动但持续过慢、实际为软件、切屏不恢复，都降低该路径优先级。新格式须有真实接收证据 |
| 屏幕与呈现 | Windows 先 DXGI → D3D11，Mac 用 ScreenCaptureKit → Metal，Linux 分 X11 与 Wayland，先 EGL / GL，Web 直接显示视频轨 | 先确保普通内存路径可诊断，再验证 GPU 互通。隐私、身份或系统许可失效立即停发 |
| 界面 | 桌面保留 Slint 做工作台，视频单独呈现，系统助手负责机主确认与停止。Web 先拆现有 React + Vite | 只在同等功能下换框架。若框架阻塞平台交互，先替换问题窗口。首屏不达标再试独立连接页 |
| 部署 | 2 核、2 GB、3 Mbps 单机只做控制面、静态资源和必要转发 | 出口优先保障控制和声音。按实测把下载、TURN 节点分别扩出，首连不新增云服务 |

<a id="size"></a>

## 1. 先找出体积在哪里

本地 `.work/ci-5a9b55a/packages/` 的 v0.4.3 构建，8 个文件与随包 SHA256SUMS 一致。表中下载按文件长度，解包按便携 ZIP 或标准 deb 的 data.tar.xz 内常规文件求和。单位 MiB。Windows 和 Mac 的安装包、便携包各算一次，Linux 每个架构只取标准版。

| 平台 | 下载 | 解包合计 | MiniRTC | Slint | 主程序 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Windows x64 | 安装 23.27 / 便携 32.23 | 74.61 | 29.09 | 14.69 | 22.81 |
| Mac arm64 | pkg 26.75 / 便携 26.75 | 58.85 | 20.47 | 18.80 | 16.33 |
| Linux amd64 | deb 24.30 | 84.70 | 32.56 | 23.15 | 24.07 |
| Linux arm64 | deb 22.32 | 76.35 | 28.02 | 20.73 | 23.13 |

旧表 Linux 的 48.62 / 44.64 MiB 是各含标准版和虚拟桌面版的 CI 合集。Windows 便携包中 MiniRTC 和 Slint 压缩条目分别约 11.71、7.16 MiB，Mac 约 9.13、9.07 MiB。新引擎还需包含传输和媒体依赖，不能把删除旧 DLL 的大小直接当作收益。Linux 另记干净系统拉取的依赖，四端都分列下载、落盘和工作集。

**先做减法的顺序**　03A 建立同一工具链的五列增量清单，先量空壳、最小界面、链接传输库。04C 验真实连接，05A–06C 补 H.264 与测试音轨，09A、12A 补可选格式与真实设备。未接入列标缺测，不能填零。检查是否双带 TLS、SCTP、音视频库、色彩转换和两套图形运行时。保留发布优化、同等符号剥离、授权文件、无驱动回退和必要服务。将调试符号单列归档。待机分别测主窗、托盘、服务、便携、无订阅的桌面墙，统计整个进程树，不以包体推断 CPU 或内存。按 [M6](plan-1.0.md#metrics) 复核超过 10% 的增长。

<a id="transport"></a>

## 2. 传输选一条可长期维护的路

当前[入口分流](../../desktop/deps/submodules/minirtc/src/pc/peer_connection.cpp#L505)用直连条件和远端 ID 中的 web 字样区分原生连接和 DataChannelConnection。[构建清单](../../desktop/deps/submodules/minirtc/xmake.lua#L109)含 libdatachannel、libnice、媒体库等。[本地适配](../../desktop/deps/submodules/minirtc/thirdparty/libdatachannel/xmake.lua#L14)涉及退出、代理、多 STUN 和强制中继等。本地 libnice 补丁目录有 21 个文件，需按目标构建逐一确认是否启用。新协议明确协商能力，ID 只用于定位。保留这些行为的回归用例，逐条判定上游已覆盖、需适配或已取消。

### 2.1 等功能比较

下表包体与空闲项为**成本来源和待测点**。比较要含双向音视频、键鼠、文件、浏览器互通、LAN 离线、代理、TURN 和恢复，不能拿仅能发送视频的示例与完整客户端作大小排名。人日是单人集成风险预估，仅用于决定何时停止试验。

| 路径 | 能力与补齐工作 | 包体、待机及三端维护 | 许可入口与处置 |
| --- | --- | --- | --- |
| A · [原生 libwebrtc](https://webrtc.googlesource.com/src/+/refs/heads/main/api/peer_connection_interface.h) + 浏览器内建 | 双向媒体、数据通道、ICE / TURN、RTCP、抖动处理、[拥塞估计](https://webrtc.googlesource.com/src/+/refs/heads/main/modules/congestion_controller/goog_cc/)和[发包调度](https://webrtc.googlesource.com/src/+/refs/heads/main/modules/pacing/)有现成实现。仍需自接信令、屏幕帧、设备与额度 | GN 工具链、第三方归档和音视频模块可能较重。测工厂常驻线程、服务冷启和回调清理。三端共用一个模块内部的适配器 | [BSD 风格许可](https://webrtc.googlesource.com/src/+/refs/heads/main/LICENSE)，依赖逐项审。先试。构建、配额或帧接口受阻时转 B |
| B · [libdatachannel](https://github.com/paullouisageneau/libdatachannel) + [libnice](https://libnice.freedesktop.org/) | 提供 ICE、DTLS、SRTP、SCTP 和[媒体处理组件](https://github.com/paullouisageneau/libdatachannel/blob/master/include/rtc/rtc.hpp)。要自己接解码播放时钟、双向音频、统计、丢包反馈、估计与发包闭环 | 比较补齐后总量，包含 GLib、加密库和媒体实现。测事件循环、定时器与退出。预计额外 20–40 人日，三端共同维护实时协议行为 | MPL-2.0，libnice 另核 LGPL / MPL。作为可替换后端小样，若靠长期私有协议分支才能互通就淘汰 |
| B 的 [libjuice](https://github.com/paullouisageneau/libjuice) 变体 | UDP 组可比较。按[官方配置限制](https://github.com/paullouisageneau/libdatachannel/blob/master/DOC.md)，代理和客户端到 TURN 的 TCP / TLS 依赖 nice，nice 又忽略 bindAddress 和 enableIceUdpMux。这里的 TCP / TLS 指客户端到 TURN 的连接，中继向对端仍走 UDP。需再核对 Odesk 补丁改变了哪些行为 | 可少带 GLib，须测多网卡、VPN、空闲套接字与中继失败。补齐缺项需改 ICE 层，预留 5–10 人日仅做可行性试验 | MPL-2.0。受限网能力未补齐前排除。不能用 UDP 跑通代替代理、TURN TCP / TLS 或 ICE-TCP 各自的验证 |
| C · 原生专用传输 + 单独 WebRTC 路径 | [TailRTC](https://github.com/LewisOrton/tailremote/blob/main/tailrtc/README.md)可借鉴编码帧交接、音频调度和预分配。当前范围缺 TURN 及原生媒体接收。自研 UDP / QUIC 仍需浏览器媒体互通 | 两套协议、恢复、反馈和兼容回归。即使按需只开一路仍需带两套实现。估计新增 40–80 人日以上，长期两套维护 | TailRTC 标明 AGPL，按仓库约束只研究机制。只有 A/B 都无法满足经验证的低延迟需求才重开 |
| [GStreamer webrtcbin](https://gstreamer.freedesktop.org/documentation/webrtc/) | 有媒体管线与 WebRTC，需配齐元素、驱动互通、数据和反馈。先测 Linux 专项 | 插件、扫描缓存、管线线程、三端打包差异。估 8–15 人日验证三端最小插件集 | [核心 LGPL，插件逐项审](https://gstreamer.freedesktop.org/documentation/frequently-asked-questions/licensing.html)。若系统管线只在单端有收益，仅保留在该平台实验 |
| [Pion](https://github.com/pion/webrtc) | 可用 Go 做 WebRTC，对当前 C++ 媒体还要接编码、音频时钟、拥塞控制及跨语言回调 | Go 运行时、回收和缓冲所有权要新增观测。估 10–20 人日只做跨端桥接，另补媒体。独立进程还增加 IPC | MIT。适合独立测试对端，现阶段不进客户端或云端媒体路径 |

**为什么优先 A。** 当前最难独立保证的是高丢包下声音与控制不断、视频能恢复、同一宿主同时服务浏览器与原生端。A 把这三种场景放在同一套媒体反馈机制下，优先验证它能否满足轻量约束。B 的优势在于可以直接控制编码帧和调度，尤其适合已有平台编码器。如果 A 在相同功能下超过 M6 的 10% 复核线，先拆解重复依赖。裁剪后仍明显超出且 M2–M5 无对应收益，启动 B 的同条件小样。未补齐功能的 B 不得直接替换 A。

**为何不先换 QUIC。** [WebTransport](https://www.w3.org/TR/webtransport/)需要可达的服务端点，媒体分包、修复、同步和播放仍需另做。让公网节点承接每台设备的视频会损失现有直连优势。首版让浏览器与桌面宿主直接协商 WebRTC，不新增常驻媒体网关。

### 2.2 先验证最容易推翻 A 的四件事

1. **工具链可复现。** 本轮看到的[上游树](https://webrtc.googlesource.com/src/+/refs/heads/main/)头为 `ccd2657c2951`，仅作检索线索。03A 另锁可构建提交、DEPS、GN 参数、编译器、补丁、导出符号、包摘要和许可清单。Windows 核对 clang-cl 与 [H.264 / H.265 构建开关](https://webrtc.googlesource.com/src/+/refs/heads/main/webrtc.gni)，Mac 核部署目标，Linux 核 amd64 / arm64 和 glibc。GN / Ninja 独立出库供 xmake 消费。统一工具链和运行库，无法保证 C++ ABI 时仅传窄 C 接口、带释放回调的句柄和定宽值。CI 不在用户启动时下载工具链。

<a id="sdk03"></a>

**03A 的构建选择和许可范围**

| 输入与来源 | 验证证据 | 分发和后续条件 |
| --- | --- | --- |
| [主线 M161](../../next/webrtc.lock.json) · [构建配方](https://github.com/shiguredo-webrtc-build/webrtc-build/blob/8d443add832343dfb2e7c0c1b27318a8d74a9e71/run.py#L1603-L1614) | 四架构各自核对归档、静态库、源码提交和 NOTICE。只在[适配器](../../next/adapters/webrtc/runtime.cpp)调用 SSL 初始化、当前线程绑定和释放，C 接口不传 SDK 对象 | [构建工具许可](https://github.com/shiguredo-webrtc-build/webrtc-build/blob/8d443add832343dfb2e7c0c1b27318a8d74a9e71/LICENSE)为 Apache-2.0。WebRTC 的 [LICENSE](https://webrtc.googlesource.com/src/+/4861d8c0bf592de7af462ca4f507f86f9f281796/LICENSE)、[PATENTS](https://webrtc.googlesource.com/src/+/4861d8c0bf592de7af462ca4f507f86f9f281796/PATENTS) 和各静态依赖分别核验。发行前按实际链接组件复核全部通知、对应源码及专利范围 |
| [Mac 13 专项 M140](../../next/webrtc-macos13.lock.json) · [上游最低系统变更](https://github.com/shiguredo-webrtc-build/webrtc-build/commit/b545512590) | M161 的 3,653 个对象中 3,441 个要求 14.0。M140 的 3,278 个对象均标 12.0，校验目标设为 13.0。两组独立构建，检查最终 Mach-O 文件 | 历史版本只验证兼容性，禁止做自动回退或混合链接。目标仍为同一维护版本覆盖 13 和较新系统。[05B](receiver-1.0.md)使用独立通道与系统解码，未链接上述 SDK。统一版本的源码重建与代价评估仍待 06C 复核，18A 在 13 真机核验动态加载、权限与图形栈，失败按 B 路线复估 |
| [OpenH264 2.7.0 源码](../../next/openh264.lock.json) · [BSD-2-Clause 原文](https://github.com/cisco/openh264/blob/1bca62311e447fd9c39fc93de2c4b96cd5ce971c/LICENSE) | 两套 SDK 都关闭内置 H.264。隔离测试目标按上游 Meson 清单编译通用 C++ 源，验证受限基线编码和解码。产品进程不加载该测试库 | [Cisco FAQ](https://www.openh264.org/faq.html)区分源码自建和 Cisco 分发的二进制。不能将其二进制授权条件套用到自编版本。本轮无产品分发许可结论。[05A](sender-1.0.md)独立验证目标接入 OpenH264 软件路径，硬编另验，06C 另验浏览器协商与传输 |

[输入和结果摘要](../testing/03a-native.json)的补丁指纹按配方列出的目标顺序拼接原始字节后取 SHA-256。源码 DEPS 与 SDK 内的部署目标文件同名，分别记录。配方选择 Release、静态组件、RTTI、关闭示例和内置 H.264。上游配方、补丁与源码依赖已经核对，CI 使用校验过的预编译库。尚未用固定 depot_tools、编译器和 GN/Ninja 从头生成同一库。重建时应归档 `args.gn`、实际工具链、补丁差异、导出符号和链接清单，再复跑五组验证。现有 CI 只保留诊断记录及许可文件，不能作为安装包通道。

**04C 窄验证。** 两个既有运行时目标保持不变。锁定的 Chromium C++ 库和本机标准库之间还没有可复现的对象边界。[04C](path-1.0.md)单独用 libdatachannel v0.25.0 的 C 接口与 libjuice 验双端控制，未混合链接，也未把 B 路线定为发行后端。[06C](integration-1.0.md) 已验证原生双向测试轨、浏览器原生收轨、控制、文件片段和强制 UDP TURN。[07A](routing-1.0.md) 沿用 B 并实测了双栈直连、端口映射和 UDP TURN 回退。客户端到 TURN 的 TCP/TLS 由端侧转接，在本地夹具验证，未改变 libjuice 原生能力。B 继续作为开发主线，A 保留独立运行时对照。仍须验证 macOS 13 实机、真实双机、队列与恢复、整机负载及分发许可，13B 定版。
2. **路径独立。** 同一后端比较在线 ID 和断公网 LAN IP。后者走已有本地监听与身份校验，仅交换本地候选，不能等公网 DNS、STUN 或云许可。另测多网卡、IPv6、代理、仅 TURN、换网重建、转直连。记录信令、候选对、媒体首帧、输入回执四个时点。信令断但媒体活跃时按原授权期限处理。仅统计断流不能归因为 VPN。
3. **限制可执行。** 库拥有网络估计、重传和媒体发包。Odesk 按设备、场景、授权和节点份额设上界，在采集、编码和数据入队前执行。对齐 [RTP 编码上限](https://webrtc.googlesource.com/src/+/refs/heads/main/api/rtp_parameters.h)、[SetRates 回调](https://webrtc.googlesource.com/src/+/refs/heads/main/api/video_codecs/video_encoder.h)、发出字节、修复量和队列年龄。02A 的降档与试升只改变应用上界。库已因网络收紧且队列在下降时，禁止把同一损失再乘一次降幅。应用放宽也不能强迫编码器突破库当前分配。不能把目标码率当硬限速，也不能在库外再开同周期升降档。若必须侵入多个上游模块才能阻止长期超额，记录差异并转 B 对照。
4. **退出可证明。** 会话串行处理决定，网络、编解码、UI 队列只交带代次的事件。按 [02A 编号](session-1.0.md#messages)检查 A/S/G/R/P/D，重连后旧路径不能污染新统计。先关发布与输入，再取消任务、解除回调、排空在途引用、归还设备。不能在 UI 线程同步等它自己要执行的回调。20 次取消、失败、重进后核对剩余对象。

### 2.3 输入和文件如何共处

按 [RTCDataChannel 语义](https://www.rfc-editor.org/rfc/rfc8831.html)分可靠有序的权限、按键与回执，可合并的移动和独立可靠文件流。移动带序号、屏幕版本和来源，点击带最终坐标，抬键不依赖最后一次移动。大文件先拆小块，由对端可收额度、实际协商消息上限和本地队列共同限制。首试每块上限 16 KiB，测 4 / 16 / 64 KiB 对输入尾延迟的影响。仅同 S 短断后核对身份、文件版本、已确认偏移与当前权限再恢复，不能重放旧输入。

不同通道仍会共享 SCTP 关联和路径，视频调度器也不能代管所有文件流量。复用 [Web 水位观测](../../web/src/remoteSession.ts#L1280)，高水位停读磁盘、低水位轮转，控制积压立即停后台。测无消息交织时的大块阻塞。12B 若仍饿死按键，再比较独立连接并把新增 ICE、TURN 分配与内存一并计价。独立传文件无需启动采集或麦克风。

<a id="codec"></a>

## 3. 编解码按完整链路选择

[09A 实现与实测](codecs-1.0.md) 已接入独立试运行、双向能力交集、实际画面与回退。可选 FFmpeg 进程仅供研发验证，不随基础构建发布。 [09B 纹理验证](gpu-1.0.md)记录 D3D11 输入与内存输入的差别，AMF、QSV 实机及发布许可仍待验证。

[现有编码工厂](../../desktop/deps/submodules/minirtc/src/media/video/encode/video_encoder_factory.cpp#L57)和[解码工厂](../../desktop/deps/submodules/minirtc/src/media/video/decode/video_decoder_factory.cpp#L62)有方向差异。H.264 有 OpenH264 软件路径，HEVC 的 NVIDIA、Windows 媒体框架或 VideoToolbox 均不可用时可能没有编码器，AV1 可能落到 SVT 软件编码。目录里有 AMF 代码不能证明 Windows 工厂实际选用了它。保留失败场景与真实后端记录，移除靠厂牌推测能力和静默切成高负载软编的行为。

| 候选 | 用途、成本及分发边界 | 失败与退出 |
| --- | --- | --- |
| H.264 | 首个互通格式。按 [RFC 7742](https://www.rfc-editor.org/rfc/rfc7742)核对浏览器 H.264 受限基线与 VP8。检查 profile、level、分包模式和参数集。优先系统硬件，软件对照 [OpenH264](https://www.openh264.org/faq.html) | 自构建与 Cisco 发布的二进制分开审，记录实际解码依赖。禁止因软件路径重带整套框架。低配按实测像素率限帧。无共同格式明确提示，另测 VP8 作为浏览器兼容备选 |
| H.265 / HEVC | 双端硬件可持续时与 H.264 同出口同素材比较文字、滚动和耗电。编译开关、SDP、系统能播放文件均不足以证明 RTC 互通 | 缺收端、关键帧失败或切屏黑屏时先试同格式可用后端，再协商 H.264。首版不捆绑通用 HEVC 软编，单审平台与分发条件 |
| AV1 | 优先硬件。评估 [dav1d](https://github.com/VideoLAN/dav1d) 软件解码和 [libaom](https://aomedia.googlesource.com/aom/+/refs/heads/main/LICENSE) 参考路径，SVT-AV1 留作桌面离线成本对照。查库内是否已有同功能实现 | 单列初始化时间、持续解码、功耗、浏览器收发能力。软编达不到实时预算就不自动启用。避免同时带多套软件编解码器，审 BSD 类许可及附带条款 |
| [FFmpeg](https://ffmpeg.org/legal.html) 整体适配 | 覆盖格式和设备较广，可做离线参考和必要的单一解码适配。配置影响体积、许可及依赖 | 比较系统 API 与裁剪构建。核对 LGPL / GPL、外部库和 nonfree 标志。已有可用路径时不再附带一份，禁止引入不可分发组合 |
| [Opus](https://opus-codec.org/license/) | 按 [RTC 音频要求](https://www.rfc-editor.org/rfc/rfc7874)先做系统声和反向麦克风两路独立授权。优先复用库内实现。分开测静音、回声处理、5.1 下混与爆音 | 静音播放、停发系统声、停麦分别生效。未授权不打开录音设备，音频失败允许保留视频。驱动安装和软件编码单独打包验收 |

### 平台实现顺序

| 平台 | 首选与对照 | 为什么这样排 |
| --- | --- | --- |
| Windows | 先用 [Media Foundation 硬件 MFT](https://learn.microsoft.com/en-us/windows/win32/medfound/hardware-mfts) + 同适配器 D3D11。对照 [NVENC](https://docs.nvidia.com/video-technologies/video-codec-sdk/13.0/nvenc-video-encoder-api-prog-guide/index.html)、[AMF](https://github.com/GPUOpen-LibrariesAndSDKs/AMF)、[oneVPL](https://github.com/intel/libvpl) | 统一系统路径减少发行依赖。厂商 API 可细调延迟和纹理交接，但多三套版本、驱动、授权与异常恢复。分别测旧 AMD、Intel 核显、NVIDIA 新旧驱动和双显卡。只保留能消除故障或改善 M3/M4 的专用路径 |
| macOS | [VideoToolbox 低延迟模式](https://developer.apple.com/videos/play/wwdc2021/10158/)与普通实时模式对照，先复用 CVPixelBuffer，编解码分别查实际硬件 | 系统框架随系统提供。测试 macOS 13 与较新系统、切分辨率、睡眠恢复和热降频。低延迟属性不支持就撤销该属性重试，不能无限重建 |
| Linux | [VA-API](https://github.com/intel/libva) 按驱动、节点权限、profile 和格式实探，独显另验厂商后端。amd64 / arm64 分列，先保 H.264 软件路径 | 系统驱动不进包。DMABUF 不兼容时测有界拷贝。不能把 x86 驱动能力推给 ARM，也不能把能解码列成能编码 |
| Web | [现有 RTCPeerConnection](../../web/src/remoteSession.ts#L2387) 收视频、按许可[播放系统声](../../web/src/SessionView.tsx#L1768)，传输入与文件。反向音频以原生测试对端验证，不在 1.0 Web 请求麦克风权限。记录实际 codec、入站解码与显示 | 浏览器自带媒体栈。改用 [WebCodecs](https://www.w3.org/TR/webcodecs/) 需另管压缩帧交接与同步。另带 WASM 软解增加下载，首版均不引入。按浏览器、系统及硬件逐个标支持范围 |

通过原生 [编码器工厂](https://webrtc.googlesource.com/src/+/refs/heads/main/api/video_codecs/video_encoder_factory.h)和[解码器工厂](https://webrtc.googlesource.com/src/+/refs/heads/main/api/video_codecs/video_decoder_factory.h)接入。先验证格式可协商、RTP 封包和接收可用，再验证工厂能接纹理、响应速率与关键帧请求。每组记录初始化 → 首个关键帧 → 解码 → 呈现 → 持续运动 → 改尺寸 → 重建。硬件会话按需创建，撤销或最后订阅退出后释放，负结果只在对应设备、驱动与会话范围有效。兼容限制由用户明确指定时不能擅自改格式。

**复现 Mac 控 Win 中继低帧**　按 [M4](plan-1.0.md#metrics) 固定目标、实际编码器、屏幕和路由，分别跑 30 / 60 请求的冷启动、同档重进、切档再切回、静止转滚动和 3 → 1 → 3 Mbps。H.264、HEVC、AV1 逐一做，有缺项记原因。每秒对齐源变化、采集、编码、发出、到达、解码、呈现和每项限制。源有变化而采集低先查唤醒，编码排队查设备，发送低查额度和拥塞，接收正常但呈现低查解码与窗口。按[有效目标](session-1.0.md#adaptive)恢复，不能拿起步 10 帧作长期上限。单独标记切 VPN 的时间窗。只有同条件独立证明能跑 30 时才要求 10 秒内连续 5 秒达到 27 fps。

<a id="graphics"></a>

## 4. 采集和渲染共同决定一次画面延迟

沿用系统能力和已有故障用例。用 [WebRTC DesktopCapturer](https://webrtc.googlesource.com/src/+/refs/heads/main/modules/desktop_capture/) 做统一接口对照，先查每个平台实际返回的内存类型、游标、损伤区域、切屏和授权。若统一入口会强制读回或丢失屏幕身份，只留作软件参考。不为接入传输而替换已稳定的平台处理。

| 系统 | 采集选择、失败与恢复 | 解码到窗口的选择与退出 |
| --- | --- | --- |
| Windows | 对照[现有策略](../../desktop/apps/desktop/src/platform/windows/screen_capturer/capture_backend_policy.h)。全屏优先 [DXGI Duplication](https://learn.microsoft.com/en-us/windows/win32/direct3ddxgi/desktop-dup-api)，窗口或不适用时试 [WGC](https://learn.microsoft.com/en-us/windows/uwp/audio-video-camera/screen-capture)，合规时才用 GDI。按 [AcquireNextFrame](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_2/nf-dxgi1_2-idxgioutputduplication-acquirenextframe) 区分静态超时与访问丢失。游标短暂改变不轮换后端，设备丢失先重查布局与授权 | 对比[现有 WGL 互通](../../desktop/apps/desktop/src/platform/windows/gui/d3d11_opengl_video.cpp#L53)与 D3D11 [翻转模型](https://learn.microsoft.com/en-us/windows/win32/direct3ddxgi/dxgi-flip-model)及[等待对象](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_3/nf-dxgi1_3-idxgiswapchain2-getframelatencywaitableobject)。先验同 GPU。共享锁超时、跨卡与设备重置走有限拷贝或重建，UI 不等锁 |
| macOS | 复用 [ScreenCaptureKit 入口](../../desktop/apps/desktop/src/platform/macos/screen_capturer/screen_capturer_sck_impl.mm#L68)，按[系统采集接口](https://developer.apple.com/videos/play/wwdc2022/10155/)验像素尺寸、显示器变化、权限撤销。限制在途表面，后台按订阅降频 | 复用 [CVMetalTextureCache → Metal](../../desktop/apps/desktop/src/platform/macos/gui/metal_video_renderer.mm#L448)，GPU 完成再还表面。纹理格式不兼容时转普通内存。测 Retina 比例、全屏切换、休眠和退出 |
| Linux X11 | 保留 [XShm / XGetImage](../../desktop/apps/desktop/src/platform/linux/screen_capturer/screen_capturer_x11.cpp#L98) 路径。共享内存不可用时测 CPU 和像素率上限。登录界面与登录后重新确认会话归属 | 对照[原 OpenGL 呈现](../../desktop/apps/desktop/src/platform/common/gui/opengl_video_renderer.cpp)和 EGL 导入。显示服务重启后旧窗口与旧屏标识失效 |
| Linux Wayland | [ScreenCast](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.ScreenCast.html) 与 [RemoteDesktop](https://flatpak.github.io/xdg-desktop-portal/docs/doc-org.freedesktop.portal.RemoteDesktop.html) 授权分开，PipeWire 接帧。拒绝、撤销、无门户都不借 XWayland 扩权 | 核对 [DMABUF](https://docs.pipewire.org/devel/page_dma_buf.html) 与 [EGL 修饰符](https://registry.khronos.org/EGL/extensions/EXT/EGL_EXT_image_dma_buf_import_modifiers.txt) 的格式、平面、步长和同步。不能导入时协商可读缓冲。测最小化、缩放和恢复 |
| 浏览器控制端 | 不申请本地屏幕采集。视频、授权输入与首个可用画面各自就绪 | 视频轨直接 video 元素。用 [requestVideoFrameCallback](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback) 与 [getStats](https://www.w3.org/TR/webrtc-stats/)区分提交合成、解码和冻结。后台限频单列，不能据此声称已经物理显示 |

**算清拷贝代价。** 1920 × 1080 的 BGRA 每帧约 7.91 MiB，NV12 约 2.97 MiB。60 fps 多复制一轮 BGRA 约 475 MiB/s 有效数据，4K60 约 1,898 MiB/s，尚未计读写两端和对齐。额外排队一帧在 60 / 30 fps 下分别约 16.7 / 33.3 ms。记录表面创建、GPU 读回、上传、色彩转换、等待和丢弃次数。[原生帧接口](https://webrtc.googlesource.com/src/+/refs/heads/main/api/video/video_frame_buffer.h)仍要处理 ToI420 请求。只有采集到编码、解码到呈现各段都有证据时才标零 CPU 拷贝。

**帧交接。** 帧携带屏幕版本、流版本、采集时间、内容范围、旋转、缩放、色域与量程、游标归属、平面或纹理句柄、同步和归还方式。首轮每路只保留一个待处理的最新原始帧，编码器引用面与解码参考帧另计，不能任意丢压缩依赖帧。慢端超过借用时限就跳过新帧或用独立缓冲，完成前不得覆盖旧面。同屏同权限共用采集后分路缩放、编码、限流。不同隐私范围分开。比较独立采集、共享纹理、共享后独立拷贝三组。以快端、桌面墙慢端同时运行和退出后的资源为准。

**换渲染框架的代价。** [SDL3](https://github.com/libsdl-org/SDL) 已有依赖，适合做统一窗口与纹理上传对照，需验证外部纹理、输入法和帧同步。Vulkan / wgpu 统一绘制仍需三套采集、外部内存和同步桥，另计加载器、着色器与设备初始化。首版不引入第二个常驻 GPU 运行时。CPU 上传保留为低配诊断路径，测文字边缘、色偏和功耗，不能静默降低远端物理分辨率。

<a id="ui"></a>

## 5. 桌面和 Web 的界面边界

### 5.1 桌面只让 UI 绘制控件

[现有依赖](../../desktop/apps/desktop/xmake/options.lua#L67)选 Slint 1.19.1 和 SDL 3.2.26。[构建配方](../../desktop/deps/thirdparty/slint/xmake.lua#L115)在 Windows / Linux 组合 FemtoVG 和软件后端，Mac 为 Skia 和软件后端。[现有目标](../../desktop/apps/desktop/xmake/targets.lua#L859)另有视频呈现。Slint 补丁目录有 16 个文件，03A 区分实际启用项，逐条核对输入法、Option / Caps、焦点、拖放与计时器。保留[紧凑布局和自动规则](web-design.md#defaults)，不要求用户挑渲染器、编码器或网卡。

| 桌面候选 | 能力、包体与待机验证 | 维护、许可和退出条件 |
| --- | --- | --- |
| [Slint + winit](https://docs.slint.dev/latest/docs/slint/guide/backends-and-renderers/backend_winit/) | 优先保留。工作台、设置和墙用声明式控件，远程视频由原生表面负责。测软件与 GPU 后端、托盘唤醒、拖窗、焦点和高 DPI。视频帧不逐帧转 UI 位图 | 按[许可选项](https://slint.dev/pricing)核对 GPLv3 路线。先试去掉已上游合并的补丁。若子窗口遮挡、无障碍或线程调度无法满足，先改原生会话窗 |
| [Qt Quick](https://doc.qt.io/qt-6/qtquick-visualcanvas-scenegraph.html) | 成熟场景图和平台集成。对照同一工作台、全屏叠层、原生纹理与中文输入。统计 Qt 库、QML 模块、平台插件、渲染线程和空闲唤醒 | 三端统一但需重写现有界面与部署脚本。[逐模块核许可](https://www.qt.io/development/open-source-lgpl-obligations)。仅在 Slint 硬性问题可复现时做最小替换试验 |
| [Flutter Desktop](https://docs.flutter.dev/platform-integration/desktop) | 统一控件，增加引擎、Dart 运行时和纹理插件。测后台光栅、事件循环和原生窗口互操作 | [BSD 类主许可](https://github.com/flutter/flutter)，插件单审。新增三套插件与语言桥，现有 C++ 平台窗口收益不足时不迁移 |
| [Tauri](https://v2.tauri.app/concept/architecture/) / [Electron](https://github.com/electron/electron) | 可共享部分 Web 视图。前者计系统 WebView 的安装条件，后者计 Chromium / Node 打包。两者都计子进程、IPC、后台内存与视频叠层 | 主项目分别按 [MIT / Apache-2.0](https://github.com/tauri-apps/tauri) 和 MIT 核对，运行时另审。三端 WebView、全局键和服务仍需原生维护。离线便携与机主审批不能依赖网页加载 |
| 原生窗口 / SDL3 | Win32、AppKit、Linux 桌面集成适合做审批和会话窗。SDL 为 zlib 许可，可做窗口对照。测窗口创建和无会话时线程 | 全原生工作台会产生三套布局、多语言和无障碍测试。只下沉系统强相关功能，系统 SDK 条件逐平台核对 |

### 5.2 机主确认是发布前提

执行 [02A 来访规则](session-1.0.md#incoming)。现场助手与服务的通信绑定本机用户、登录会话和待审申请。审批期间隔离所有 Odesk 来访者的输入，释放按住的键，作废排队事件，CLI、Web、自动化和远程窗口都不能产生本地同意。不能把一个置顶窗口或过滤鼠标坐标当作来源证明。若系统环境无法可靠区分审批来源，就拒绝本次申请。测试不宣称能抵御已控制本机的其他进程。

| 平台 | 最小实现与必须验证的限制 |
| --- | --- |
| Windows | [服务与交互桌面分离](https://learn.microsoft.com/en-us/windows/win32/services/interactive-services)。由当前用户助手展示独立请求卡和状态条。验证全屏、托盘、快速换用户、UAC 和锁屏。不能依赖 Session 0 弹窗或把[排除窗口采集](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowdisplayaffinity)当权限边界 |
| macOS | 用户会话内的 AppKit 窗口与菜单栏停止入口，实测[全屏辅助窗口](https://developer.apple.com/documentation/appkit/nswindow/collectionbehavior-swift.struct/fullscreenauxiliary)、不同 Space、勿扰、屏幕录制及辅助功能撤销。菜单栏图标单独存在不能证明前台提醒可见 |
| Linux | X11 检查窗口管理器、桌面归属和输入来源限制。Wayland 的[激活请求](https://wayland.app/protocols/xdg-activation-v1)由合成器处理，门户授权不代表机主同意。按 GNOME / KDE、全屏、无托盘、无头与登录界面分列支持，无法证明的交互场景停用 |

04B 先实现审批前零发布。05A / 06A 即使是最小样例也先验证本地停止。有人在场时，免确认仍显示提醒。无法维持提醒与停止就暂停发布和输入，恢复失败结束。只有已单独授权的无人值守路径可在无交互桌面时继续，解锁先恢复标记。现场停止先撤销、截断输入和自动恢复，再回收。14A/B、17A、18A/B 和 F4 分别验主窗隐藏、多来访者、助手崩溃及远端不能代批。

### 5.3 Web 首屏要看第一次操作

本地 `.work/ci-c5b64ad/odesk-web-c5b64ad.zip` 的入口 HTML、CSS、JS 原始长度分别为 635、50,931、385,286 B。分别 gzip 6 后为 397、10,475、119,327 B。合计 130,199 B，JS 约占 92%。若独占 3 Mbps，净数据至少约 0.35 秒。若与 2.2 Mbps 中继同出口，仅剩 0.8 Mbps 时至少约 1.30 秒，均未含握手、解析、缓存和其他流量。

| 路线 | 保留和拆分 | 淘汰依据 |
| --- | --- | --- |
| A · 现有 [React / Vite](../../web/package.json) | 先用[动态加载](https://react.dev/reference/react/lazy)和 [Vite 分块](https://vite.dev/guide/features.html)延后文件、诊断与重型面板。表单独立可用，输入目标时并行准备会话代码。提交时立即复用同一加载任务，预取不得发起连接或请求权限 | MIT 主依赖，保留三端浏览器共用测试。对照未拆包版的首屏、首帧、首次操作和空闲定时器。分块失败保留目标，防旧缓存二次入会 |
| B · 原生 HTML / TS 连接页，必要时试 [Preact](https://preactjs.com/guide/v10/differences-to-react/) | 只加载品牌、连接卡、校验、语言与主题。复用同一会话状态和授权逻辑。Preact 按 MIT 与兼容行为核验 | 若新增重复状态或把下载延后到点连接之后导致全程变慢，放弃。独立入口需加测移动端键盘、焦点、表单和旧资源回滚 |

15A 首试将到可输入所需全部请求压到 **64 KiB gzip**，这是定位目标。按 [M1](plan-1.0.md#metrics) 同时验冷启动 P95 ≤ 2 秒、提交到首帧同网 ≤ 2 秒或单路 UDP 中继 ≤ 4 秒和首个操作反馈。桌面 Chrome / Edge、手机 Safari、Android Chrome 都记录实际请求数、传输量和主线程长任务。弱网禁无关预取，哈希资源可长缓存，入口重验证，凭据、配对和临时链接不进持久缓存。

<a id="node"></a>

## 6. 2 核、2 GB、3 Mbps 怎么分

**部署先维持一台。** 设备登记和信令继续走现有服务，端到端传媒体，coturn 只在需要时转发。不在云上解码、转码、合成桌面墙或部署 SFU。唤醒节点传命令和回执，便携设备按能力建会话。减少空闲轮询，指标在端侧按秒聚合，节点只记路径、额度、错误和必要汇总，限定队列、日志轮转和保留量。

[2.2 Mbps 对照组](relay-quality.md#relay-model)相当于十进制 275,000 B/s。余下 0.8 Mbps 是理论空间，包括其他方向转发、信令、Web 与下载等。只在该组试算，不能硬编码成每个进程的固定值。

| 同时占用同一池的等权转发流 | 每路毛预算 | 先验证的产品行为 |
| ---: | ---: | --- |
| 1 | 2.20 Mbps | 保控制与声音，文字停稳能读。试滚动、关键帧、文件和首屏同时到达 |
| 2 | 1.10 Mbps | 两个不同宿主也要共享同一池。后台预览让出，快端直连不被慢端中继拖低 |
| 4 | 0.55 Mbps | 降低预览刷新，暂停后台大文件，仍不足就明确排队或拒绝新增。记录已接纳者操作反馈 |

- **实际扣账。** 每路从份额扣控制、声音、协议、重传、纠错和该路其他流量，剩余才给视频。若反向已纳入份额则不再重复扣。按 [02A 额度租期](session-1.0.md#adaptive) 每 5 秒合并续发、15 秒失效作起点。新旧路径重叠要计真实占用。额度失效停止未获配的流量，只在预留内处理释放和续期，不能沿用旧额度。信令断、媒体在、授权到期、额度到期分别处理。
- **双层约束。** 端侧提前调节，节点按实际可用出口做最终保护。[coturn 配置](https://github.com/coturn/coturn/blob/de0c9b2/examples/etc/turnserver.conf#L496-L509)的 max-bps 和 bps-capacity 按字节每秒计，区分单 TURN 会话与总容量，收发分别处理。一次产品会话可涉及多个分配。不能把 275,000 直接填成每路配置。采集应用发送、TURN 分配、网卡出网、云公网和接收端同窗数据，网卡发出不保证公网送达。
- **保护交互。** 大文件、更新与安装包不能靠 RTC 限速覆盖。独占 0.8 Mbps 下载 23.27 MiB 安装包理论约 244 秒。默认延后后台更新，显式下载可限速或另放静态分发。先试哈希静态缓存和断点续传，再按实际占比拆出下载。首次连接仍只依赖原服务。
- **扩容判定。** 按 [M5](plan-1.0.md#metrics) 做 1 / 2 / 4 路每组 10 分钟再叠加文件和 Web。稳定期 60 秒平均 CPU ≤ 整机 75%，可用内存 ≥ 300 MiB 为目标。记录文件描述符、分配数、排队时长、拒绝和释放。CPU 与内存有余而公网饱和，先加出口或迁下载。出口有余但转发、描述符或内存受限，定位瓶颈后拆 TURN。对照提高带宽和额度两项，确认没有旧上限残留。不能从 4 路试算推断支持 4 路流畅高清。

<a id="gates"></a>

## 7. 按什么证据定版

**开源经验如何落到验证。** 复用[源码索引中的固定快照与上游材料](baseline-review.md#references)。CrossDesk / MiniRTC 的订阅采集和线程迟唤醒进入 08B，RustDesk 的基础 RTT、恢复序列和分层限额进入 08A / 11B。TailRemote 的轻入口和 TailRTC 帧交接分别对照 15A、09B。Sunshine 的采集分组和 Moonlight 的解码表面调度用于 09B/C。BilldDesk 的浏览器参数与 Guacamole 的移动交互分别验实际发送端控制权和 15B 输入。CrossDesk Server 和 coturn 分别核对加入统计与出口。PiKVM 的唤醒与物理电源分离用于 20B。只复用设计经验和测试方法，项目自报性能不作为通过记录。

| 关口 | 最小证据 | 失败后如何做 |
| --- | --- | --- |
| [02C](../testing/acceptance-1.0.md) | 已固定 0.4.x 对照包、匿名素材、设备缺口、网络脚本规格、记录模板。每项写清起止、失败分母及测不到的字段 | 缺同条件旧样本只比较绝对目标。沿用 T01–T36 的实际测试范围 |
| 03A–04C | 按 [R0 放行范围](plan-1.0.md#r0-review)分步拿证据。03A 验四个桌面目标最小构建、Web 与服务端空壳、许可与增量，04B/C 再验断外网 IP、同网 ID、双向可靠控制、审批与停止、取消后清理 | 工具链、许可或 LAN 阻断即启动 B 的窄验证，先复估再扩范围。禁止以关闭确认换首连 |
| 05A–06C | Windows 发 H.264 到 Mac 与浏览器，分离首帧和输入。原生对端互发测试音视频轨。浏览器收轨并双向传控制和文件片段。两种对端均做受控 UDP TURN 冒烟。20 次开关，保留失败时间线 | 选出一条开发主线。备选只保留同一组对照记录，未测能力明确挂起。录制轨不能替代 12A/B 真设备和文件验收 |
| 07–13B | 主线跑完整 M2–M5。候选比较使用同一素材、Mac、Web 与 Windows 最小接收端、同网与受限网、硬件及软件回退。M6 先取可用平台，平台接入后补齐 | 任一候选缺原生双向媒体、浏览器、输入、文件或 TURN 证据，不能以体积胜出。先比授权和可恢复，再比输入、清晰度、稳定与资源，相近取维护成本低者 |
| 14–23 | M1、M6、M7，系统助手、回滚、升级、无人值守和硬件。按 [F1–F6](plan-1.0.md#field) 集中验收 | 未验证的系统能力不上默认路径。不能宣布未经验证的三端等价 |

**工作量风险。** 原排期 03A 的 3 人日还包括全工程骨架，06C 的 2 人日还包括首次集成。A 的三端可重现工具链与最小媒体适配预留 5–10 人日，双向录制轨、文件与 TURN 对照另计 3–5 人日。B 若启动，先限 3–5 人日验证最大缺口，再决定是否承担上表完整补齐成本。机主确认与系统助手的跨端可行性验证估 3–6 人日。[02C 复估](plan-1.0.md#cost02)已扣除与现有任务重叠的工作，[R0 复核](plan-1.0.md#r0-review)保留原估算与风险区间。备选只在主路线触发退出条件时启动。

### 扩展项单列

下列为一个人完成首个可验证样例的粗估，不含量产、认证、采购和长期兼容。基础版保留[原定任务](plan-1.0.md#changes)，扩展不占首连路径。

| 扩展 | 额外人日 | 最先要证明的条件 |
| --- | ---: | --- |
| 跨设备地址簿 | 8–15 | 服务身份、冲突合并、导出删除、离线重连，不同步密码 |
| 多屏高刷 / 虚拟显示器 | 4–8 / 10–20 | 区分采集、解码与呈现上限。虚拟驱动先验单平台安装、签名条件、隐私和退出恢复 |
| 文件跨重启续传 | 5–10 | 重验双方身份、权限和文件版本。浏览器缺持久句柄须重新选择 |
| 组织策略与批量部署 | 15–30 | 独立管理边界、审计、撤销和回滚。不得绕过机主策略 |
| 手柄 / USB 外设透传 | 5–10 / 20–40 | 手柄先验一类设备的拔插与释放。USB 另做单平台驱动与设备级授权，不能从键鼠支持推断 |
| HDMI 独立采集盒 / ATX 电源 | 15–30 / 6–12 | 先验一块样机的采集、输入、供电和断开。物理电源需独立授权与实物回执，和已排期的网络唤醒分开 |

**发行检查。** 继续执行[仓库许可边界](../ARCHITECTURE.md)。桌面 GPL-3.0-only，现有 MiniRTC 发布线保持 LGPL-3.0-only 动态链接及对应源码。1.0 按实际复用文件追溯许可。服务端与 Web 维持 LGPL-3.0，禁止引入 AGPL，独立业务服务保持隔离。未核准的 NVIDIA SDK 示例及二进制不入包。各候选记录直接依赖、传递依赖、启用开关、编解码分发条件、源码与替换说明。上游 main、master 和在线手册会变化，选定提交后重新核对。此表不代表已获分发许可。
