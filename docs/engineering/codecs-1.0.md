# 09A · 画面格式协商与故障回退

[排期与验收](plan-1.0.md#09a-status) · [本机复现](../../next/README.md#codecs09a) · [技术选型](selection-1.0.md#codec) · [发送预算](resources-1.0.md#queue08c) · [09B 纹理与 CPU 回退](gpu-1.0.md)

## 默认行为

用户只需连接。基础构建沿用 OpenH264，Mac 收端先用 VideoToolbox。可选的 `codec_worker` 放在端点程序旁，单独构建，服务端不加载。本轮调试入口是 [route.mjs](../../next/tools/route.mjs) 的 ID 和 IP 连接。旧版 0.4.x 不参与 1.0 的私有格式协商。

| 端点 | 编码候选 | 解码候选 | 本轮证据 |
| --- | --- | --- | --- |
| Windows | NVENC、QSV、AMF | D3D11VA、CUDA | GTX 1660 SUPER 实测 H.264、HEVC。QSV、AMF 在该机初始化失败，需独立的 Intel 和 AMD 实机 |
| macOS | VideoToolbox | 内置 H.264 先试 VideoToolbox，失败从关键帧转 OpenH264。可选进程通过 VideoToolbox 试解，再交给 Metal | 公共 C++ 模块交叉编译。AppKit、系统解码和 macOS 13 待原生验证 |
| Linux | NVENC、QSV、VA-API | VA-API、CUDA | x64 和 ARM64 公共模块交叉编译。真实设备节点、驱动及完整桌面入口待验 |
| Web | 浏览器只接收 | [读取浏览器能力](https://developer.mozilla.org/en-US/docs/Web/API/RTCRtpReceiver/getCapabilities_static)，识别 H.264、H.265 和 AV1。能力接口不可用时继续检查 SDP | 当前发端提供 H.264 单一 RTP 轨。Chrome 验证接收与显示。H.265 和 AV1 不作为 Web 已互通项 |

表中是允许试的后端。Windows 被控和 Mac 控制仍为现有真机入口，Linux 尚无完整桌面窗口。基础构建没有 FFmpeg 依赖。可选进程使用 [libavcodec 硬件帧接口](https://ffmpeg.org/doxygen/trunk/hw_decode_8c-example.html)，支持通过已有库软件解 HEVC、AV1。AV1 软件编码仅在手动指定且直连、试运行达标时可用。无通用 HEVC 软件编码回退。

## 如何判定可用

1. [启动器](../../next/tools/codecs.mjs)只测本端承担的方向。先在本地独立进程试运行，串行避免驱动初始化抢资源。每个候选限 3 秒，整组限约 8 秒。超时或进程异常后本批跳过该后端。只传合成像素，探测阶段不打开屏幕。
2. 编码试验连续输入 8 张左右亮度交替的图，要求第一张是关键帧、每次立即出包、参考解码可读，且每张亮暗区域正确。解码试验使用[独立生成的 1080p 关键帧](../../next/adapters/screen/probe_samples.hpp)连续解 8 次，不依赖本机编码器。硬解必须取到指定硬件帧并成功回读。首张耗时超过 1.5 秒或后 7 次合计超过 7 个目标帧周期时淘汰。短试验不证明长时间持续性能。
3. [选择器](../../next/session/formats.hpp)逐方向求交，核对偶数尺寸、各边上限及每秒像素数。判断时使用路径可能恢复到的帧率，避免用弱网瞬时低帧率高估能力。H.264 内置兼容路径可超出可选后端的试验范围，实际负载继续由 08B 调节。
4. 保留正常工作的同格式后端。首次自动选择要求两端都验证过硬件才能优先用新格式。直连依次试 HEVC、AV1、H.264，中继依次试 AV1、HEVC、H.264。这是起始策略，仍需 13B 以等码率、等素材验证。单端只会解码不构成编码能力。手动选择限制格式，同格式允许切后端。两端要求冲突或无共同路径时返回 `no_common_codec`，不发新格式画面。
5. [真实会话](../../next/apps/screen.cpp)中，已审批收端在 ODV1 ready 的 50–58 字节声明扩展版本、接收格式位、硬件位、指定格式、宽、高和帧率。只在端点间交换这些字段。启动器不下发驱动名、可执行路径或设备型号。全零扩展按旧 H.264 处理。扩展收端需要配套的 09A 宿主。
6. 发送端先编码，再发 80 B 格式提议。收端核对会话、权限、显示器、通道代次、下一个布局序号、帧序号、格式和尺寸后原样确认关键字段。确认前保留首个访问单元。切换时先释放输入，收到新关键帧的真实呈现回执后才开放操作。每次切屏、重建重新检查。
7. 运行时[独立进程](../../next/adapters/screen/worker.cpp)每个方向只接一项任务。初次响应最多等 1.8 秒，后续每帧 250 ms。编码失败隔离对应后端，保留当前原始画面再选。解码失败清理旧预测链、请求新关键帧，同格式后备耗尽后才跨格式。每个通道代次限制 4 次带解码故障标记的修复。Windows 用受限继承的匿名映射和事件，并监听父进程退出。其他平台使用本机 socketpair。同步等待期间仍可能增加输入延迟，09B 需测异步化与 GPU 纹理传递。

## 小服务器与诊断

3 Mbps、2 GB、2 核的节点沿用 2.2 Mbps 共享池和默认单路接纳。试运行、硬件帧回读和解码都在端点。视频及修复继续使用原有分片、带宽租约和发送窗口。控制通道不传设备清单。节点无新增转码进程或数据库表。

本地 `codec` 记录方向、候选、试验尺寸、首帧和后 7 帧时间。缺组件、设备失败、初始化失败、没出帧、坏像素、超时分别记录为 `missing`、`device`、`init`、`no_output`、`bad_pixels`、`timeout`。原生标准错误中查 `09A encode`、`09A decode`、`encoder_failed`、`decoder_failed` 和 `avc_interop`。缺少证据时保留未测状态。

## 本地验证与边界

- Windows x64、GTX 1660 SUPER、驱动 621.47。可选 SDK 用 [FFmpeg-Builds](https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases) 的 `ffmpeg-n8.1-latest-win64-lgpl-shared-8.1.zip`，本次归档 SHA-256 为 `ed7ce0c01a6abbc0a65c435fad28bba510329d233f0509e2210e356db281d453`。只在本机开发验证，不进仓库、安装包或服务端。打包前另核 SDK、驱动、各编解码器及分发许可。
- 1080p30 一批实测中，NVENC H.264 首次编码并参考解码 161 ms，后 7 帧合计 34 ms。HEVC 分别为 181 和 49 ms。D3D11VA 两种格式均有正确像素。AV1 硬编初始化失败，硬解无输出，软件解码有效。单次冷启动数字不用于对比排名。
- [会话联测](../../next/tests/formats.mjs)使用 320×180 和 640×359 合成画面，覆盖补齐偶数边、4 次布局建立、直连与 UDP TURN 的 NVENC HEVC → D3D11VA、NVENC H.264 → 内置解码器，以及直连手动 AV1 软件编解码。模拟首张 HEVC 解码失败时，旧画面未计入呈现，同格式软件解码和跨格式 H.264 两组都显示后续 6 张图。原始 NVENC H.264 默认输出曾无法由内置解码器显示，约束 Baseline 后复测通过。
- 以上没有验证真实办公或游戏帧率、真实老 AMD、Intel、跨机 macOS、Linux GPU、Web 新格式 RTP 或阿里云混合负载。09A 以内存拷贝为对照，[09B](gpu-1.0.md) 已为部分硬件接入纹理路径，[09C](presentation-1.0.md) 已拆分解码和呈现计数并测量冻结，13B 汇总真机数据。
