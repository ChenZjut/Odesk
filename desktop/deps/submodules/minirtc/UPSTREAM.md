# MiniRTC 上游基线与自研接管说明

本文记录 `deps/submodules/minirtc` 快照的来源、当前上游基线、本地补丁、协议与 ABI 冻结范围、许可证边界、依赖策略和后续同步规则。

## 1. 快照现状

- 快照位置：`desktop/deps/submodules/minirtc`
- 快照不含 `.git`，无法通过 `git describe` 或 reflog 还原历史；上游代码以完整文件快照形式随仓库提交。
- 公开头文件：`src/api/minirtc.h`。导出函数使用 C linkage，类型和部分内联实现依赖 C++17，调用方需使用 C++ 编译。
- `xmake.lua` 中的工程版本为 `0.0.1`。
- 当前快照共 596 个上游文件 + 本说明文件，依赖由 `xmake.lua` 的 `add_requires` 在线拉取并编译，不随仓库提交。

## 2. 当前上游基线

上游仓库：`https://github.com/kunkundi/minirtc`，开发分支 `dev`。

| 项目 | 值 |
| --- | --- |
| commit | `c21198257bff6e130f572de8a326f3860ba0b75c`（`c211982`） |
| 提交时间 | 2026-12-21 |
| 提交标题 | `[fix] drain async logs before spdlog destroys its console mutex` |
| 上游桌面端引用 | CrossDesk `0fb3dc99`（`v1.7.13-4`，2026-12-21）固定的 `deps/submodules/minirtc` |

### 2.1 本次同步范围（`08d6339..c211982`）

2026-12-21 从 `08d6339` 整体同步到 `c211982`。上游 `dev` 期间重写过历史（`08d6339` 已不是 `dev` 的祖先），因此按整树快照替换，而不是逐提交 cherry-pick；相对旧快照 140 个文件、+9523/−11886（含 `thirdparty/nvcodec/interface/nvEncodeAPI.h` 的大段重排）。

| 类别 | 代表提交 | 主要价值 |
| --- | --- | --- |
| 桌面画质与分辨率韧性 | `09cbb31`、`579f5fc`、`2c7fa5e`、`32932ff`、`85adf37`、`727cd89`、`b325fa4`、`4b76144`、`e6e6df3`、`d74ac81` | AV1 启动期容忍单次延迟、静止桌面需反复队列延迟才降分辨率、空闲桌面细节精修（HEVC/硬件/软件编码）、按像素预算保持偶数尺寸、SVT-AV1 码率变更合并避免多余关键帧 |
| 帧恢复与关键帧 | `0ac9ec9`、`88448a3`、`ea7f6a5`、`3e322fa`、`4402a4a`、`ccf2d0b` | 关键帧分片保真与不完整关键帧识别、失败参考链隔离、解码能力恢复时唤醒投递、窄带/慢速链路保护桌面与 Web 首帧 |
| RTP/RTX/FEC/pacing 与拥塞反馈 | `1afe411`、`f06cd9a`、`cdf30a5`、`454e72f`、`5c7a77f`、`ecb3a39`、`03a2a50`、`91bbd87`、`73ddcea`、`b800f5f`、`3da5f1c`、`0c325b1`、`b35bca9`、`3cc12c3`、`48aa7ff`、`03ae993` | 按原始发送截止时间限制重传、回退编码协商独立 RTX PT、WAN 点对点 pacing 突发限制 5ms、路由变化清零 pacing 债务、RTP 乱序/重复不污染反馈、按 SSRC 统计丢包、ACK 后回收视频包 |
| 文件传输与音频节奏 | `fb5f5ec`、`fff60cb`、`9f407cf`、`89f60f2`、`b120b74`、`238c7ea`、`60cf395` | 并发 KCP 传输共享连接预算、按 GCC 余量与媒体队列压力分配文件带宽、空闲传输探测、Opus 冗余协商与自适应播放延迟 |
| ICE/DTLS/编码器 | `58458d1`、`c329261`、`3423b06`、`04753d9`、`42cfb14`、`fce1ffb`、`b7161b3`、`b5aa4f2`、`53e2039` | ICE 失败原因上报（`MiniRtcSetIceFailureCallback`）、多出口探测与 Apple 地址长度、DTLS 备用中继重试与 SRTP 就绪等待、WMF 编码器恢复、Quick Sync HEVC 隔离与 QP/码率稳定、NVDEC 尺寸重建、FEC 块选择 |

关键行为变化：

- **接口下线**：`MiniRtcGetVideoSourceFrameRateLimit`、`MiniRtcSetExperimentalSvc`、`MiniRtcSetVideoLayerLimit` 在 `dev` 重写后已移除；桌面端随上游改为不再按观看端反压采集帧率，原生 SVC 回到默认关闭。同步前请用 `grep MiniRtc` 核对调用点。
- **接口新增**：`MiniRtcSetIceFailureCallback`（ICE 失败原因上报）随本快照进入 `src/api/signaling.h`，桌面端将在连接健壮性批次接入。
- **起始码率常量下线**：`MiniRtcDefaultStartBitrateBps` 不再导出，桌面端改用自己的直连 2.5 Mbps / 中继 1.5 Mbps 默认值。
- **NVENC 驱动要求**：仍需支持 NVENC SDK 13.0 的驱动（Windows/Linux 约 570+），旧驱动回退 WMF/OpenH264。

### 2.2 历史基线

- 2026-12-04：基线固化 `eb20825`（542 文件），完成 `eb20825..aa3f9c9` 7 个提交评估。
- 2026-12-10：对齐 CrossDesk v1.7.9-1，更新到 `7455218`（568 文件）。
- 2026-12-18 早：对齐 CrossDesk v1.7.13 系列，更新到 `ba4208a`，保留本地补丁。
- 2026-12-18 晚：对齐 CrossDesk `395be82c` 的 MiniRTC 指针，更新到 `ac9fc19`（SVC/时间分层、每流码率分配、Balanced 保分辨率降帧率、NVDEC 尺寸重建、NVENC 13）。
- 2026-12-19：对齐 CrossDesk `a3e9a43d`（`v1.7.13-2`）的 MiniRTC 指针，更新到 `08d6339`。
- 2026-12-21：对齐 CrossDesk `0fb3dc99`（`v1.7.13-4`）的 MiniRTC 指针，更新到 `c211982`（当前）。

## 3. 本地补丁（必须保留）

同步上游后，本地相对 `c211982` 仅保留以下 4 个源码/构建补丁和本说明文件：

| 文件 | 补丁内容 | 原因 |
| --- | --- | --- |
| `src/qos/pacing_controller.cc` | `ExpectedQueueTime()` 中 `adjusted_media_rate_.IsZero()` 返回零 | 防止暂停/启动初期码率为 0 时除零崩溃 |
| `src/qos/web/web_qos_controller.cpp` / `.h` | Web QoS 反馈 15 秒宽限与阶梯平滑，避免一次反馈断档直接砸到 500kbps | 修复 Web 卡顿/画质跳水（`9de4e0d`） |
| `src/transport/ice_transport_controller.cpp` | `update.pacer_config` 更新后若 `data_rate()` 为零则 reset | 防止 pacer 收到零码率配置触发异常 |
| `xmake.lua` | 保留 `MINIRTC_SHARED` 开关，控制 `target("minirtc")` 的 `static`/`shared` | Odesk 共享库合法合规替换与打包需求 |
| `UPSTREAM.md` | 本说明 | 记录基线、补丁和同步历史 |

复核方法：

```sh
git -C .work/minirtc archive c211982 | tar -xf - -C /tmp/minirtc-c211982
# 逐文件比较 /tmp/minirtc-c211982 与 desktop/deps/submodules/minirtc；
# 除上表 5 个补丁文件和 UPSTREAM.md 外应完全一致
```

## 4. 协议与 ABI 冻结

以下内容保持兼容，不修改既有语义：

- `minirtc.h` 中已有导出函数签名、枚举值、结构体布局和回调语义保持不变；`MiniRtcSetIceFailureCallback` 为纯增量接口。`MiniRtcGetVideoSourceFrameRateLimit`、`MiniRtcSetExperimentalSvc`、`MiniRtcSetVideoLayerLimit` 已随上游 `dev` 下线，桌面端不再调用。
- 数据通道协议名：`crossdesk-control-v1`、`crossdesk-input-v1`、`crossdesk-file-v1`、`crossdesk-qos-v1`。
- 信令消息字段与错误码；新增视频分层/码率分配通过能力协商向后兼容。
- 文件传输与剪贴板帧格式（小端头、魔数、分块大小）。

后续同步原则：先核对上游 `dev` 与本地快照差异，再评估协议/ABI 影响；保留上表 5 个本地补丁，任何新增/删除补丁必须同步更新本文件并在提交说明中列明。

## 5. 许可证与闭源边界

现状（详见 `LICENSE` 与 `THIRD_PARTY_NOTICES.md`）：

- MiniRTC 原始代码：`LGPL-3.0-only`。
- WebRTC 派生代码（`src/common`、`src/qos`、部分 RTP/RTCP 与 `h264_bitstream_parser.*`）：WebRTC BSD 许可证与 `PATENTS` 文件。
- NVIDIA 接口头文件（`thirdparty/nvcodec/interface`）：MIT 风格许可，可随源码分发；`thirdparty/nvcodec/interface/LICENSE` 为许可文本。
- NVIDIA Video Codec SDK 示例/二进制（`src/media/nvcodec` 使用路径）：受 NVIDIA SDK EULA 约束；本次升级后头文件为 NVENC SDK 13.0 接口，SDK 示例/二进制仍不纳入发布包。
- inih：`src/inih/LICENSE`。

对闭源产品的影响：

- LGPL-3.0 允许专有应用通过动态链接使用 MiniRTC，但需随产品提供许可证、版权声明、可替换共享库，并允许用户重新链接修改后的 MiniRTC。
- 当前桌面壳为 `GPL-3.0-only`；若未来改为闭源，需要单独决定桌面壳许可路线或替换方案。
- `MINIRTC_SHARED` 共享库构建选项默认关闭；开启后发布包需分发 `minirtc.dll` / `libminirtc.so` / `libminirtc.dylib`，Windows 暂保持 `/MT`，避免第三方静态依赖 CRT 混用。

## 6. 依赖与构建

- `desktop/xmake.lua` 在桌面平台启用 `set_policy("package.requires_lock", true)`，锁定结果在 `desktop/xmake-requires.lock`。
- 依赖通过在线包源解析；内部镜像通过 `desktop/scripts/xmake-mirror.lua`（proxy PAC）在拉取阶段重写 GitHub URL，未设置镜像变量时保持直连。
- 本次 `c211982` 不新增 xmake 包版本要求；新增的 optics/bitrate/temporal 代码会自动被现有 `xmake.lua` 的 `src/qos`、`src/media/**` 通配规则收录，无需修改 Odesk 构建清单。
- 升级依赖时必须显式更新锁文件，否则 CI 会因锁定校验失败拦住静默漂移。

## 7. 平台与回归重点

按上游 `08d6339` 评估，以下场景必须在 CI/真机回归：

| 平台 | 回归重点 |
| --- | --- |
| Windows NVIDIA | NVENC 13 驱动（570+）下 H.264/HEVC/AV1 编码、时域分层、分辨率切换；**鼠标滚动长页面/列表时不掉帧、不反复降分辨率**；老驱动回退 WMF/OpenH264 行为 |
| Windows AMD/Intel | 老 AMD OpenH264 软件编码、GDI/DXGI 采集、Quick Sync HEVC 帧节奏与 QP 修复、WMF/QSV 初始化和分辨率重建；滚动场景 |
| Web | HEVC 2K 画质、H.264 Web 回退、QoS 宽限、SVC/分层协商后旧 Web 兼容 |
| macOS/Linux | VideoToolbox / NVENC / OpenH264、AV1 SVT-AV1、原生 SVC 默认关闭行为、libnice 地址长度修复 |
| 多流/多控制端 | 每流码率分配、多显示器独立流、同时观看/控制时带宽分配 |
| 协议兼容 | 新桌面端 ↔ 旧桌面端（v0.1.0/v0.2.0）/Web 会话互通、首帧、切换分辨率、断线重连 |

## 8. 变更记录

| 日期 | 变更 |
| --- | --- |
| 2026-12-04 | 建立 P0 记录：上游候选、比对结果、协议冻结、许可证与依赖现状 |
| 2026-12-04 | P1 基线固化：确认为 `eb20825` 原样，无本地源码补丁 |
| 2026-12-04 | P1 构建：加入依赖锁与 `MINIRTC_SHARED` 共享库选项 |
| 2026-12-04 | P1 依赖镜像：proxy PAC 重写 URL；验证锁定校验会拒绝被篡改的版本 |
| 2026-12-04 | P1 许可证：确认 NVENC 接口头文件许可，SDK 二进制再分发待确认 |
| 2026-12-10 | 对齐 CrossDesk 1.7.9-1：基线更新到 `7455218`，保留 `MINIRTC_SHARED` 与本文 |
| 2026-12-18 早 | 对齐 CrossDesk v1.7.13：基线更新到 `ba4208a`，保留本地保护补丁 |
| 2026-12-18 晚 | 对齐 CrossDesk `395be82c`：基线整体更新到 `ac9fc19`；纳入 SVC/时间分层、每流码率分配、Balanced 保分辨率降帧率、NVDEC 尺寸重建、NVENC 13；保留 7 个本地补丁（HEVC ResolutionAdapter、Web QoS、pacing 零码率、ICE pacer 零配置、`MINIRTC_SHARED`） |
| 2026-12-19 | 对齐 CrossDesk `a3e9a43d`（v1.7.13-2）：基线整体更新到 `08d6339`（56 提交，92 文件）；纳入滚动/桌面画质与节奏修复、桌面编码队列背压、Quick Sync/AV1、RTP/RTX/FEC/pacing、多出口 ICE 探测与 libnice 地址长度修复；原生 SVC 改为 opt-in；本地 HEVC `SetHevc` 两处补丁已由上游按协商 codec 构造 adapter 取代并移除，保留 5 个本地补丁（Web QoS、pacing 零码率、ICE pacer 零配置、`MINIRTC_SHARED`、本说明） |
| 2026-12-21 | 对齐 CrossDesk `0fb3dc99`（v1.7.13-4）：基线整体更新到 `c211982`（上游 `dev` 重写历史，按整树快照替换；140 文件，+9523/−11886）；纳入桌面画质韧性（静止桌面降分辨率门限、空闲细节精修、AV1 启动容忍）、关键帧/参考链恢复、RTP/RTX/pacing 与拥塞反馈修正、文件传输带宽分配、Opus 自适应播放延迟；`MiniRtcGetVideoSourceFrameRateLimit` 等 3 个接口下线，`MiniRtcSetIceFailureCallback` 新增；保留同样 5 个本地补丁 |
