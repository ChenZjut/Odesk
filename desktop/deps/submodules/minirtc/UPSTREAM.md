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

上游候选仓库：`https://github.com/kunkundi/minirtc`。

对 `mcp` 分支若干提交与本地快照逐文件比对（`bad` 为内容不一致文件数，
`missing` 为上游存在、本地缺失的文件数）：

| 上游提交 | bad | missing |
| --- | --- | --- |
| `eb20825` | 15 | 0 |
| `3eff9f0` | 18 | 1 |
| `d75a509` | 18 | 1 |
| `e42885d` | 19 | 0 |
| `af4b876` | 19 | 0 |
| `3931baa` | 22 | 1 |
| `9096c8b` | 23 | 1 |
| `aa3f9c9`（分支 HEAD） | 23 | 1 |

结论：

- 最接近的上游提交是 `eb20825`（15 个文件不一致，文件集合完整）。
- 本地快照不是任何一个已比对提交的原样副本；`eb20825` 之上至少还存在本地
  修改。差异来源尚未逐个确认，可能是 CrossDesk 时期的补丁，也可能是
  `eb20825` 之后、`3eff9f0` 之前的上游提交内容。
- 精确基线仍待后续逐文件 diff 后固化。P0 不据此回退或覆盖任何文件。

> 待办（P1）：导出 15 个差异文件的清单与 diff，确认哪些属于上游演进、哪些属于
> 本地补丁，并把确认后的基线提交哈希写入本节。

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
- NVIDIA 接口头文件与 SDK 示例：NVIDIA EULA；示例对应 SDK 版本未记录，再分发
  许可仍需确认。
- inih：`src/inih/LICENSE`。

对闭源产品的影响：

- LGPL-3.0 允许专有应用通过**动态链接**使用 MiniRTC，但需要随产品提供许可证、
  版权声明、可替换的共享库，并允许用户重新链接修改后的 MiniRTC。
- 当前桌面壳本身是 `GPL-3.0-only`。如果目标是闭源分发，仅替换 MiniRTC 的构建
  方式不足以改变桌面壳的 GPL 义务；需要另行决定桌面壳的许可路线或替换方案。
- 在完成上述边界设计前，不对 MiniRTC 做影响链接方式的改动。

## 5. 依赖锁定

`xmake.lua` 当前声明的直接依赖及版本：

- `asio 1.32.0`、`nlohmann_json 3.11.3`、`spdlog 1.14.1`
- `websocketpp 0.8.2`、`libsrtp v2.7.0`、`openfec 1.4.2`、`libopus 1.5.1`
- `openh264 2.6.0`、`dav1d 1.4.3`、`libyuv 2025.8.14`、`concurrentqueue 1.0.4`
- `libnice 0.1.24`、`svt-av1 v3.0.2`、`aom 3.9.0`（可选）、`kcp 1.7`
- `libdatachannel 0.24.5`（依据构建选项启用）
- UPnP 路径还引入 GUPnP IGD、GUPnP、GSSDP、libsoup、libxml2、libpsl、
  nghttp2、SQLite 等系统或 xmake 包。

风险与待办（P1）：

- 依赖通过在线包源解析，构建结果受包源可用性影响。需要建立内部镜像或离线
  包缓存，并在 CI 中固定解析结果。
- 记录每个依赖的许可证文本与版本来源，补齐产品发布层的 notices。

## 6. 接管策略结论

采用“接管式自研”，而不是从零重写传输层：

1. **冻结 ABI 与协议**：以 `minirtc.h` 和现有数据通道协议为契约。
2. **先建立可重复构建与精确基线**：恢复版本历史（重新引入 `.git` 或 vendor
   基线），固化 15 个差异文件的性质。
3. **分模块替换**：按信令、媒体采集/编码、RTP/RTCP、拥塞控制、文件传输等
   边界逐块替换或重写，每块都保持对外行为不变。
4. **不自研 ICE/DTLS/SRTP**：继续复用 libnice、libdatachannel/libsrtp 等成熟
   实现，把研发投入放在差异化能力上。
5. **共享库构建**：为满足 LGPL 动态链接与可替换要求，后续将 MiniRTC 改为
   明确导出、可独立替换的共享库，同时保持桌面端链接方式可控。

## 7. 变更记录

| 日期 | 变更 |
| --- | --- |
| 2026-12-04 | 建立 P0 记录：上游候选、比对结果、协议冻结、许可证与依赖现状 |
