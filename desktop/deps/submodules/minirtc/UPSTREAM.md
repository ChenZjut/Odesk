# MiniRTC 上游基线与自研接管说明

本文记录 `deps/submodules/minirtc` 快照的来源、当前上游基线、本地补丁、协议与 ABI 冻结范围、许可证边界、依赖策略和后续同步规则。

## 1. 快照现状

- 快照位置：`desktop/deps/submodules/minirtc`
- 快照不含 `.git`，无法通过 `git describe` 或 reflog 还原历史；上游代码以完整文件快照形式随仓库提交。
- 公开头文件：`src/api/minirtc.h`。导出函数使用 C linkage，类型和部分内联实现依赖 C++17，调用方需使用 C++ 编译。
- `xmake.lua` 中的工程版本为 `0.0.1`。
- 当前快照共 598 个上游文件 + 本说明文件，依赖由 `xmake.lua` 的 `add_requires` 在线拉取并编译，不随仓库提交。

## 2. 当前上游基线

上游仓库：`https://github.com/kunkundi/minirtc`，开发分支 `dev`。

| 项目 | 值 |
| --- | --- |
| commit | `08d63398440b9205fadd826e7a871fc0d2950635`（`08d6339`） |
| 提交时间 | 2026-12-19 04:26:43 +08:00 |
| 提交标题 | `[fix] initialize libnice socket address lengths on macOS and iOS, refs #1168` |
| 上游桌面端引用 | CrossDesk `a3e9a43d`（`v1.7.13-2`，2026-12-19）固定的 `deps/submodules/minirtc` |

### 2.1 本次同步范围（`ac9fc19..08d6339`）

2026-12-19 从 Odesk 原基线 `ac9fc19` 整体同步到 `08d6339`，共 56 个上游提交（92 个文件，+2768/−889）：

| 类别 | 代表提交 | 主要价值 |
| --- | --- | --- |
| 滚动/桌面画质与自适应 | `c338afd`、`e3a4f1d`、`fb5e5c5`、`2069b80`、`5c65f16`、`0642e18`、`f37bebd`、`e16a23f`、`7a41def`、`34ccc04`、`6968914`、`155af58`、`793c852`、`986b237`、`593d3b7`、`33d7d65`、`d7fa98f`、`d801ded`、`e045dd3`、`20e63cb` | 修复滚动暂停后反复降分辨率/细节丢失、HEVC 桌面画质与刷新预算、分辨率升降级抖动，滚动场景优先保留清晰度与节奏 |
| 桌面编码队列/采集背压 | `0e051ca`、`d1f0281`、`4c4f465`、`df04fc2`、`5b126cd`、`ed047a5`、`adf11e4` | 优先实时采集帧、向采集源上报持续帧率上限、限制队列与 resize 重试，减少积压和掉帧 |
| 编码器/Quick Sync/AV1 | `fd1a704`、`4709f6c`、`48c15a0`、`04ca205`、`190e022`、`5710876`、`e41bbb5`、`07d3e60`、`1aab865` | 稳定 Windows 编码器选择与 Quick Sync HEVC 帧节奏、修 QP 缓存；AV1 适配/恢复 |
| RTP/RTX/FEC/拥塞与 pacing | `18a64a2`、`c3e1e1d`、`5a7e8b4`、`5950a51`、`8860f09`、`12ad145`、`13e67f7`、`1b33414`、`32cd5c7`、`a929fdf`、`64ce6f4`、`9c725ba` | 修重复/乱序 RTP 污染拥塞反馈、及时回收 ACK 包与冗余 RTX、按 paced 吞吐约束队列，降低突发丢包后的恢复抖动 |
| ICE/其他 | `e33282e`、`08d6339`、`d094b6e`、`5808ede`、`bff6e8a`、`bc45e3a`、`ed047a5` | 多出口 ICE 探测、macOS/iOS libnice 地址长度修复；原生 SVC 改为 opt-in 实验默认（`MiniRtcSetExperimentalSvc`）；HEVC 小 NAL 聚合协商 |

关键行为变化：

- **滚动/桌面自适应**：修复滚动暂停后反复降分辨率、静止/低节奏桌面细节回退、HEVC 分辨率升降级反复试探；Balanced 桌面对滚动突发的码率和帧节奏更稳。
- **接口增量**：`minirtc.h` 新增 `MiniRtcGetVideoSourceFrameRateLimit`（桌面端用于按活跃观看端上报采集帧率上限）与 `MiniRtcSetExperimentalSvc`（原生 SVC 默认关闭，显式开启才启用）；既有 API、数据通道与信令协议保持兼容。
- **本地 HEVC 补丁已合并上游**：上游改为在构造 `ResolutionAdapter` 时直接传入协商的 `VideoCodecType`（原生 `video_codec_type_`、Web track `type`），原 `SetHevc(bool)` 及每帧调用补丁不再需要。
- **NVENC 驱动要求**：仍需支持 NVENC SDK 13.0 的驱动（Windows/Linux 约 570+），旧驱动回退 WMF/OpenH264。

### 2.2 历史基线

- 2026-12-04：基线固化 `eb20825`（542 文件），完成 `eb20825..aa3f9c9` 7 个提交评估。
- 2026-12-10：对齐 CrossDesk v1.7.9-1，更新到 `7455218`（568 文件）。
- 2026-12-18 早：对齐 CrossDesk v1.7.13 系列，更新到 `ba4208a`，保留本地补丁。
- 2026-12-18 晚：对齐 CrossDesk `395be82c` 的 MiniRTC 指针，更新到 `ac9fc19`（SVC/时间分层、每流码率分配、Balanced 保分辨率降帧率、NVDEC 尺寸重建、NVENC 13）。
- 2026-12-19：对齐 CrossDesk `a3e9a43d`（`v1.7.13-2`）的 MiniRTC 指针，更新到 `08d6339`（当前）。

## 3. 本地补丁（必须保留）

同步上游后，本地相对 `08d6339` 仅保留以下 4 个源码/构建补丁和本说明文件（原 HEVC `SetHevc` 两处补丁已由上游合并）：

| 文件 | 补丁内容 | 原因 |
| --- | --- | --- |
| `src/qos/pacing_controller.cc` | `ExpectedQueueTime()` 中 `adjusted_media_rate_.IsZero()` 返回零 | 防止暂停/启动初期码率为 0 时除零崩溃 |
| `src/qos/web/web_qos_controller.cpp` / `.h` | Web QoS 反馈 15 秒宽限与阶梯平滑，避免一次反馈断档直接砸到 500kbps | 修复 Web 卡顿/画质跳水（`9de4e0d`） |
| `src/transport/ice_transport_controller.cpp` | `update.pacer_config` 更新后若 `data_rate()` 为零则 reset | 防止 pacer 收到零码率配置触发异常 |
| `xmake.lua` | 保留 `MINIRTC_SHARED` 开关，控制 `target("minirtc")` 的 `static`/`shared` | Odesk 共享库合法合规替换与打包需求 |
| `UPSTREAM.md` | 本说明 | 记录基线、补丁和同步历史 |

复核方法：

```sh
git -C .work/minirtc archive 08d6339 | tar -xf - -C /tmp/minirtc-08d6339
# 逐文件比较 /tmp/minirtc-08d6339 与 desktop/deps/submodules/minirtc；
# 除上表 5 个补丁文件和 UPSTREAM.md 外应完全一致
```

## 4. 协议与 ABI 冻结

以下内容保持兼容，不修改既有语义：

- `minirtc.h` 中已有导出函数签名、枚举值、结构体布局和回调语义；本次新增 `MiniRtcGetVideoSourceFrameRateLimit`、`MiniRtcSetExperimentalSvc` 为纯增量接口（既有 `MiniRtcSetVideoLayerLimit` 保留）。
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
- 本次 `08d6339` 不新增 xmake 包版本要求（`xmake.lua` 无上游改动）；新增的本地 optics/bitrate/temporal 代码会自动被现有 `xmake.lua` 的 `src/qos`、`src/media/**` 通配规则收录，无需修改 Odesk 构建清单。
- 升级依赖时必须显式更新锁文件，否则 CI 会因锁定校验失败拦住静默漂移。

## 7. 平台与回归重点

按上游 `08d6339` 评估，以下场景必须在 CI/真机回归：

| 平台 | 回归重点 |
| --- | --- |
| Windows NVIDIA | NVENC 13 驱动（570+）下 H.264/HEVC/AV1 编码、时域分层、分辨率切换；**鼠标滚动长页面/列表时不掉帧、不反复降分辨率**；老驱动回退 WMF/OpenH264 行为 |
| Windows AMD/Intel | 老 AMD OpenH264 软件编码、GDI/DXGI 采集、Quick Sync HEVC 帧节奏与 QP 修复、WMF/QSV 初始化和分辨率重建；滚动场景 |
| Web | HEVC 2K 画质、H.264 Web 回退、QoS 宽限、SVC/分层协商后旧 Web 兼容 |
| macOS/Linux | VideoToolbox / NVENC / OpenH264、AV1 SVT-AV1、原生 SVC 默认关闭行为、libnice 地址长度修复 |
| 多流/多控制端 | 每流码率分配、按活跃观看端上报采集帧率上限（`MiniRtcGetVideoSourceFrameRateLimit`）、多显示器独立流、同时观看/控制时带宽分配 |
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
