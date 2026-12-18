# MiniRTC 上游基线与自研接管说明

本文记录 `deps/submodules/minirtc` 快照的来源、当前上游基线、本地补丁、协议与 ABI 冻结范围、许可证边界、依赖策略和后续同步规则。

## 1. 快照现状

- 快照位置：`desktop/deps/submodules/minirtc`
- 快照不含 `.git`，无法通过 `git describe` 或 reflog 还原历史；上游代码以完整文件快照形式随仓库提交。
- 公开头文件：`src/api/minirtc.h`。导出函数使用 C linkage，类型和部分内联实现依赖 C++17，调用方需使用 C++ 编译。
- `xmake.lua` 中的工程版本为 `0.0.1`。
- 当前快照共 598 个文件，依赖由 `xmake.lua` 的 `add_requires` 在线拉取并编译，不随仓库提交。

## 2. 当前上游基线

上游仓库：`https://github.com/kunkundi/minirtc`，开发分支 `dev`。

| 项目 | 值 |
| --- | --- |
| commit | `ac9fc1985b848bc428338d79f76610340a62654b`（`ac9fc19`） |
| 提交时间 | 2026-12-18 17:28:06 +08:00 |
| 提交标题 | `Merge remote-tracking branch 'origin/dev' into dev` |
| 上游桌面端引用 | CrossDesk `395be82c`（2026-12-18 17:33）固定的 `deps/submodules/minirtc` |

### 2.1 本次同步范围（`ba4208a..ac9fc19`）

2026-12-18 从 Odesk 原基线 `ba4208a` 整体同步到 `ac9fc19`，包含以下 6 个上游提交（另包含合并提交）：

| 提交 | 内容 | 协议/ABI | 主要价值 |
| --- | --- | --- | --- |
| `7432c57` | 原生连接自适应时间/空间视频分层（SVC） | `minirtc.h` 新增 `MiniRtcSetVideoLayerLimit`，原有接口不变 | 弱网/多端转发可分层丢弃，降低卡顿与码率尖峰 |
| `d3c5577` | 硬件编码器与 SVT-AV1 时间分层 | 沿用新增接口，数据通道协议名不变 | 硬件 H.264/HEVC/AV1 可发 L1T2，弱网更稳 |
| `e618906` | NVENC 升级到 Video Codec SDK 13.0 + HEVC/AV1 时域 SVC | 原有接口不变；NVENC 驱动要求提升 | NVENC 支持时域分层与新版编码接口 |
| `0d03d8a` | 每流码率分配，重新调整 Balanced 视频自适应 | 原有接口不变 | 多流/多显示器按比例分配码率；Balanced 在带宽不足时优先保分辨率、降帧率，而不是立刻掉分辨率 |
| `bf0ce93` | NVDEC 显示尺寸变化时重建输出缓冲 | 无 | 修复分辨率切换/缩放后解码画面异常（upstream #1141） |
| `70460d8` | 改进 Balanced 桌面画质、减少 NVENC resize stall | 无 | 低带宽桌面文字更清晰，减少编码尺寸切换停顿 |

关键行为变化：

- **Balanced 画质策略**：从“保帧率、优先降分辨率”改为“优先保分辨率、按需降帧率”，码率紧张时在 30 → 24 → 20 → 15 fps 间调整，并移除了旧版 `low_frame_rate required_fps=30` 导致升级探针卡死的逻辑。
- **NVDEC 输出缓冲**：解码器尺寸变化时重建缓冲，避免分辨率变化后渲染失败或黑屏。
- **NVENC 驱动要求**：上游升级到 NVENC SDK 13.0.19，README 明确需要支持 API 13.0 的 NVIDIA 驱动（Windows/Linux 约 570+）。旧驱动上 NVENC 可能初始化失败并按 MiniRTC 逻辑回退 WMF/OpenH264；发布验证需覆盖老驱动机器，必要时提示升级驱动。
- **SVC 互操作**：新增接口是可选能力；桌面端未调用 `MiniRtcSetVideoLayerLimit` 时使用默认层数。旧版本桌面端/移动端/Web 的兼容性由信令与 RTP 协商回退保证，回归时需覆盖新↔旧客户端互通。

### 2.2 历史基线

- 2026-12-04：基线固化 `eb20825`（542 文件），完成 `eb20825..aa3f9c9` 7 个提交评估。
- 2026-12-10：对齐 CrossDesk v1.7.9-1，更新到 `7455218`（568 文件）。
- 2026-12-18 早：对齐 CrossDesk v1.7.13 系列，更新到 `ba4208a`，保留本地补丁。
- 2026-12-18 晚：对齐 CrossDesk `395be82c` 的 MiniRTC 指针，更新到 `ac9fc19`（当前）。

## 3. 本地补丁（必须保留）

同步上游后，本地相对 `ac9fc19` 仅保留以下 7 个源码/构建补丁和本说明文件：

| 文件 | 补丁内容 | 原因 |
| --- | --- | --- |
| `src/media/resolution_adapter/resolution_adapter.h` | `hevc_` 改为可变，新增 `SetHevc(bool)` | Web/原生生化流按实际协商编码器选择自适应上限 |
| `src/transport/datachannel_transport.cpp` | 发送视频帧前 `SetHevc(stream->video_codec_type_ == VideoCodecType::H265)` | 修复 Web HEVC 2K 画质被按 H.264 上限压制（`9de4e0d`） |
| `src/qos/pacing_controller.cc` | `ExpectedQueueTime()` 中 `adjusted_media_rate_.IsZero()` 返回零 | 防止暂停/启动初期码率为 0 时除零崩溃 |
| `src/qos/web/web_qos_controller.cpp` / `.h` | Web QoS 反馈 5 秒宽限与阶梯平滑，避免一次反馈断档直接砸到 500kbps | 修复 Web 卡顿/画质跳水（`9de4e0d`） |
| `src/transport/ice_transport_controller.cpp` | `update.pacer_config` 更新后若 `data_rate()` 为零则 reset | 防止 pacer 收到零码率配置触发异常 |
| `xmake.lua` | 保留 `MINIRTC_SHARED` 开关，控制 `target("minirtc")` 的 `static`/`shared` | Odesk 共享库合法合规替换与打包需求 |
| `UPSTREAM.md` | 本说明 | 记录基线、补丁和同步历史 |

复核方法：

```sh
git -C .work/minirtc archive ac9fc19 | tar -xf - -C /tmp/minirtc-ac9fc19
# 逐文件比较 /tmp/minirtc-ac9fc19 与 desktop/deps/submodules/minirtc；
# 除上表 7 个补丁文件和 UPSTREAM.md 外应完全一致
```

## 4. 协议与 ABI 冻结

以下内容保持兼容，不修改既有语义：

- `minirtc.h` 中已有导出函数签名、枚举值、结构体布局和回调语义；本次新增 `MiniRtcSetVideoLayerLimit` 为纯增量接口。
- 数据通道协议名：`crossdesk-control-v1`、`crossdesk-input-v1`、`crossdesk-file-v1`、`crossdesk-qos-v1`。
- 信令消息字段与错误码；新增视频分层/码率分配通过能力协商向后兼容。
- 文件传输与剪贴板帧格式（小端头、魔数、分块大小）。

后续同步原则：先核对上游 `dev` 与本地快照差异，再评估协议/ABI 影响；保留上表 7 个本地补丁，任何新增/删除补丁必须同步更新本文件并在提交说明中列明。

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
- 本次 `ac9fc19` 不新增 xmake 包版本要求；新增的本地 optics/bitrate/temporal 代码会自动被现有 `xmake.lua` 的 `src/qos`、`src/media/**` 通配规则收录，无需修改 Odesk 构建清单。
- 升级依赖时必须显式更新锁文件，否则 CI 会因锁定校验失败拦住静默漂移。

## 7. 平台与回归重点

按上游 `ac9fc19` 评估，以下场景必须在 CI/真机回归：

| 平台 | 回归重点 |
| --- | --- |
| Windows NVIDIA | NVENC 13 驱动（570+）下 H.264/HEVC/AV1 编码、时域分层、分辨率切换；老驱动回退 WMF/OpenH264 行为 |
| Windows AMD/Intel | 老 AMD OpenH264 软件编码、GDI/DXGI 采集、WMF/QSV HEVC/H.264 初始化和分辨率重建 |
| Web | HEVC 2K 画质、H.264 Web 回退、QoS 宽限、SVC/分层协商后旧 Web 兼容 |
| macOS/Linux | VideoToolbox / NVENC / OpenH264、AV1 SVT-AV1、空间/时间分层 |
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
