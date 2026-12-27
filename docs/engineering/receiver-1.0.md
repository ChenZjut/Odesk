# Odesk 1.0 · 05B Mac 控制 Windows

[双机命令](../../next/README.md#screen05b) · [05A 发端](sender-1.0.md) · [排期与证据](plan-1.0.md#05b-status) · [验收口径](../testing/acceptance-1.0.md#start)

**本轮范围**　独立的 `screen` 进程，单台 Mac 控制 Windows 当前交互式控制台的主屏。现场许可只对本次连接有效。主程序、默认设置、0.4.x 数据与线上服务均未切换。手工双机走局域网 IPv4 和预置证书，ID 路径使用本地测试目录。Windows 仍可用原有只读预览。

## 用户能看到什么

| 时点 | Mac 窗口 | Windows 机主 |
| --- | --- | --- |
| 等待 | 显示等待确认，可直接关闭。操作不会排队等获准 | 核对来访设备、指纹和倒计时。仅看请求没有操作按钮。申请操作可以拒绝、降为仅看或本次允许操作 |
| 出画 | 按比例显示，四周留空区域不能点击。只读窗口不转发输入 | 置顶条显示共享范围与停止入口。拒绝、超时或无法持续提示时无法继续共享 |
| 可操作 | 标题提示「可操作 · ⌘ 作为 Ctrl」。支持左右中键、拖动、双轴滚动、常用组合键、方向键和 F1–F12。⌘W、⌘Q 关闭当前验证窗口 | 仅在当前主屏、当前会话许可下执行。停止后不自动重连 |
| 失焦与恢复 | 清空未发送事件、暂存的输入法文本与滚轮余量，发出释放请求。最小化或完全遮挡暂停视频并维持心跳，恢复后重绘。重新聚焦不重放旧操作 | 只释放该会话实际按下的键和按钮。断链、停止、撤权时独立清理，无需等待 Mac 确认 |

## 从 H.264 到显示

1. [收包与重组](../../next/apps/screen.cpp)逐片校验会话、代次、序号、时间戳和偏移。80 字节 ODV1 视频头第 6、7 字节按零起算，各记录水平和垂直补边 0 或 1 像素。原图 640 × 359 可以按 640 × 360 编码，画面与坐标始终裁回 359 行。切换尺寸或同尺寸采集重建均换代，首帧必须携带参数集和 IDR。
2. [Annex B 转换](../../next/adapters/screen/avcc.hpp)分离 SPS、PPS，将三、四字节起始码转换为四字节大端长度。单访问单元上限 4 MiB，最多 1024 个 NAL。跨代或参数集变化先结束旧解码器，校验格式和输出尺寸。缺片、缺参数、无图像或异常尺寸均结束本次会话，05C 再做请求关键帧与有限恢复。
3. [VideoToolbox](../../next/adapters/screen/apple.mm)请求实时 NV12 视频范围输出和 Metal 兼容缓冲，启用[硬件优先](https://developer.apple.com/documentation/videotoolbox/kvtvideodecoderspecification_enablehardwareacceleratedvideodecoder)，允许系统选软解。通过[实际使用属性](https://developer.apple.com/documentation/videotoolbox/kvtdecompressionpropertykey_usinghardwareacceleratedvideodecoder)输出 `VideoToolbox hardware`、`software` 或 `unknown` 及编码尺寸。后两者均不算硬解通过。单帧在途，沿用 05A 无 B 帧的 Baseline 码流。
4. [Metal 管线](../../next/adapters/screen/apple.mm)从同一像素缓冲映射 R8 和 RG8，使用与发端一致的 BT.601 有限范围转换。窗口使用 BGRA8Unorm，清空留边，裁掉右侧和底部补边。等 GPU 完成并收到 [drawable 呈现回调](https://developer.apple.com/documentation/metal/mtldrawable/addpresentedhandler%28_%3A%29)后才返回呈现确认。回调等待上限 1 秒。资源创建失败、绘制失败或没有成功回调均不能报首帧。无 Metal 设备时真实窗口无法继续。离屏测试和物理显示延迟分别记录。
5. [AppKit 窗口](../../next/adapters/screen/mac.mm)只在主线程收事件，使用翻转后的视图与 backing 像素。更换 Retina 倍率、窗口大小或恢复显示时重绘最近一帧。[坐标换算](../../next/adapters/screen/input.hpp)复用 Metal 实际视口，按两端点映射到 0–65535，再还原为 Windows 主屏像素和虚拟桌面绝对坐标。支持副屏在主屏左侧或上方的负原点。当前不允许切换被控主屏。

## 输入如何获准、去重和释放

- 发端和收端签名均绑定来访者平台及申请上限。只有 Windows 本机原始鼠标事件、真实按下与抬起同落一个按钮才可授权。申请操作时点「仅观看」会签入只读会话，无法靠后续输入消息提权。
- 控制端须同时拿到控制许可、首帧、本代呈现确认后的交互就绪和 04B 输入就绪。Windows 每次执行前检查会话、权限、置顶条、桌面与当前布局。早到的显示变化通知会立即挡住旧操作，释放键鼠。旧代操作返回过期，不在新画面补点。切屏时即使编码尺寸相同，也要重新确认新代画面。
- 流 0 里的普通移动用 03B `move`，按独立序号去旧，连续移动默认每 8 毫秒保留最新位置，后续按键或按钮可提前刷新。每轮最多处理 32 条控制消息，释放不等下次移动。按键、按钮、滚轮、已提交 Unicode 标量和释放用 03B 有序 `key` 及其回执。开发样例在这类请求前加 16 字节大端头 `ODI1`、视频代次 4 字节、点击横纵坐标各 2 字节、值 4 字节。按钮和滚轮自带位置。使用 1–255 内的虚拟键白名单，256–258 为左、右、中键，259 全释放，260 文本，261–262 双轴滚轮。未封装的键、未知值、错归属、跳号或冲突均不执行。最多暂存 128 项并限制 128 个未确认操作，溢出关闭会话并清理。该扩展只用于成对开发目标，不改变 [03B 公共契约](protocol-1.0.md)，接浏览器前需统一能力协商。
- 普通输入通过 AppKit 组词，仅将提交后的 Unicode 标量交给 Windows，不传候选文本。常用快捷键按[物理位置](../../next/adapters/screen/mac_keys.hpp)映射。⌘ 和 Control 共用 Ctrl，不会因为先放开一个就松开另一个。Option 暂作为 Alt，尚未覆盖全部死键、键盘布局、长按连发和游戏相对鼠标。窗口外不安装键盘钩子。
- [Windows 执行端](../../next/adapters/screen/windows.cpp)使用 [SendInput](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput)，不提升权限，不跨越安全桌面。发送失败时停止并尝试释放。UIPI、桌面切换、设备故障可能让系统拒绝释放，真机需检查。回执表示执行端处理结果，首次有效操作还要确认远端应用和回传画面发生预期变化。

## 验收

| 场景 | 通过条件 |
| --- | --- |
| [无 SDK 单测](../../next/tests/receiver.cpp) | 端点、负坐标、黑边、奇数宽高、按键映射、同时按下两个修饰键、非法标量、移动合并、队列满、重复与失败释放、缺参数集与损坏长度 |
| [双进程回放](../../next/tests/screen.mjs) | 真实签名、DTLS/SCTP、OpenH264 编码。18 组含 ID 与 IP 控制、降权、异常退出、重建及 [02C 的 P、T 原图](../testing/fixtures-1.0.md#screen)。[素材读取](../../next/tools/screen_fixture.py)先验 SHA-256，再逐张回放 960 × 600 原图，每帧抽查 36,000 个位置，亮度平均绝对误差上限 12。本项只验冒烟，不代替完整 60 Hz 序列。每次控制场景核对百次移动只保留最后一次、两条 Unicode、六次按下与六次释放，含失焦、过期拒绝、隐藏恢复、退出 |
| [Mac 原生 CI](../../next/tests/screen_apple.mm) | 两组 Mac 都按 13.0 检查 `screen` 和 `screen_test` 最低系统。合成样例要求 VT 输出像素正确。有 Metal 时额外核验离屏颜色与黑边，无 GPU 必须显式记录跳过。CI 不创建真实控制窗口 |
| 真机待测 | 记录 Mac 芯片、13.x 和较新系统版本、Windows 显卡与驱动。先测拒绝、只读与降权，再用空白记事本点四角、输入中英文和标点、⌘A、Shift 选择、滚动与拖出画面。按住键鼠切应用、最小化、断网或点停止，确认无粘键。1080p → 720p → 1080p、跨 Retina 屏拖动，确认无黑屏、无误点且硬解日志与实测一致 |

**当前证据**　见[排期记录](plan-1.0.md#05b-status)。本轮无云端解码或转码开销，尚未测 3 Mbps 共享中继。05C 继续验证首帧失败、重建、超时以及 20 轮资源回收。
