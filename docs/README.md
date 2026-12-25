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
| 构建与发布 | [桌面端](../desktop/docs/BUILD.md) · [Web](../web/README.md#本地开发) · [服务端](../server/docs/DEPLOYMENT.md#build) · [许可与发布约束](ARCHITECTURE.md) |
| 界面与交互 | [桌面 GUI](../desktop/docs/gui-architecture.md) · [Web 设计](engineering/web-design.md) · [配图维护](../desktop/docs/images/README.md) |
| 连接与画质 | [会话流程](../desktop/docs/connection-architecture.md) · [直连计划](engineering/network.md) · [中继实测](engineering/relay-quality.md) |
| 本轮真机 | [八项回归与排期](ODESK-ISSUES.md) · [3 Mbps ECS 切换与采样](testing/ecs.md) |
| 查历史结论 | [反馈编号、T01–T36 与版本记录](testing/history.md) · [历次诊断与旧方案](archive/README.md) |

日常操作以对应组件的指南为准。正在处理的问题只更新[测试排期](ODESK-ISSUES.md)，验收后将版本、环境和结果记入[历史记录](testing/history.md)。
