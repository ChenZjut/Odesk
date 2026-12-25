<div align="center">
  <img src="desktop/docs/images/odesk-banner.svg" width="312" alt="Odesk" />
  <p><strong>电脑留在原地，换台设备接着用。</strong></p>
  <p>用电脑、手机或平板访问远程桌面，支持局域网直连与自托管。</p>
  <p>
    <a href="https://github.com/ChenZjut/Odesk/releases"><strong>下载桌面端</strong></a> ·
    <a href="https://odesk.online/"><strong>Web 控制端</strong></a> ·
    <a href="server/docs/DEPLOYMENT.md">自托管</a> ·
    <a href="docs/README.md">文档</a>
  </p>
</div>

<a id="preview"></a>
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="desktop/docs/images/desktop-main-dark-zh.png">
    <img src="desktop/docs/images/desktop-main-zh.png" width="680" alt="Odesk 桌面端。左侧查看本机 ID，右侧连接远程桌面，下方按分组查看近期设备。图中为演示数据。" />
  </picture>
</p>

<a id="quick-start"></a>

## 第一次连接

1. **在要连接的电脑上**打开 Odesk，选择「ID 连接」。等底部显示「已连接服务器」，在左侧「本桌面」查看 **9 位本机 ID** 和 **6 位密码**。
2. **在手边的设备上**打开 [Web 控制端](https://odesk.online/)，选择「设备 ID」，填写 ID 和密码。用桌面端时，在右侧「远程桌面」填写对端 ID，点击「连接」后再输入密码。
3. **下次再连**，从桌面端「近期连接」选择设备即可。只想看屏幕时，连接前打开「仅观看」。

两端需使用同一套服务。请只向信任的人提供连接信息。图中的设备和编号均为演示数据。

<a id="platforms"></a>

### 选哪个版本？

| 设备 | 推荐选择 |
| --- | --- |
| Windows x64 | 长期使用选安装版，支持[开机与登录前连接](desktop/docs/USER_GUIDE.md#windows-service)。临时使用可选便携版 |
| Mac · Apple Silicon | 安装包或便携版。作为被控端时，请按提示授予[屏幕录制和辅助功能权限](desktop/docs/USER_GUIDE.md#installation) |
| Linux · amd64 / arm64 | 已有图形桌面选普通 DEB。服务器需要独立虚拟桌面时选 [Xfce 版](desktop/docs/HEADLESS.md) |
| 浏览器 · 手机 / 平板 / 电脑 | 只用来控制其他电脑，无需安装插件。被控电脑仍需运行桌面端 |

<a id="features"></a>

## 连接之后

- **在多块屏幕间切换**　通过会话标签选择远端显示器，在视频设置中调整分辨率、画质与帧率。
- **把文件带到手边**　从文件面板浏览远端目录、上传或下载文件。复制一段文字时，可以直接用剪贴板。
- **用手机操作电脑**　需要精确点击时切换到虚拟鼠标，输入文字时调出屏幕键盘。
- **同时照看几台电脑**　从近期连接添加设备到[桌面墙](desktop/docs/USER_GUIDE.md#deskhub)，按分组看预览，选中一台进入操作。

<details>
<summary><strong>查看 Web 控制端与桌面墙</strong></summary>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="desktop/docs/images/web-client-dark.png">
    <img src="desktop/docs/images/web-client.png" width="760" alt="Web 控制端的设备 ID 和密码输入页" />
  </picture>
</p>
<p align="center"><img src="desktop/docs/images/desktop-deskhub-zh.png" width="760" alt="桌面墙使用四台演示设备展示浏览器、代码、终端和 CPU 监控预览" /></p>

</details>

<a id="lan-direct"></a>
<a id="self-hosting"></a>

## 在自己的网络里使用

**同一局域网或 VPN**　两台电脑都切换到「IP 连接」，输入对方显示的地址和该模式下的密码。默认端口为 `52888`，无需搭建信令服务。[查看 IP 连接步骤](desktop/docs/USER_GUIDE.md#lan-direct)

**跨网络访问**　按设备 ID 连接时，Odesk 优先尝试直连，无法直连时通过 TURN 中继。自托管可使用仓库内的[信令服务与 Coturn](server/docs/DEPLOYMENT.md)，再让[两端指向同一服务](desktop/docs/SELF_HOSTING.md)。需要浏览器接入时另行[部署 Web](web/README.md)。

<a id="docs"></a>
<a id="build"></a>

## 文档与反馈

[使用指南](desktop/docs/USER_GUIDE.md) · [可信设备](desktop/docs/USER_GUIDE.md#trusted-devices) · [常见问题](desktop/docs/FAQ.md) · [构建客户端](desktop/docs/BUILD.md) · [管理后台](server/docs/ADMIN.md) · [全部文档](docs/README.md)

遇到问题时，请在 [Issues](https://github.com/ChenZjut/Odesk/issues) 提供两端系统、版本、连接方式和复现步骤。可从「主菜单 → 反馈与建议」导出诊断日志，提交前请移除设备编号、密码和其他隐私信息。

<a id="license"></a>

## 开源与致谢

Odesk 桌面端基于 JUNKUN DI 的 [CrossDesk](https://github.com/kunkundi/crossdesk)，媒体引擎使用 [MiniRTC](https://github.com/kunkundi/minirtc)。桌面端采用 GPL-3.0-only，服务端与 Web 采用 LGPL-3.0。配对路由与设备绑定服务不在本仓库中。

分发前请阅读[组件许可](LICENSE)、[第三方声明](THIRD_PARTY_NOTICES.md)和[源码、链接与发布要求](docs/ARCHITECTURE.md)。代码许可不授予 Odesk 名称、Logo、图标或域名的使用权，二次分发须移除品牌标识。
