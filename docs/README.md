# Odesk 文档

[返回项目首页](../README.md) · [下载桌面端](https://github.com/ChenZjut/Odesk/releases) · [打开 Web](https://odesk.online/) · [当前测试排期](ODESK-ISSUES.md)

## 连接与日常使用

| 我想做什么 | 从这里开始 |
| --- | --- |
| 第一次连上电脑 | [安装与权限](../desktop/docs/USER_GUIDE.md#installation) · [按 ID 连接](../desktop/docs/USER_GUIDE.md#quick-start) · [局域网 IP 连接](../desktop/docs/USER_GUIDE.md#lan-direct) |
| 管理长期在线的电脑 | [可信设备](../desktop/docs/CONNECTIONS.md#trusted-devices) · [Windows 后台服务](../desktop/docs/USER_GUIDE.md#windows-service) · [Linux 虚拟桌面](../desktop/docs/HEADLESS.md) |
| 查看多台电脑或传文件 | [桌面墙](../desktop/docs/USER_GUIDE.md#deskhub) · [会话操作](../desktop/docs/USER_GUIDE.md#session) |
| 排查黑屏、权限或更新问题 | [常见问题](../desktop/docs/FAQ.md) · [客户端更新](../desktop/docs/UPDATER.md) |

## 自托管

1. [用 Docker Compose 部署](../server/docs/DEPLOYMENT.md)，也可选择 [Linux 原生服务](../server/docs/NATIVE.md)或 [Windows 服务端](../server/docs/WINDOWS.md)。
2. [让两端连接自建服务](../desktop/docs/SELF_HOSTING.md)。需要浏览器控制时，再[部署 Web 与信令代理](../web/README.md)。
3. [查看管理后台](../server/docs/ADMIN.md) · [日常运维](../server/docs/OPERATIONS.md) · [升级与回滚](../server/docs/UPDATES.md)

## 开发与验证

| 主题 | 文档 |
| --- | --- |
| 1.0 开发排期 | [任务、依赖与验收](engineering/plan-1.0.md) · [R0 复核和 03A 交接](engineering/plan-1.0.md#r0-review) · [功能调整顺序](engineering/plan-1.0.md#changes) · [下一项工作](engineering/plan-1.0.md#next) · [集中真机清单](engineering/plan-1.0.md#field) |
| 1.0 研发 | [本地构建与回放](../next/README.md) · [12B 文件与后台流量](engineering/files-1.0.md) · [12B 结果](engineering/plan-1.0.md#12b-status) · [12A 音频与麦克风](engineering/audio-1.0.md) · [12A 结果](engineering/plan-1.0.md#12a-status) · [11B 弱网恢复](engineering/weak-1.0.md) · [11B 结果](engineering/plan-1.0.md#11b-status) · [11A 游戏高刷与输入](engineering/game-1.0.md) · [11A 结果](engineering/plan-1.0.md#11a-status) · [10C 场景回执](engineering/office-1.0.md#scene10c) · [10C 结果](engineering/plan-1.0.md#10c-status) · [10B 性能办公](engineering/office-1.0.md#performance10b) · [10B 结果](engineering/plan-1.0.md#10b-status) · [10A 普通办公](engineering/office-1.0.md) · [10A 结果](engineering/plan-1.0.md#10a-status) · [09C 接收与呈现](engineering/presentation-1.0.md) · [09C 结果](engineering/plan-1.0.md#09c-status) · [09B GPU 数据链路](engineering/gpu-1.0.md) · [09B 结果](engineering/plan-1.0.md#09b-status) · [09A 编码协商](engineering/codecs-1.0.md) · [09A 结果](engineering/plan-1.0.md#09a-status) · [08C 发送队列](engineering/resources-1.0.md#queue08c) · [08C 结果](engineering/plan-1.0.md#08c-status) · [08B 每路帧率](engineering/resources-1.0.md#cadence08b) · [08B 结果](engineering/plan-1.0.md#08b-status) · [08A 共享带宽](engineering/resources-1.0.md) · [08A 结果](engineering/plan-1.0.md#08a-status) · [07C 连接统计](engineering/metering-1.0.md) · [07C 结果](engineering/plan-1.0.md#07c-status) · [07B 恢复与撤权](engineering/recovery-1.0.md) · [07B 结果](engineering/plan-1.0.md#07b-status) · [07A 自建与选路](engineering/routing-1.0.md) · [07A 结果](engineering/plan-1.0.md#07a-status) · [06C 首连与中继](engineering/integration-1.0.md) · [06C 结果](engineering/plan-1.0.md#06c-status) · [06B 唤醒与授权](engineering/arrival-1.0.md) · [06B 结果](engineering/plan-1.0.md#06b-status) · [06A Web 首连](engineering/browser-1.0.md) · [06A 结果](engineering/plan-1.0.md#06a-status) · [05C 首帧与回收](engineering/receiver-1.0.md#close05c) · [05C 结果](engineering/plan-1.0.md#05c-status) · [05B Mac 控制 Windows](engineering/receiver-1.0.md) · [05B 结果](engineering/plan-1.0.md#05b-status) · [05A Windows 主屏共享](engineering/sender-1.0.md) · [05A 结果](engineering/plan-1.0.md#05a-status) · [04C 同网连接](engineering/path-1.0.md) · [04C 结果](engineering/plan-1.0.md#04c-status) · [04B 登录与会话](engineering/signaling-1.0.md) · [04B 结果](engineering/plan-1.0.md#04b-status) · [04A 设备与迁移](engineering/device-1.0.md) · [04A 结果](engineering/plan-1.0.md#04a-status) · [03C 回放结果](engineering/plan-1.0.md#03c-status) · [匿名日志读法](testing/acceptance-1.0.md#trace03c) · [03B 契约与兼容矩阵](engineering/protocol-1.0.md) · [03B 验证结果](engineering/plan-1.0.md#03b-status) · [03A 构建与缺口](engineering/plan-1.0.md#03a-status) · [原生 CI 指纹](testing/03a-native.json) · [非发布工作流](../.github/workflows/next-check.yml) |
| 1.0 交互原型 | [桌面与 Web 离线原型](engineering/prototype-1.0.html)（下载后用浏览器打开） · [自动调节与用户授权](engineering/web-design.md#defaults) · [入口规则](engineering/flows-1.0.md#decisions) · [四条流程](engineering/flows-1.0.md) · [局域网、设置、权限与安装](engineering/flows-1.0.md#coverage) · [走查记录](engineering/flows-1.0.md#handoff) |
| 1.0 产品设计 | [产品与单引擎设计](engineering/odesk-rtc.md) · [02A 身份、权限与故障恢复](engineering/session-1.0.md) · [02B 技术选型与取舍](engineering/selection-1.0.md) · [小服务器预算](engineering/selection-1.0.md#node) · [远程开机和便携硬件](engineering/odesk-rtc.md#hardware) |
| 1.0 验收基线 | [02C 执行方法](testing/acceptance-1.0.md) · [固定素材与异常时序](testing/fixtures-1.0.md) · [新旧配对](testing/acceptance-1.0.md#compare) · [记录模板](testing/acceptance-1.0.md#records) |
| 重构前技术评审 | [现有链路与功能依赖](engineering/baseline-review.md) · [开源项目取舍](engineering/baseline-review.md#references) · [跨模块回放](engineering/baseline-review.md#replay) |
| 构建与发布 | [桌面端](../desktop/docs/BUILD.md) · [Web](../web/README.md#本地开发) · [服务端](../server/docs/DEPLOYMENT.md#build) · [许可与发布约束](ARCHITECTURE.md) |
| 界面与交互 | [桌面与 Web 交互设计](engineering/web-design.md#ux-v1) · [桌面 GUI](../desktop/docs/gui-architecture.md) · [配图维护](../desktop/docs/images/README.md) |
| 连接与画质 | [会话流程](../desktop/docs/connection-architecture.md) · [直连计划](engineering/network.md) · [中继实测](engineering/relay-quality.md) |
| 本轮真机 | [八项回归与排期](ODESK-ISSUES.md) · [3 Mbps ECS 切换与采样](testing/ecs.md) |
| 查历史结论 | [反馈编号、T01–T36 与版本记录](testing/history.md) · [历次诊断与旧方案](archive/README.md) |

日常操作以对应组件的指南为准。1.0 任务状态统一更新在[开发排期](engineering/plan-1.0.md#next)。0.4.x 问题跟踪见[测试排期](ODESK-ISSUES.md)，验收后将版本、环境和结果记入[历史记录](testing/history.md)。
