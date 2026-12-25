# Odesk 桌面端

[下载](https://github.com/ChenZjut/Odesk/releases) · [使用指南](docs/USER_GUIDE.md) · [English guide](docs/USER_GUIDE_EN.md) · [开发文档](docs/README.md) · [项目首页](../README.md)

同一份桌面客户端既能共享本机，也能连接其他电脑。主窗口左侧显示本机信息，右侧发起连接。局域网可用 [IP 连接](docs/USER_GUIDE.md#lan-direct)，多台设备可在[桌面墙](docs/USER_GUIDE.md#deskhub)集中查看。

## 本地构建

按[构建指南](docs/BUILD.md)准备 Xmake 3.1.1 或更新版本及对应平台的工具链。在本目录执行以下命令。

```sh
xmake f -y
xmake b -y odesk
```

[桌面构建工作流](../.github/workflows/desktop-build.yml)覆盖 Windows x64、macOS Apple Silicon 和 Linux amd64 / arm64。安装方式、系统权限与无人值守能力因平台而异，见[安装说明](docs/USER_GUIDE.md#installation)。

## 代码入口

| 目录 | 内容 |
| --- | --- |
| [apps/desktop](apps/desktop/) | Slint 界面、平台服务、采集、输入和更新 |
| [libs](libs/) | 连接控制与消息协议 |
| [deps/submodules/minirtc](deps/submodules/minirtc/) | 媒体和传输引擎，源码随仓库提供 |
| [localization](localization/) | 多语言资源 |
| [scripts](scripts/) · [应用构建配置](apps/desktop/xmake/) | 版本管理、依赖与构建目标 |

CLI 和 MCP 保留上游代码，当前桌面安装包不包含这两个组件。

## 来源与许可

桌面端基于 JUNKUN DI 的 [CrossDesk](https://github.com/kunkundi/crossdesk) v1.7.10，按 [GPL-3.0-only](LICENSE) 分发。Odesk 修改了品牌与主题、Web 互通、会话恢复、画面调度和更新流程。分发时须提供对应源码并保留版权声明，另见 [MiniRTC 与第三方组件的发布要求](../docs/ARCHITECTURE.md)。
