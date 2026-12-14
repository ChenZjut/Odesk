# Odesk 桌面客户端

本目录是 Odesk 的桌面端，控制端与被控端同体：同一份程序既可以把本机桌面共享出去，也可以连接别的机器。

## 上游与改动

- 基座为 [CrossDesk](https://github.com/kunkundi/crossdesk) v1.7.10，按 **GPL-3.0-only** 分发；上游版权与衍生说明见 [LICENSE](LICENSE)（含 GPLv3 全文）。
- Odesk 自有改动集中在：品牌与文案、主题令牌（[brand_style.slint](apps/desktop/src/gui/ui/brand_style.slint)）、默认编码档保持 H.264、为 Web 控制流放行 `text_input` 通道、关闭主机端帧内光标合成（光标统一走独立 `cursor_state` 通道由控制端自绘）。

## 目录

| 路径 | 内容 |
| --- | --- |
| `apps/desktop/` | 主程序：GUI（Slint）、会话、采集、编码、输入注入、配置中心 |
| `libs/` | 公共库，含 `wire` 协议层与 `controller` 控制会话 |
| `deps/submodules/minirtc/` | 媒体引擎，已随仓库提供，无需初始化子模块 |
| `localization/` | 多语言文案 |
| `scripts/`、`xmake/` | 构建与打包脚本 |
| `apps/ios`、`apps/android`、`apps/harmony`、`apps/cli`、`apps/mcp` | 上游继承的移动端、终端与 MCP 代码，当前不维护 |

## 构建

需要 Xmake 3.1.1 或更新版本与对应平台工具链；Windows 另需 Visual Studio 2022 桌面 C++ 工作负载。

```sh
cd desktop
xmake f -y
xmake -y
```

Linux / macOS 的源码随上游保留，本仓库未做编译验证。

## 许可

GPL-3.0-only。分发二进制时必须同时提供对应源码并保留版权声明；发布构建还需遵守 MiniRTC 的 LGPL-3.0-only 义务（动态链接并随包提供可替换的动态库）。
