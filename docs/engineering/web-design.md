# Web 界面与文案

[Web 部署](../../web/README.md) · [浅色连接页](../../desktop/docs/images/web-client.png) · [深色连接页](../../desktop/docs/images/web-client-dark.png) · [早期完整设计稿](../archive/prototype/web-design-reference.md)

连接前，用户需要知道填什么、去哪里找。进入会话后，优先为远端画面留出空间。下表指向实际定义文案、布局和交互的文件，改版时同步检查对应场景。

| 场景 | 关键交互 | 源码 |
| --- | --- | --- |
| 连接 | 「设备 ID」填写 9 位数字和 6 位密码。「配对码」另走业务服务。选择近期设备时重新输入密码 | [ConnectView](../../web/src/ConnectView.tsx) |
| 主题与布局 | 连接页使用绿色强调色。分别检查亮暗主题、窄屏布局和软键盘弹出后的输入框 | [样式](../../web/src/styles.css) · [主题](../../web/tailwind.config.js) |
| 会话 | 工具栏切换显示器、输入方式及会话操作。检查退出全屏后能否继续操作 | [SessionView](../../web/src/SessionView.tsx) |
| 触屏输入 | 触摸、虚拟鼠标和键盘共用画面区域，检查横竖屏切换、按键松开与焦点恢复 | [虚拟鼠标](../../web/src/VirtualMouse.tsx) · [屏幕键盘](../../web/src/VirtualKeyboard.tsx) |
| 文件 | 同时检查本地与远端目录、长文件名、进度、取消和失败提示 | [文件面板](../../web/src/FilePanel.tsx) · [面板样式](../../web/src/fileManager.css) |
| 下载 | 下载地址先读取版本清单，再使用构建配置。两者都不可用时入口置灰 | [平台与版本选择](../../web/src/ConnectView.tsx) |

## 更新页面后

- **核对名称**。桌面端「本机 ID」对应 Web「远程设备 ID」。文案中区分连接密码、配对码与可信设备配对信息。
- **核对布局**。检查手机竖屏、760 px 断点两侧和桌面宽屏。表单报错后应能继续修改，触屏下无需依赖鼠标悬停。
- **核对展示**。按[配图说明](../../desktop/docs/images/README.md)更新首页与指南共用的素材。使用演示设备，清空真实历史、剪贴板和密码。
