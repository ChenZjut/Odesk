# Odesk 架构约束

本文记录跨仓库的硬性架构与许可约束。与具体实现冲突时，以本文为准。

[Odesk 1.0 产品与引擎设计](engineering/odesk-rtc.md)记录目标架构和验收方式。当前构建与发布仍按本文执行。若 1.0 改变依赖或分发方式，应按下方变更审查流程同步更新对应约束与发布检查。

### 1.0 研发验证范围

`next/` 的[原生检查](../.github/workflows/next-check.yml)和旧版发行线独立。默认目标不链接媒体库。开启验证时，`native` 单独链接锁定 WebRTC 静态库，`h264` 单独链接本次源码编译的 OpenH264。Mac 13 的历史 SDK 仅限兼容性测试。工作流只上传日志、摘要及许可文件。[依赖记录](engineering/selection-1.0.md#sdk03)与[原生检查指纹](testing/03a-native.json)按实际构建提交归档。

若将其中任一库链接到交付应用，须按实际版本、编译选项、链接组件和分发路径逐项核对来源、对应源码、许可与专利条件，补足产品通知和发布检查。测试工作流无发行权限。0.4.x 的 MiniRTC 动态链接、替换、通知和源码要求继续适用。

## 许可边界

### 事实基线

- `desktop/` 是 CrossDesk（GPL-3.0-only）的衍生作品。Odesk 自研代码已编入同一个
  GPL 进程，按 GPLv3 组合作品认定，整个桌面二进制受 GPL 约束。
- **客户端侧不存在“部分开源”空间。** `desktop/` 全开源是既定事实，不是可选项。
- `server/` 为 LGPL-3.0；`web/` 为 LGPL-3.0（已按上游 CrossDesk Web 客户端
  补 `web/LICENSE`）；`desktop/deps/submodules/minirtc/` 为 LGPL-3.0-only。
- `business/` 为 Odesk 自有闭源业务服务，独立进程、独立数据库；许可声明见
  `business/LICENSE`。**该目录已移出本仓库**，仓库归档为开源快照后不再包含其
  代码与产物，下表与门禁描述保留为当时的设计记录。

### 采用方案：开核 + 闭服务

| 组件 | 许可 | 开源 | 说明 |
| --- | --- | --- | --- |
| `desktop/` | GPL-3.0-only | 是 | 含 Odesk UI、采集、输入、会话与 MiniRTC 链接 |
| `server/` | LGPL-3.0 | 是 | 信令、设备身份、在线状态、TURN 凭据 |
| `web/` | LGPL-3.0 | 是 | React 控制台；部署时需提供许可证与源码获取方式 |
| `minirtc` | LGPL-3.0-only | 是 | 修改公开；开发默认静态，发布需显式动态链接 |
| `business/` | 商业许可 | 否 | 配对路由、设备绑定；后续账号/组织/计费/审计 |

`business/` 只通过 HTTPS 或消息与其它组件通信，不进入任何 GPL/LGPL 二进制。

### 硬规则

1. `desktop/`、`server/`、`web/` 不得链接或包含 `business/` 的代码、头文件或
   构建路径，只允许 HTTP/消息通信。
2. 该规则由 `.github/workflows/license-boundary.yml` 检查；构建文件或常见源码
   `include`/`import` 命中 `business/` 路径即失败。**复制代码、二进制依赖和
   特殊构建方式仍无法自动识别，需人工审查。**
3. 依赖许可策略：
   - `business/` 仅允许 MIT、Apache-2.0、BSD 等宽松许可；禁止 GPL/AGPL/LGPL。
   - `server/`、`web/` 禁止引入 AGPL；LGPL 依赖需履行对应义务。
   - `desktop/` 仅允许与 GPLv3 兼容的许可（MIT、BSD、Apache-2.0、BSL、
     MPL-2.0、LGPL、GPL）；AGPL、专有、未知许可需单独审查。
   - `.github/workflows/deps-license-check.yml` 对 `business/` 违规为阻塞；
     `desktop/`、`server/`、`web/` 的待复核项为 warning。检查范围覆盖四个目录。
4. MiniRTC 保持 LGPL-3.0，修改公开；发布构建必须显式使用
   `--MINIRTC_SHARED=true`，并附带许可证、可替换的动态库与源码获取方式。
   开发构建默认静态；发布工作流已显式启用动态链接，Windows/Linux/macOS 打包
   脚本都会把动态库放进安装包或便携包。
5. 差异化能力放在 `business/` 或独立进程；不得放入 `libminirtc`，也不得编入
   GPL 桌面进程。

### 发布合规门禁

`.github/workflows/release-compliance.yml` 在 tag 与手动触发时以 `--strict`
检查仓库级许可证与发布形态；`desktop-build.yml` 的 release job 在打包后以
`--artifacts release --strict` 检查发布目录；`server-build.yml` 的 release job
以 `--component server --artifacts dist --strict` 检查服务端发布目录：

- 根 `LICENSE`、`THIRD_PARTY_NOTICES.md`、各组件 LICENSE 是否存在；
- 发布工作流是否显式启用 `MINIRTC_SHARED=true`；
- 发布包是否包含 MiniRTC 动态库、LICENSE/NOTICE、源码获取说明，
  以及是否混入 `business` 产物。

发布包至少包含：

- `LICENSE`、`THIRD_PARTY_NOTICES.md`、MiniRTC 的 LICENSE 与 notices；
- `minirtc.dll` / `libminirtc.so` / `libminirtc.dylib`；
- GPL/LGPL 对应源码获取方式（tag、源码包或仓库地址）；
- 不包含未确认 EULA 的 NVIDIA SDK 示例或二进制。

### 第三方组件与未决许可

已知组件与许可证详见根 `THIRD_PARTY_NOTICES.md`，要点：

- MiniRTC：LGPL-3.0-only，修改需公开。
- NVIDIA NVENC 接口头文件：MIT 风格，可再分发。
- NVIDIA SDK 示例/二进制：受 SDK EULA 约束，**尚未确认，不得进入发布包**。
- WebRTC、inih：BSD-3-Clause。
- OpenSSL 3.x：Apache-2.0。
- xmake 锁文件中的包与 npm 依赖：发布前需逐个核对 manifest。

### 商标与品牌

GPL/LGPL 授予的是代码权利，不授予 Odesk 名称、Logo、图标或域名权利。第三方
fork 可以分发代码，但必须移除 Odesk 品牌标识；Odesk 官方发布物需保留商标声明。

### 移动端

`desktop/apps/ios`、`desktop/apps/android`、`desktop/apps/harmony` 位于 GPL 工程内。
移动端当前暂缓，但一旦对外发布安装包，同样受 GPL-3.0 约束。

### GPLv3 安装信息（User Product）

如果 Odesk 以 U 盘、硬件设备或其他 User Product 形式交付 GPL 软件，必须提供
安装信息（安装/修改所需的方法、密钥或脚本），不得通过锁定引导或签名阻止用户
替换 GPL 组件。

### 长期方案 C（本期不投入）

如需闭源客户端能力，只能新建独立闭源客户端：基于 LGPL MiniRTC 动态链接 +
自研 UI/业务，不包含 CrossDesk GPL 代码。该方案作为商用版备选，本期不做。

### 业务层数据模型

当前只实现配对/设备绑定，但数据模型按多租户设计，避免后期迁移：

- `tenant`、`user`、`membership`、`role`
- `device`、`device_ownership`、`pairing_code`
- `session`、`session_event`
- `plan`、`entitlement`、`quota`
- `subscription`、`invoice`、`payment`
- `audit_event`

所有表带 `tenant_id`，API 统一走 `/v1`；账号、组织、计费、审计表先建空壳，
暂不启用。

### 例外审批

任何突破上述边界的改动必须事先取得书面批准，并在本文件记录：申请人、原因、
影响组件、补偿措施与复审日期。未记录的例外视为违规。

### 变更审查

修改 `desktop/`、`server/`、`web/` 的构建文件、源码引用或许可证声明时，
必须同时确认：

- 未引入 `business/` 依赖（构建文件与源码 include/import 均需检查）；
- 未改变 MiniRTC 的链接方式；发布构建保持 `MINIRTC_SHARED=true`；
- 新增依赖的许可证在允许清单内；
- 发布包仍包含所需 LICENSE/NOTICE、可替换动态库与源码获取方式。
