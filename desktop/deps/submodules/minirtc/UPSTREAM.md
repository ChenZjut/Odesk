# MiniRTC 上游基线与自研接管说明（P0）

本文记录 `deps/submodules/minirtc` 快照的来源、当前识别到的上游基线、协议与
ABI 冻结范围、许可证边界和后续接管策略。P0 阶段只做事实记录，不修改 MiniRTC
源码，也不改变任何线上协议字段。

## 1. 快照现状

- 快照位置：`desktop/deps/submodules/minirtc`
- 快照不含 `.git`，无法通过 `git describe` 或 reflog 还原历史。
- 公开头文件：`src/api/minirtc.h`。导出函数使用 C linkage，但头文件中的类型
  依赖 C++17，因此调用方必须使用 C++ 编译。
- `xmake.lua` 中的工程版本为 `0.0.1`。
- 源码规模约 73k 行（含捆绑的第三方代码）。
- 依赖由 `xmake.lua` 的 `add_requires` 在线拉取并编译，不随仓库提交。

## 2. 上游溯源

上游仓库：`https://github.com/kunkundi/minirtc`，`mcp` 分支。

### 已固化的基线：`7455218`

| 项目 | 值 |
| --- | --- |
| commit | `74552184ecd04a67eafff4362f030703264b70a4` |
| tree | `c2127723478b2339c5bab2b47f44ebeb27b3b596` |
| 提交时间 | 2026-12-09T01:58:27+08:00 |
| 提交标题 | `[fix] call FreeMibTable with the correct Windows x86 calling convention, refs #823` |

该提交即 CrossDesk `v1.7.9-1` 固定的 MiniRTC 版本（`deps/submodules/minirtc`）。

固化结论（2026-12-10 复核）：

- 本地快照共 568 个文件，其中 567 个与 `7455218` 的原始 Git blob 逐字节
  一致（SHA-256 全部相同），唯一多出的文件是本说明 `UPSTREAM.md`。
- 基线本身不存在本地源码补丁；唯一的构建补丁是 `xmake.lua` 中
  `minirtc` 目标按 `MINIRTC_SHARED` 切换静态/共享库（见第 6 节）。
- 上一版基线 `eb20825`（2026-12-01）已整体替换为 `7455218`，包含
  `aa3f9c9` 之后的代理、TURN over TLS、ID 会话与 ICE 修复；第 7 节的
  7 个提交均已随新基线合入。

复核方法：

```sh
git clone https://github.com/kunkundi/minirtc upstream
git -C upstream checkout 7455218
git -C upstream archive --format=tar -o 7455218.tar 7455218
mkdir base && tar -xf 7455218.tar -C base
# 逐文件比较 base 与本地快照；除 UPSTREAM.md 外应完全一致
```

后续同步策略（P1）：继续跟随上游 `mcp` 分支，涉及协议字段或 ABI 的提交先
记录再合入，不直接覆盖快照。以下 7 个提交已在 `7455218` 基线中：

| 提交 | 日期 | 标题 |
| --- | --- | --- |
| `e42885d` | 2026-12-01 | `[perf] reduce SVT-AV1 input copies and use M10 for high-FPS balanced streams` |
| `d75a509` | 2026-12-01 | `[fix] Prevent network bitrate counters from wrapping` |
| `3eff9f0` | 2026-12-02 | `Merge pull request #20 from jihtsan/fix/network-bitrate-overflow` |
| `af4b876` | 2026-12-02 | `[fix] select the SVT-AV1 preset using the effective frame rate` |
| `3931baa` | 2026-12-02 | `Merge pull request #18 from yangguangjin/perf/svt-av1-high-fps` |
| `9096c8b` | 2026-12-03 | `[fix] recover from Windows HEVC encoder buffer errors` |
| `aa3f9c9` | 2026-12-03 | `[fix] tune Quick Sync desktop quality and prevent truncated H.264 frames` |

## 3. 协议与 ABI 冻结

在接管过程中，以下内容保持只读，避免与既有桌面端、Web 端、移动端和自建信令
服务失去兼容：

- `minirtc.h` 中已有的导出函数签名、枚举值与回调语义。
- 数据通道协议名：`crossdesk-control-v1`、`crossdesk-input-v1`、
  `crossdesk-file-v1`、`crossdesk-qos-v1`。
- 信令消息字段与错误码。
- 文件传输与剪贴板帧格式（小端头、魔数、分块大小）。

如需演进，使用新增接口或协议版本号，不修改既有语义。

## 4. 许可证与闭源边界

现状（详见 `LICENSE` 与 `THIRD_PARTY_NOTICES.md`）：

- MiniRTC 原始代码：`LGPL-3.0-only`。
- WebRTC 派生代码（`src/common`、`src/qos`、部分 RTP/RTCP 与
  `h264_bitstream_parser.*`）：WebRTC 的 BSD 许可证与 `PATENTS` 文件。
- NVIDIA 接口头文件（`thirdparty/nvcodec/interface`）：MIT 风格许可
  （LICENSE 为 Copyright 2010-2021 NVIDIA，部分头文件至 2022；允许复制、
  修改、再分发，需保留版权与许可声明），可随源码分发；
  `thirdparty/nvcodec/interface/LICENSE` 为许可文本。
- NVIDIA Video Codec SDK 示例/二进制（`src/media/nvcodec` 使用路径）：受 NVIDIA
  SDK EULA 约束，再分发条款仍需按实际 SDK 版本确认；头文件版本为
  `NVENCAPI 12.0`。确认前不把 SDK 二进制纳入发布包；若确认受限，则替换为
  不依赖 SDK 示例的实现。
- inih：`src/inih/LICENSE`。

对闭源产品的影响：

- LGPL-3.0 允许专有应用通过**动态链接**使用 MiniRTC，但需要随产品提供许可证、
  版权声明、可替换的共享库，并允许用户重新链接修改后的 MiniRTC。
- 当前桌面壳本身是 `GPL-3.0-only`。如果目标是闭源分发，仅替换 MiniRTC 的构建
  方式不足以改变桌面壳的 GPL 义务；需要另行决定桌面壳的许可路线或替换方案。
- 在完成上述边界设计前，不对 MiniRTC 做影响链接方式的改动。

## 5. 依赖镜像与锁定

已落地：

- `desktop/xmake.lua` 在桌面平台（Windows/macOS/Linux）开启
  `set_policy("package.requires_lock", true)`，解析结果写入
  `desktop/xmake-requires.lock`。锁文件记录每个包的版本、包名哈希，以及
  xmake-repo 的提交（当前为 `dc36fed2...`）。
- 当前锁文件覆盖 `windows|x64`。Linux、macOS 首次在对应 CI 配置时会追加各自
  平台的条目，提交后即固定。移动端（Android/iOS/Harmony）暂不启用锁定，避免
  首次配置因缺少平台条目而中断。
- 内部镜像通过 `desktop/scripts/xmake-mirror.lua`（xmake proxy PAC）在拉取阶段
  重写 GitHub URL：`xmake g --proxy_pac=<绝对路径>`，并设置
  `ODESK_MIRROR_HOST=<内部 Git 主机>`。镜像需按原路径代理 GitHub 仓库与源码
  归档，保持提交/tag 不变；未设置变量时 URL 不变。该方式不改变锁文件中的仓库
  标识，锁文件可在不同机器间复用。
- 锁定校验已验证：将锁文件中的包版本改为不存在的版本后，`xmake f` 以
  `cannot get url of package(...)` 失败；恢复后配置通过。
- 升级依赖时必须显式更新锁文件，否则构建会因锁定校验失败；这样可避免 CI
  静默漂移。

`xmake.lua` 当前声明的直接依赖及版本：

- `asio 1.32.0`、`nlohmann_json 3.11.3`、`spdlog 1.14.1`
- `websocketpp 0.8.2`、`libsrtp v2.7.0`、`openfec 1.4.2`、`libopus 1.5.1`
- `openh264 2.6.0`、`dav1d 1.4.3`、`libyuv 2025.8.14`、`concurrentqueue 1.0.4`
- `libnice 0.1.24`、`svt-av1 v3.0.2`、`aom 3.9.0`（可选）、`kcp 1.7`
- `libdatachannel 0.24.5`（依据构建选项启用）
- UPnP 路径还引入 GUPnP IGD、GUPnP、GSSDP、libsoup、libxml2、libpsl、
  nghttp2、SQLite 等系统或 xmake 包。

风险与待办（P1）：

- 依赖通过在线包源解析，构建结果受包源可用性影响。镜像入口已提供（PAC），但
  内部镜像主机尚未部署；部署前 CI 仍直连 GitHub。
- Linux/macOS 锁条目需在对应平台首次配置时生成并提交。本轮环境无 Docker、WSL
  与 macOS，无法本地生成，交由各平台 CI 完成。各平台运行
  `python scripts/check-requires-lock.py`：锁文件在配置后发生变化即失败，提示
  提交新增的平台条目；未变化则说明当前平台已被锁文件覆盖。
- 记录每个依赖的许可证文本与版本来源，补齐产品发布层的 notices。

## 6. 接管策略结论

采用“接管式自研”，而不是从零重写传输层：

1. **冻结 ABI 与协议**：以 `minirtc.h` 和现有数据通道协议为契约。
2. **先建立可重复构建与精确基线**：基线已固化为 `eb20825`；7 个上游提交的
   评估已完成（见 §7）。下一步是恢复版本历史（重新引入 `.git` 或 vendor
   基线）。
3. **分模块替换**：按信令、媒体采集/编码、RTP/RTCP、拥塞控制、文件传输等
   边界逐块替换或重写，每块都保持对外行为不变。
4. **不自研 ICE/DTLS/SRTP**：继续复用 libnice、libdatachannel/libsrtp 等成熟
   实现，把研发投入放在差异化能力上。
5. **共享库构建**：已提供 `MINIRTC_SHARED` 构建选项。
   - 默认关闭，保持静态链接；`xmake f --MINIRTC_SHARED=true` 后 `minirtc`
     目标切换为 `shared`，生成可独立替换的动态库。
   - `minirtc.h` 的 `MINIRTC_API` 已按平台导出符号，公开 API 只使用 C 类型，
     因此 Windows 共享库可继续使用静态 CRT（`/MT`），不会出现跨 CRT 的 C++
     对象所有权问题。
   - 桌面端与 CLI 均通过 `add_deps("minirtc")` 链接，共享模式下自动链接导入库；
     发布包需把 `minirtc.dll`/`libminirtc.so`/`libminirtc.dylib` 与主程序一起
     分发。
   - Windows 暂不切换到 `/MD`：现有第三方静态依赖均按 `/MT` 构建，单独切换
     MiniRTC 会引入 CRT 混用风险。若未来需要跨模块共享 CRT，应作为独立任务
     统一调整。

## 7. 上游提交评估（`eb20825..aa3f9c9`）

评估方式：在临时克隆 `$TEMP\minirtc-upstream-mcp`（HEAD `aa3f9c9`）中逐个
`git show --stat` 与 diff 审阅。7 个提交均为媒体编码或统计实现修复，未修改
`crossdesk-*` 协议字段、数据通道语义或公开 API 布局。

| 提交 | 内容 | 影响文件 | 协议/ABI | 风险与回归重点 |
| --- | --- | --- | --- | --- |
| `e42885d` | SVT-AV1 减少输入拷贝，高帧率 balanced 使用 M10 | 4 个，+27/−19 | 无 | 低；AV1 高帧率画质与 CPU |
| `3931baa` | 合并 PR #18（内容同 `e42885d`） | 同上 | 无 | 同上 |
| `af4b876` | SVT-AV1 preset 按有效帧率选择 | 1 个，+8/−8 | 无 | 低；30/60/120fps preset 选择 |
| `d75a509` | 网络码率计数器饱和到 `UINT32_MAX`，避免回绕 | 4 个，+113/−27 | `minirtc.h` 仅注释 | 低；长会话统计显示 |
| `3eff9f0` | 合并 PR #20（内容同 `d75a509`） | 同上 | 同上 | 同上 |
| `9096c8b` | Windows WMF HEVC 编码缓冲错误恢复 | 1 个，+26/−10 | 无 | 中低；Windows HEVC 会话 |
| `aa3f9c9` | Intel Quick Sync 桌面画质调优，避免 H.264 截断帧 | 1 个，+38/−22 | 无 | 中低；Windows QSV H.264 |

结论：建议按上表顺序全部合入。合入时按平台回归：AV1 高帧率（SVT-AV1）、
长会话码率统计（全平台）、Windows HEVC（WMF）、Windows QSV H.264。合并提交
`3931baa`、`3eff9f0` 可与对应内容提交一并处理，不单独评估。

## 8. 变更记录

| 日期 | 变更 |
| --- | --- |
| 2026-12-04 | 建立 P0 记录：上游候选、比对结果、协议冻结、许可证与依赖现状 |
| 2026-12-04 | P1 基线固化：确认为 `eb20825` 原样（542 个文件逐字节一致），无本地源码补丁 |
| 2026-12-04 | P1 构建：加入依赖锁 `xmake-requires.lock`；新增 `MINIRTC_SHARED` 共享库选项（唯一构建补丁） |
| 2026-12-04 | P1 依赖镜像：改用 proxy PAC（`scripts/xmake-mirror.lua`）在拉取阶段重写 URL，避免锁文件绑定机器路径；验证锁定校验会拒绝被篡改的版本 |
| 2026-12-04 | P1 许可证：确认 NVENC 接口头文件为 MIT 风格许可；SDK 示例再分发仍受 EULA 约束 |
| 2026-12-04 | P1 上游评估：完成 `eb20825..aa3f9c9` 7 个提交的逐项评估，均无协议/ABI 变更 |
| 2026-12-10 | 对齐 CrossDesk 1.7.9-1：基线整体更新到 `7455218`（567 个文件逐字节一致），仅保留 `MINIRTC_SHARED` 构建补丁与本文 |
