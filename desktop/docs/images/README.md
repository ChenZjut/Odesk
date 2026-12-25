# 界面配图

[项目首页](../../../README.md) · [使用指南](../USER_GUIDE.md) · [桌面构建](../BUILD.md)

| 场景 | 当前素材 | 来源 |
| --- | --- | --- |
| ID 连接 | [浅色](desktop-main-zh.png) · [深色](desktop-main-dark-zh.png) | 桌面端 `5a9b55a` 的 MainWindow |
| IP 连接 | [局域网示例](desktop-lan-zh.png) | 同一组件切换至 IP 模式 |
| 桌面墙 | [四设备预览](desktop-deskhub-zh.png) | 同一组件的桌面墙模式，设备画面使用本地演示素材 |
| Web 控制端 | [浅色](web-client.png) · [深色](web-client-dark.png) | Web `c5b64ad` 的 CI 产物，浏览器离线加载，未获取线上下载清单 |

桌面截图由 Slint 1.19.1 直接加载[当前界面](../../apps/desktop/src/gui/ui/odesk_ui.slint)，使用仓库的中文文案、图标字体及虚构的设备信息。截图展示控件布局，不代表连接、驱动或多会话性能测试结果。

## 更新方法

1. 先更新 Web。在空白浏览器配置中打开构建产物，选择「设备 ID」。清空表单和历史记录，分别截取浅色与深色的页面内容。当前视口为 1120 × 614，像素比为 1.5。
2. 再更新桌面端。按[捕获测试](../../apps/desktop/tests/slint_ui_smoke_test.cpp)准备演示数据，或在 Slint 预览器加载同一组件。窗口缩放为 2 倍，不含系统边框。主窗口以 640 × 472 为基准，桌面墙为 740 × 580。切换主题时保持设备列表和窗口尺寸一致。
3. 使用已有桌面构建环境时，可以在 `desktop/` 下执行以下命令获取主窗口参考帧。切换 `ODESK_UI_CAPTURE_PAGE` 为 `lan` 或 `gallery` 可检查其他页面。导出的是 PPM，需检查字体、设备数量、遮罩和个人信息，再按上表文件名保存 PNG。

```powershell
$env:ODESK_UI_CAPTURE = "1"
$env:ODESK_UI_CAPTURE_PAGE = "main"
$env:ODESK_UI_CAPTURE_LANGUAGE = "0"
$env:ODESK_UI_CAPTURE_DEMO_ASSETS = (Resolve-Path docs/images).Path
$env:ODESK_UI_CAPTURE_SNAPSHOT = Join-Path $env:TEMP "odesk-main.ppm"
xmake run slint_ui_smoke_test
```

[演示素材](fixtures/) 由捕获测试读取。`web-client.png` 也用作桌面缩略图，请保留该路径。[旧版截图及历史脚本](legacy/) 仅供对照。
