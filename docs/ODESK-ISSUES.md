# Odesk 测试排期

[文档首页](README.md) · [问题编号与历史验收](testing/history.md) · [测试包与 ECS 切换](testing/ecs.md) · [原计划 T01–T36](testing/history.md#原计划真机测试进度)

**1.0 研发计划**　按[开发排期与验收标准](engineering/plan-1.0.md)推进[单引擎设计](engineering/odesk-rtc.md#engine)。任务进度只在[执行记录](engineering/plan-1.0.md#next)更新，按[02C 固定样本与口径](testing/acceptance-1.0.md)记录各轮结果，候选包齐备后按[设备分组](engineering/plan-1.0.md#field)集中真机验收。下方 0.4.x 记录可复用作对照，无需为启动 1.0 重跑全部旧清单。

**0.4.x · 2026-12-25 真机验证记录**　当时线上基线为 `v0.4.3-20261224`。测试分支 `ci/real-device-043` 的[桌面端 #84](https://github.com/ChenZjut/Odesk/actions/runs/51693543721)、[服务端](https://github.com/ChenZjut/Odesk/actions/runs/51688625080)和 [Web](https://github.com/ChenZjut/Odesk/actions/runs/51688625168) 已构建成功。桌面端使用 `5a9b55a`，服务端和 Web 使用 `c5b64ad`。测试时 ECS 尚未切换。

1. **沿用现有服务**。先测双向粘贴、Mac 标点与退出、Windows 双宿主和麦克风，再测 AMD 采集与回退。直连、中继分别保持 15 分钟。
2. **需要新版服务时**。先记录单路基线，再按 [ECS 操作顺序](testing/ecs.md)验证多宿主共享、Web 双向传输和下载限流。
3. **正式发布前**。使用两个递增版本和可信签名清单验证自动升级、取消与回滚。分支安装包只覆盖安装、资源和运行检查。

记录结果时写明两端版本、网络路径、设备、操作和实际现象。旧清单已基本测过，本轮只补受影响的场景。

**12 月 25 日中继反馈**　Windows 测试包 #84 被控，H.265 画质优先截图为 1080p 9 fps。13:40:52 的信令关闭由测试者切换 VPN 触发，只计换网恢复。§41 仍独立检查自然断连。T23、T32 先对照[三种编码的帧率与恢复](engineering/relay-quality.md#relay-codecs)，再决定是否调整码率表。

## 当前代码风险复核

**原复核的 8 项已在 `c5b64ad` 中做了处理。** 第 4 项的客户端已调整，站点总量控制仍需在下载站启用配置。CI 覆盖范围见[测试环境](testing/ecs.md)，尚未在 ECS 部署或完成本轮真机回归。按下表验证具体变化，保留原计划的历史进度。

| 顺序 | 原问题 | 本轮处理 | 最小回归 |
|---|---|---|---|
| 1 | Web 双向额度下界不一致 | [发送端](../desktop/deps/submodules/minirtc/src/qos/web/web_media_handler.cpp) 在 64000 bit/s 下双向各分 4000。[网页](../web/src/remoteSession.ts) 接受该值，分开更新时间戳，非法文件额度不再丢弃有效画面状态 | 64000、65536 对应 4000、4096 bit/s。另送 3999，画面统计更新，旧文件额度不续期 |
| 2 | 路径切换后沿用过期上传额度 | [Web 端](../web/src/remoteSession.ts) 在视频采样前读取 ICE 路径，切换清除额度和排队时间。[发送端](../desktop/deps/submodules/minirtc/src/transport/datachannel_transport.cpp) 明示 `relay_budget_disabled`。确认直连时恢复原窗口，中继下普通零值回退至 32768 bit/s | 直连 → 中继 → 直连，暂停状态 5 秒，包含无视频采样和显式关闭限速。检查 3 秒时效 |
| 3 | 升级器不识别服务端标签且缺少同仓库 ZIP | [工作流](../.github/workflows/server-build.yml) 保留 Linux 二进制，新增双架构 ZIP、Compose 包与升级脚本。[升级器](../server/updater/odesk-update.py) 接受在用旧版 `vX.Y.Z`，只选稳定 `server-vX.Y.Z`。原生检查平台包、大小、摘要和后台资源。Compose 沿用固定镜像仓库并校验平台摘要 | 先跑[离线用例](../server/tests/updater_release_test.py)，再用两版真实产物验证安装和失败回滚。缺包、替换摘要、桌面标签不能触发切换。详见[升级说明](../server/docs/UPDATES.md) |
| 4 | 下载站与 TURN 共用 3 Mbps 出口 | [后台下载](../desktop/apps/desktop/src/updater/download_policy.h) 在会话活跃时每客户端合计 12 KiB/s。[下载站配置](testing/ecs.md#下载站与中继共用出口) 可限制手动下载和旧客户端。未部署配置时只有客户端约束 | 单路中继叠加两笔包下载，再发第三笔检查 429。记录真实总出网、首帧、输入和丢包 |
| 5 | 同进程一个登录身份的零值撤销另一个身份的份额 | [信令](../desktop/deps/submodules/minirtc/src/signaling/signaling_client.cpp) 按连接管理[建议值](../desktop/deps/submodules/minirtc/src/common/relay_share.h)，独立到期和撤销。取所有有效建议与本地份额的最小值 | 宿主与 C- 身份交换消息顺序，覆盖撤销、关闭、15 秒到期与恢复。没有建议时只按本地分摊 |
| 6 | 不支持 Range 的慢速下载重复触发 30 分钟超时 | [下载器](../desktop/apps/desktop/src/updater/package_download.cpp) 按大小设置任务和请求时限。分片切整包后重算一次，保留取消、低速中止及整包校验 | 对照 206 和忽略 Range 的 200 响应，64 MiB 包按 12 KiB/s 下载超过 30 分钟。检查 206 断点、整包校验、取消和重试 |
| 7 | 便携版先开时漏掉后安装的宿主 | [启动决策](../desktop/apps/desktop/src/app/main.cpp) 对无服务、仅辅助服务和已停服务统一处理。未持有独占锁且未选择共存时启用[上线监测](../desktop/apps/desktop/src/platform/windows/gui/application/local_host_application.cpp) | 便携版先上线，再安装或启用独立宿主。两者在线时只告警一次，已有会话保留。显式共存不提示 |
| 8 | Mac 输入法激活后字母紧跟逗号、句点仍受远端全角影响 | [两条输入路径共用规则](../desktop/apps/desktop/src/device_controller/keyboard_layout_mode.h)。常用半角标点走文本，组词期间保留减号、等号、方括号、斜杠和单引号的物理键 | T31 对照 `abc,`、`abc.`、选词、翻页与退格。自定义逗号或句号翻页的输入法有兼容限制，见 [§20](archive/issues/13-25.md#issue-20) |

**另行留证**　ID 11 的特定 AMD 设备及安全软件现象、ID 31 的周期性断开仍缺少同版本同一时间窗的复测证据。旧日志不能直接算作本版复现。ID 15、27 的家庭与单位网络分开看，既往一次恢复不代表所有网络都能直连。

## 当前排期与验收

按[原计划真机测试进度](testing/history.md#原计划真机测试进度)合并旧用例，本表只排有改动、已有新反馈或依赖现场的部分。总览 ID 和 § 从 22 起不再一一对应。按一名开发者、单台 2 核 / 2 GB / 公网出站 3 Mbps 估算，T+ 表示测试包和对应环境就绪后的工作日。已有同版同场景记录可直接沿用。

| 优先级与窗口 | 总览 ID | 本轮结果或下一步 | 通过条件 |
|---|---|---|---|
| P0 本轮，随对应包 | 上表 1–8 | 优先执行[代码风险复核](#当前代码风险复核)的最小回归。服务端升级与桌面升级独立记录 | 与下列相同测试共用结果。配置未启用和测试未执行分开登记 |
| P0 本轮，T+1 天复核 | 32、30、31 | 先测 [§42](archive/issues/36-44.md#issue-42) 双向复制及失败保护，再按 [§36](archive/issues/36-44.md#issue-36) 排除双宿主，最后按 [§41](archive/issues/36-44.md#issue-41) 分辨信令、ICE 和降码率 | 每个方向复制 20 次，旧文本不得误粘贴。正常启动仅一个宿主。单宿主直连和中继各连续 15 分钟，无非预期断开或 ICE 重建 |
| P0 本轮，T+1～2 天 | 17、24 | T09、T15、T36 合并看 [§17](archive/issues/13-25.md#issue-17)、28 的续传、退出协调、安装回滚和服务恢复 | 正常升级后版本一致。短暂占用解除后能完成。超时或取消不换文件。43 可恢复，44 留存备份且不自动拉起 |
| P0 本轮，T+2～3 天 | 8、14、19、21、25、26、28、29 | [§29](archive/issues/26-35.md#issue-29)、33、34、37、40 依次测中继预算、弱网和并发文件。WGC 回退数据与 [§31](archive/issues/26-35.md#issue-31) 共用 | 同路径对照首帧、清晰度、队列、文件校验和重连。每组观察 10 分钟，检查是否周期性降档、采集切换或断开 |
| P0 发版前，环境就绪后 1～2 天 | 4、11、14、25、26 | [§31](archive/issues/26-35.md#issue-31) 核对 R5 430 硬编、采集、输入及安全软件事件。正式签名和厂商复核另需证书与授权 | 保持防护开启。失败时软编继续出帧，不能反复黑屏或出现双光标。存档签名、编码器、采集和输入日志 |
| P1 原网络可用时 | 15、27 | T07 随 [§32](archive/issues/26-35.md#issue-32)、35、38 分同网、跨网、IPv6 记录首选路径及中继转直连。先单 STUN，再按条件测第二视点 | 分开统计首次直连、后续升级、首帧耗时和中继回退。无第二公网视点时记录缺项 |
| P1 随对应测试包 | 3、5、20 | [§3](archive/issues/01-12.md#issue-3) Mac 退出，[§5](archive/issues/01-12.md#issue-5) Windows 麦克风打包，[§20](archive/issues/13-25.md#issue-20) 与 [§42](archive/issues/36-44.md#issue-42) 共测 Mac 输入。T17、T31、T34 只看变更部分 | Mac 退出无异常、无残留按键，输入法组词和半角标点互不干扰。Windows 安装包和便携包分别核对驱动 |
| 新复现或相关行为变化时 | 1、2、6、7、9、10、13、16、18、22、23、33、34 | 沿用历史处理记录和版本信息。ID 13 的公告随 T01 归档 | 按具体场景重开。ID 16 是当次恢复，不能据此关闭 ID 32 |
| P2 需求确认后 | 12 | 多主控独占模式、驱动拆包、硬编能力提示及预检。单机阶段暂缓第二节点和 443 兜底 | 先提供并发带宽、用户需求和兼容性数据 |

## 自动化检查

Web 测试、服务端升级器离线检查和中继采样自检已通过。桌面打包流程未运行下列非默认 C++ 测试目标。以下步骤供相应变更验证时选用，原第 1.3 节的历史真机进度见[历史记录](testing/history.md#原计划真机测试进度)。

优先检查[本轮 8 项](#当前代码风险复核)。离线升级检查用 `python3 server/tests/updater_release_test.py`。下列 Web、`relay_budget_test`、`update_exit_timeout_test`、`portable_host_policy_test`、`mac_windows_input_test` 均已补充用例。

1. 桌面工程新增 [clipboard_session_test](../desktop/apps/desktop/tests/clipboard_session_test.cpp) 和 [portable_host_policy_test](../desktop/apps/desktop/tests/portable_host_policy_test.cpp)，MiniRTC 新增 [heartbeat_policy_test](../desktop/deps/submodules/minirtc/tests/heartbeat_policy_test.cpp)。在各自工程构建并运行同名非默认 xmake 目标。它们验证协议和策略，Windows 进程与命名管道需另测。
2. Web 在仓库根目录执行 `npm --prefix web test`、`npm --prefix web run build`。[remote-session.test.mjs](../web/scripts/remote-session.test.mjs) 增加迟到回执、丢焦点、同通道新复制和旧请求退避等用例。
3. 桌面工程运行 [update_exit_timeout_test](../desktop/apps/desktop/tests/update_exit_timeout_test.cpp) 和 [file_transfer_pacing_test](../desktop/apps/desktop/tests/file_transfer_pacing_test.cpp)，MiniRTC 运行 [relay_budget_test](../desktop/deps/submodules/minirtc/tests/relay_budget_test.cpp)，服务端运行 [signal_negotiation_test](../server/tests/signal_negotiation_test.cpp)。Web 新增额度过期、直连恢复和取消排队上传用例。
4. 桌面工程运行 [capture_backend_policy_test](../desktop/apps/desktop/tests/capture_backend_policy_test.cpp)，MiniRTC 运行 [capture_retry_policy_test](../desktop/deps/submodules/minirtc/tests/capture_retry_policy_test.cpp) 和 [direct_recheck_test](../desktop/deps/submodules/minirtc/tests/direct_recheck_test.cpp)，服务端运行 [turn_credentials_test](../server/tests/turn_credentials_test.cpp)。它们覆盖策略、协商及下发，驱动和网络需另测。
5. 在有本地操作途径且可回退的测试机上按 [§42](archive/issues/36-44.md#issue-42) → [§36](archive/issues/36-44.md#issue-36) → [§41](archive/issues/36-44.md#issue-41) → [§17](archive/issues/13-25.md#issue-17)、28 → [出网分组 A～E](testing/ecs.md#单台-3-mbps-服务器的验证顺序) → [§31](archive/issues/26-35.md#issue-31) → [§38](archive/issues/36-44.md#issue-38) 验收。Windows 需要两份版本递增的签名安装包，起始版本应含新版升级器，目标版本应含新版安装器。另测旧版升级到新版，记录两端和服务端版本、路径与时间差。
6. 桌面工程运行 [mac_windows_input_test](../desktop/apps/desktop/tests/mac_windows_input_test.cpp)，覆盖左右 Ctrl、心跳、取消、连续组合键、Command、Option 和半角标点。Web 用第 2 项命令检查组合键共用 Ctrl、等待期间按 Win 及发送失败。再做 [§3](archive/issues/01-12.md#issue-3)、5、20、42 的真机回归，同步登记本机键位、互换开关、双方输入法、连接路径和版本。
7. Mac 上运行 [macos_video_shutdown_test](../desktop/apps/desktop/tests/macos_video_shutdown_test.mm)，检查旧通知在停止、重启和析构后均无效，新调度器仍能正常合并画面请求。此用例不覆盖完整的 AppKit 和 Slint 退出链路。

## 诊断原文

[§01-12 初期使用与兼容](archive/issues/01-12.md) · [§13-25 公告、输入与会话](archive/issues/13-25.md) · [§26-35 更新、采集与网络](archive/issues/26-35.md) · [§36-44 多实例、断连与发布](archive/issues/36-44.md)
