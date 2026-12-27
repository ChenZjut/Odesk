# Odesk 1.0 重构前技术评审

[产品决策](odesk-rtc.md) · [交互与状态](web-design.md#ux-contracts) · [带宽与队列](relay-quality.md#relay-model) · [0.4.x 验收记录](../testing/history.md)

**决策摘要**　1.0 可以直接采用新的内部接口。先固定从点击连接到能操作的状态变化、跨通道消息的顺序与回执，以及最后一个使用者离开后由谁恢复系统。设备 ID、旧协议样本和实测数据用于检验结果。开发时分模块验证，新旧安装包分开运行，最终交付单引擎。

**阅读顺序**　先看[会话主线](#flow)，再按变更查[功能依赖](#dependencies)、[开源取舍](#references)和[回放用例](#replay)。文中「现状」指源码能确认的分支，「风险」指存在条件的静态推断，「建议」和「验收」均待实现或执行。没有用一个 Windows H.265 样本替其他平台签收。

<a id="scope"></a>

## 1. 样本和差异

工作树基于 `ca62eed`，桌面候选代码到 `5a9b55a`，线上对照取 `f03f0b8`。按路径扫描下表 1,273 个源码与脚本文件，再沿关键路径定点阅读实现和测试。范围不含仓库外的配对业务服务、线上部署状态、未列出的目录和无扩展名启动脚本。文件统计只衡量变更范围。

| Git 路径 | 当前文件数 | 两个代码版本间有改动的路径数 | 首要检查点 |
| --- | ---: | ---: | --- |
| `desktop/apps/desktop/src` | 606 | 44 | GUI、权限、IPC、采集、服务与升级 |
| `desktop/deps/submodules/minirtc/src` | 491 | 27 | 原生与 Web 分流、编码、带宽、网络恢复 |
| `desktop/libs` | 43 | 4 | 控制器、消息格式、显示器与剪贴板 |
| `desktop/apps/cli`、`desktop/apps/mcp` | 13 + 33 | 0 | 共享控制器的间接影响，预览和断开 |
| `web/src` | 18 | 5 | 操作状态、WebRTC、文件写入 |
| `server/src` | 57 | 7 | 加入、恢复、路径、管理与资源分配 |
| `wol-center`、`firmware` | 8 + 4 | 0 | 唤醒意图与临时授权的生命周期 |

### 上游文本对照

按 Git 跟踪文件的相对路径配对，统一换行后比较。将 `CrossDesk` 和 `Odesk` 忽略大小写替换为同一占位符再比较一次。品牌归一化仅帮助筛选，协议名、存储位置和配置键即使只差品牌字符也可能影响互通。

| 本地与参考快照 | 内容相同 | 仅品牌归一后相同 | 同路径仍不同 | 仅本地 / 仅参考 |
| --- | ---: | ---: | ---: | ---: |
| 桌面 src ↔ [CrossDesk 9146728](https://github.com/kunkundi/crossdesk/tree/914672819053e10e35967f89292ab66713eff50b/apps/desktop/src) | 9 | 338 | 248 | 11 / 67 |
| MiniRTC src ↔ [上游 8f9e965](https://github.com/kunkundi/minirtc/tree/8f9e9651f634db18090217db4cd6aa0cd88ff17d/src) | 442 | 0 | 45 | 4 / 11 |
| 服务端 src ↔ [CrossDesk Server eb23af9](https://github.com/kunkundi/crossdesk-server/tree/eb23af9d8d4a358a4befd5005108dc42de3e18a6/src) | 35 | 5 | 17 | 0 / 5 |

### MiniRTC 三方比较

本地基点归档的 ZIP 注释与[实际引入基点 c211982](../../desktop/deps/submodules/minirtc/UPSTREAM.md#2-当前上游基线)一致。按相同后缀比较基点 487 个、Odesk 491 个和参考上游 498 个文件，缺失路径也视为差异。三方并集 502 个路径中，**442 个完全相同，24 个仅 Odesk 变化，31 个仅上游变化，5 个双方都改且结果不同**。两方表中 45 个同路径差异等于本地修改 20 个、上游修改 20 个、双方修改 5 个。新增的 4 个本地文件和 11 个上游文件另计。

| 双方都改的文件 | Odesk 关注点 | 上游关注点 | 组合验收 |
| --- | --- | --- | --- |
| [ice_agent.cpp](../../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp#L948) | 候选采样和独立直连重查 | [线程调度观测](https://github.com/kunkundi/minirtc/blob/8f9e9651f634db18090217db4cd6aa0cd88ff17d/src/ice/ice_agent.cpp#L554) | 直连、中继升级、CPU 忙时的唤醒延迟 |
| [datachannel_transport.cpp](../../desktop/deps/submodules/minirtc/src/transport/datachannel_transport.cpp#L326) | Web 低带宽像素限制、文件准入 | [按内容创建音频编码器、Linux VA-API](https://github.com/kunkundi/minirtc/blob/8f9e9651f634db18090217db4cd6aa0cd88ff17d/src/transport/datachannel_transport.cpp#L737-L763) | 浏览器音画、双向文件与硬编失败回退 |
| [ice_transport.cpp](../../desktop/deps/submodules/minirtc/src/transport/ice_transport.cpp#L595) | ICE 候选诊断 | [逐音轨接收声道](https://github.com/kunkundi/minirtc/blob/8f9e9651f634db18090217db4cd6aa0cd88ff17d/src/transport/ice_transport.cpp#L1755-L1759) | 新旧端协商、重连后声道配置 |
| [ice_transport_controller.cpp](../../desktop/deps/submodules/minirtc/src/transport/ice_transport_controller.cpp#L4843) | 总预算、音频预留和视频限速 | [按音轨类型预留](https://github.com/kunkundi/minirtc/blob/8f9e9651f634db18090217db4cd6aa0cd88ff17d/src/transport/ice_transport_controller.cpp#L4727-L4732) | 加入或移除系统声音和麦克风，检查视频预算及总发送量 |
| [ice_transport_controller.h](../../desktop/deps/submodules/minirtc/src/transport/ice_transport_controller.h#L814) | 共享额度、低带宽状态、最近收屏时间 | [接收声道字段](https://github.com/kunkundi/minirtc/blob/8f9e9651f634db18090217db4cd6aa0cd88ff17d/src/transport/ice_transport_controller.h#L312) | 按流创建、替换和销毁时重置，不把上次连接状态带进新流 |

**一个会跨文件改变结果的例子。** 本地按每路音频 64,000 bit/s 预留。上游[每声道 32,000 bit/s](https://github.com/kunkundi/minirtc/blob/8f9e9651f634db18090217db4cd6aa0cd88ff17d/src/media/audio/encode/audio_encoder.h#L20-L25)，另计每路 32,000 bit/s 报头。若协商成立体声系统音频，基础预留升为 96,000 bit/s，另有冗余与实测流量修正。若按旧预留值移植新编码器，音频理论份额会少计 32,000 bit/s。需将能力声明、编码参数、接收布局、缓冲区大小和预算一起验证。这是移植风险，未认定当前版本发生立体声故障。

优先评估可独立观测的线程延迟。立体声与 [Linux VA-API 构建开关](https://github.com/kunkundi/minirtc/blob/8f9e9651f634db18090217db4cd6aa0cd88ff17d/xmake.lua#L11-L18)分开试验。保留对本地 `relay_share.h`、`low_bandwidth_limit.h`、`heartbeat_policy.h`、`capture_retry_policy.h` 所覆盖行为的回归。五个交叉路径需要语义审查，不代表一定发生五次文本冲突。

<details>
<summary>统计复核口径</summary>

文件清单取 `git ls-files -z`，变更取 `git diff --name-only f03f0b8 5a9b55a`。后缀集合为 `.cpp .cc .h .hpp .m .mm .c .rs .slint .py .ts .tsx .js .vue .go .sh .swift .cs .kt .java .css .html .lua .mjs .cu .inl`。文本用 UTF-8 解码，非法字符替换，归一换行。共同文件、品牌差异、实质待审、仅本地四列相加应等于本地清单数量。移动文件会记为两侧各一份。

桌面原生文件另取 `.cpp .h .hpp .mm .m .cc .c`，共 574 份。区分大小写找 `MiniRtc` 命中 68 份。用 `\b(MiniRtc\w+)\s*\(` 提取名称，再与 [API 三个头文件](../../desktop/deps/submodules/minirtc/src/api)按同规则提取的名称求交，得到 26 个文件、51 个不同名字。公共库另有 3 个文件、14 个名字。包含内联函数，可能匹配注释，无法覆盖函数指针间接调用。不要把该数值当成导出符号数。
</details>

<a id="flow"></a>

## 2. 一次连接的主线

| 节点 | 0.4.x 的代码证据 | 1.0 要求 |
| --- | --- | --- |
| 选择目标 | [全局配置](../../desktop/apps/desktop/src/config_center/config_center.cpp#L1283)、[会话偏好](../../desktop/apps/desktop/src/gui/runtime/connection_runtime.cpp#L112)、[Web 入口](../../web/src/App.tsx#L190)分开管理 | 记录服务、目标、连接方式、请求权限和本次尝试号。设备名、IP 和显示器索引都可能改变，不作长期身份 |
| ID 登录与加入 | [Join 与回执](../../server/src/signal_negotiation.cpp#L723)、[客户端轮询](../../desktop/apps/desktop/src/gui/runtime/connection_runtime.cpp#L179)、[凭据拒绝后更新](../../desktop/apps/desktop/src/gui/runtime/peer_event_handler.cpp#L243) | 分清已提交、远端收到、已授权。密码被拒停止重试，旧请求的失败不能覆盖新凭据 |
| 局域网入口 | [监听和保留已认证连接](../../desktop/apps/desktop/src/network/lan/lan_session_manager.cpp#L157)、[启动直接会话](../../desktop/apps/desktop/src/network/lan/lan_session_manager.cpp#L511) | IP 直连与通过 ID 加入后选中 P2P 分开统计。验证无云服务的局域网连接和换网卡，不能因切换 ID 服务误断 IP 会话 |
| 选择传输 | [现有工厂](../../desktop/deps/submodules/minirtc/src/pc/peer_connection.cpp#L505)按直接会话标记、远端 ID 中的 web 字样分流。[浏览器路径](../../desktop/deps/submodules/minirtc/src/pc/datachannel_connection.cpp#L418)已用 libdatachannel | 改为显式协商端类型、传输版本和功能集。旧端识别仅留在兼容边界。浏览器同样可能走中继 |
| 选路与预算 | [ICE](../../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp)、[设置中继路径](../../desktop/deps/submodules/minirtc/src/transport/ice_transport_controller.cpp#L2929)、[服务端观测](../../server/src/signal_negotiation.cpp#L1033) | 区分路由未知、直连、中继。保留首选和后续路径。换路刷新每路预算和排队历史，不重复创建授权会话 |
| 能力与首帧 | [宿主能力发布](../../desktop/apps/desktop/src/gui/runtime/peer_event_handler.cpp#L878)、[Web 能力解析](../../web/src/remoteSession.ts#L1996)、[首帧重试](../../desktop/libs/wire/include/first_frame_retry.h#L15) | 控制通道、媒体、授权并行就绪。区分首包、首个可解码帧、实际呈现、可交互。先请求画面恢复，再按凭据类型提供恢复操作 |
| 断线恢复 | [恢复记录](../../server/src/session_recovery.cpp#L144)、[Web 登录后重入](../../web/src/remoteSession.ts#L408)、[替换同一远端连接](../../desktop/deps/submodules/minirtc/src/pc/peer_connection.cpp#L579) | 分开记录信令恢复、媒体恢复和新 Join。恢复同一会话不得重复报首次成功。主动换 VPN 单独计时 |
| 终止 | [禁止新回调并等待已有回调](../../desktop/apps/desktop/src/gui/runtime/session_lifecycle.cpp#L40)、[异步销毁](../../desktop/apps/desktop/src/gui/runtime/connection_runtime.cpp#L42)、[服务端清理](../../desktop/apps/desktop/src/gui/runtime/connection_runtime.cpp#L333) | 先禁止新操作，释放键鼠与共享资源，停止生产和排队，等待在途回调完成再释放对象。旧回调不得更新已重连窗口。单路退出不能关闭其他控制端 |

### 三类状态需要独立保存

- **用户意图**按服务、设备和本机平台保存。记录希望的场景、显示器、快捷键习惯和明确的关闭选择。一次降级、临时授权和失败不能写成长期偏好。
- **本次会话**拥有尝试号、授权范围、传输代次和在途请求。更换连接作废旧回执。显示器变更还要校验显示器标识；按键、鼠标和剪贴板在退出时各有收尾动作。
- **实际结果**由宿主回读和接收端观测给出。依次显示待确认、已接受或已拒绝、当前效果。已接受 60 fps 请求不能表示控制端已经呈现 60 fps。

<a id="dependencies"></a>

## 3. 功能拆分时容易遗漏的依赖

| 功能链 | 当前实现和保留价值 | 失败场景与边界 |
| --- | --- | --- |
| Windows 后台宿主、GUI、便携版 | [本地 IPC 分派](../../desktop/apps/desktop/src/gui/runtime/peer_transport.h#L16)、[宿主策略](../../desktop/apps/desktop/src/platform/windows/service/portable_host_policy.h#L14)、[服务切换](../../desktop/apps/desktop/src/platform/windows/service/service_host.cpp#L1549) | 窗口关闭、退出应用、停用无人值守是三个动作。安装版和便携版先后启动，切换用户、锁屏时核对身份与服务所有者 |
| 三端采集 | [Windows 后端切换](../../desktop/apps/desktop/src/platform/windows/screen_capturer/screen_capturer_win.cpp#L858)、[macOS 版本差异](../../desktop/apps/desktop/src/platform/macos/screen_capturer/screen_capturer_sck_impl.mm#L136)、[Linux 路径](../../desktop/apps/desktop/src/platform/linux/screen_capturer/screen_capturer_linux.cpp#L17) | 统一上报权限、静态、设备丢失和采集阻塞，平台恢复动作独立。核对 GPU 重置、Mac 退出、Wayland 共享结束，避免反复授权或无限重启 |
| 多屏、隐私屏、桌面墙 | [分辨率恢复记录](../../desktop/apps/desktop/src/gui/runtime/display_resolution_restoration.cpp#L78)、[隔离就绪前延迟发布](../../desktop/apps/desktop/src/gui/runtime/privacy_runtime.cpp#L62)、[预览采集率](../../desktop/apps/desktop/src/gui/runtime/preview_subscriptions.h#L48) | 设备布局、活动显示器、每路编码尺寸分开。显示器拔插或隐私过渡时暂停旧坐标输入。预览转控制需重新核对授权。最后一路退出再恢复仍属于本次操作的系统状态 |
| 光标与键鼠 | [绝对坐标](../../desktop/apps/desktop/src/gui/runtime/peer_data_callbacks.cpp#L53)、[修饰键](../../desktop/apps/desktop/src/gui/features/input/macos_modifier_swap.h#L40)、[Web 输入排序](../../desktop/deps/submodules/minirtc/src/transport/web_input_router.h#L36) | 可合并过期移动，按下与松开必须成对。保留控制事件与移动的顺序约束。单独验证非主屏缩放、失焦、IME、死键和切换只读 |
| 剪贴板与文件 | [待写入状态](../../desktop/apps/desktop/src/gui/features/clipboard/clipboard_controller.cpp#L472)、[Web 写入确认](../../web/src/remoteSession.ts#L661)、[文件队列](../../desktop/apps/desktop/src/gui/features/file_transfer/file_transfer_manager.cpp#L142) | 区分收到内容、系统写入成功、可执行粘贴。新复制覆盖旧请求，超时不粘贴旧内容。文件有独立取消、进度与完成回执，切换通道后不续发上一会话的内容 |
| 声音与麦克风 | [播放静音](../../desktop/apps/desktop/src/gui/runtime/connection_runtime.cpp#L130)、[麦克风启停与虚拟设备](../../desktop/apps/desktop/src/gui/runtime/microphone_runtime.cpp#L117) | 本地播放、被控端静音、麦克风共享分列。恢复先核对设备、窗口和权限。预览和仅观看不自动开麦，最后持有者退出释放设备 |
| 非 GUI 调用 | [控制器事件队列](../../desktop/libs/controller/src/controller_session.cpp#L14)、[CLI 生命周期](../../desktop/apps/cli/agent.cpp#L140)、[MCP 会话状态](../../desktop/apps/mcp/src/sessions.ts#L171) | 无窗口也能完成授权、取帧和销毁。新接口需要可判定的失败码和完成事件，不能依赖弹窗驱动重试 |
| 运维与更新 | [桌面下载策略](../../desktop/apps/desktop/src/updater/download_policy.h)、[后台更新请求](../../server/src/admin/admin_update.cpp#L11)、[服务端版本检查](../../server/updater/odesk-update.py) | 视频活跃时更新让出带宽。分别验证取消、续传、升级失败与恢复，避免诊断导出和升级阻塞会话线程 |

### 协议验证缺口

当前 [C++ 消息号](../../desktop/libs/wire/include/remote_action.h#L25)有一份 [TS 镜像](../../web/src/wire/odeskWire.ts#L6)，[检查脚本](../../web/scripts/check-wire-contract.mjs#L7)读取镜像。实际 [RemoteSession](../../web/src/remoteSession.ts#L14)又声明一份子集。镜像比对通过仍无法证明实际收发路径一致。当前静态核对未据此判定已发生错号。

1.0 保留一份可生成或直接引用的定义。把实际发送后的示例帧交给另一端解析，再把响应送回发起端。至少覆盖视频设置、显示器、剪贴板、文件、鼠标和未知字段。区分 [DataChannel 标签和 protocol](../../desktop/deps/submodules/minirtc/src/pc/datachannel_connection.cpp#L731)。文件目录请求虽然和输入共用可靠通道，也不应被输入序号逻辑吞掉。

## 4. 开机、便携与远控的交界

**实际缺口。** [中心创建唤醒任务](../../wol-center/server.py#L171)时会合并同目标的等待和已派发任务。[派发逻辑](../../wol-center/server.py#L267)的 45 秒从派发时起计，超过间隔后在后续拉取时重试，最多 5 次。尚未派发的任务没有在这段逻辑中按创建时间过期。[节点本地队列](../../wol-center/relay/wol_relay.py#L344)还会落盘保存待执行任务。[发送回执](../../wol-center/relay/wol_relay.py#L290)只说明发出了包。节点长时间离线后再上线，旧意图仍可能被执行。此结论来自代码分支，未做实机断电试验。

**建议的完整流程**

1. 设备卡片先检查绑定、唤醒能力、节点在线时间和当前目标状态。远控服务已经可连接时直接尝试连接。主机有响应、服务未起时显示「电脑已响应，正在等待 Odesk」，不反复唤醒。
2. 为每次明确的唤醒意图记录任务标识、目标、有效期和取消状态。中心与节点在派发、执行、断电恢复前都核对有效性。重复点击复用同一任务。已发送后用户只能「停止等待」，不能声称撤回已发送的唤醒包。
3. 将节点回执、局域网探测、宿主上线、登录前能力、首帧和首次可控分别计时。若主机不回应探测，以绑定身份重新上线为准。唤醒权限不替代远控授权。
4. [S2 介质](../../firmware/s2-button/setup_gadget.sh#L66)和[按键监听](../../firmware/s2-button/button_listen.py#L44)只覆盖硬件原型的一部分。便携会话应有独立来源标记、现场确认和失效期限。断开 USB 时清理本次临时连接，同时保持原有后台宿主。无介质移除事件时也要验证会话到期，不能把启动成功当作已实现拔出退出。

<a id="references"></a>

## 5. 开源项目的具体取舍

固定提交是本地对照快照。上游分支与手册链接用于查设计，可能继续变动。采用前记录所选提交、构建选项、许可和目标平台。没有将项目自报性能当作 Odesk 实测。 [02B 选型](selection-1.0.md)列出具体组件、未测成本和放弃条件。

| 一手材料 | 值得利用的机制 | 在 Odesk 的选择与验证 |
| --- | --- | --- |
| [CrossDesk 采集](https://github.com/kunkundi/crossdesk/blob/914672819053e10e35967f89292ab66713eff50b/apps/desktop/src/gui/features/devices/session_device_manager.cpp#L1082) · [MiniRTC 网络线程](https://github.com/kunkundi/minirtc/blob/8f9e9651f634db18090217db4cd6aa0cd88ff17d/src/thread/network_thread.cpp#L124) | 根据观看需求设置采集率，统计网络线程迟唤醒 | 先按连接限制再合并采集需求。同时记录线程唤醒偏差和队列延迟，区分设备太忙与公网拥塞 |
| [CrossDesk Server 路径](https://github.com/kunkundi/crossdesk-server/blob/eb23af9d8d4a358a4befd5005108dc42de3e18a6/src/device_db_manager/session_routes.cpp) · [coturn 配置](https://github.com/coturn/coturn/blob/de0c9b2/examples/etc/turnserver.conf#L496-L509) | 路径统计和转发限额位于不同层 | 保留按会话计数，新增持续时长和实际出网。分别验证应用建议值与 TURN 可承载量，避免把计数直接当流量 |
| [RustDesk 视频 QoS](https://github.com/rustdesk/rustdesk/blob/6fe8bfa696763b3ae3f9ec5447eaf9dd97ee0af7/src/server/video_qos.rs#L251-L256) · [恢复测试](https://github.com/rustdesk/rustdesk/blob/6fe8bfa696763b3ae3f9ec5447eaf9dd97ee0af7/src/server/video_qos/tests/adaptation.rs#L30) | 区分基础 RTT 与额外等待，用固定时间序列比较恢复 | 复用测量方法。多控时单独判断各路，避免慢端决定所有端的采集目标 |
| [RustDesk Server 中继](https://github.com/rustdesk/rustdesk-server/blob/691a45e851f68fd7144d5936990a7f7eab9278b4/src/relay_server.rs#L542-L600) | 每条连接和总量分别计费 | 用于设计节点预算和公平性。UDP 实时回调不能因文件限速长时间等待 |
| [TailRTC 接口](https://github.com/LewisOrton/tailremote/blob/main/tailrtc/include/tailrtc.h#L132-L152) · [功能范围](https://github.com/LewisOrton/tailremote/blob/main/tailrtc/README.md) | 编码结果送入传输层，音频独立调度，预分配和受控网络实验 | 优先验证关键帧期间的输入与音频。音频仍记入总出口。其发送端范围缺少 Odesk 所需的 TURN、接收和 AV1 全链路，不能整套替换 |
| [Sunshine 捕获分组](https://github.com/LizardByte/Sunshine/blob/master/src/video.cpp#L3002-L3015) · [Moonlight 解码和呈现](https://github.com/moonlight-stream/moonlight-qt/blob/master/app/streaming/video/ffmpeg.cpp#L505-L506) | 组织并发采集，接收端为渲染调度保留解码表面，分开记丢帧与排队 | 对多屏、不同刷新率和低配 GPU 测纹理占用及显示延迟。不能靠无限增加缓冲消除卡顿 |
| [WebRTC 资源处理](https://webrtc.googlesource.com/src/+/refs/heads/main/call/adaptation/resource_adaptation_processor.cc#170) · [W3C 统计定义](https://www.w3.org/TR/webrtc-stats/#dom-rtcinboundrtpstreamstats-freezecount) | 保留仍然生效的资源约束，区分接收、解码和画面冻结 | 每路记录当前限制来源。浏览器无对应统计时标记未知。静态桌面、后台标签页与动态画面分组 |
| [BilldDesk WebRTC 参数](https://github.com/galaxy-s10/billd-desk/blob/ad7c2f98609ed36718029a734872a0ce91265907/src/utils/network/webRTC.ts#L147-L171) · [Guacamole 交互](https://guacamole.apache.org/doc/gug/using-guacamole.html) | 发送侧调整、浏览器端控制菜单和移动端输入模式 | 由被控端执行视频策略，浏览器展示确认结果。手机上直接打字、电脑按键、触控板按任务区分 |
| [PiKVM 唤醒](https://docs.pikvm.org/wol/) · [电源控制板](https://docs.pikvm.org/atx_board/) | 网络唤醒和物理电源能力分离 | 按设备实际能力给出动作。S2、局域网唤醒节点、独立采集盒分别验收，避免同一个「开机」按钮暗示硬件具备全部能力 |

<a id="replay"></a>

## 6. 在写新接口前定下的回放用例

用例按失败代价排列。已有测试是可参考的输入样例，未证明覆盖右侧组合。下面只定义测试，不代表已经运行。 [02A 纸面推演](session-1.0.md#replay)列出各组事件的预期结果和资源断言。

| 编号 | 固定输入和事件顺序 | 必须观测到的结果 | 可复用入口 |
| --- | --- | --- | --- |
| B01 | A 取消，B 连接相同设备，A 的授权、首帧和关闭回调依次迟到 | B 的设备、授权、画面和历史不被 A 覆盖，销毁不等待自身回调 | [视频回调寿命](../../desktop/apps/desktop/tests/video_callback_lifetime_test.cpp) |
| B02 | ID 加入与 IP 直连并存，换网、信令恢复、中继转直连 | 原会话不重复计数，明确新 Join 与恢复的差别，另一条路径不被误断 | [选路重查](../../desktop/deps/submodules/minirtc/tests/direct_recheck_test.cpp) · [信令协商](../../server/tests/signal_negotiation_test.cpp) |
| B03 | Web 先连通再发能力，连续切换画质，旧回复晚到，新请求被拒。分别用密码、配对和刷新恢复 | 只确认最后有效请求，拒绝后回到已生效值，首帧失败能走正确恢复入口 | [Web 现有用例](../../web/scripts/remote-session.test.mjs) · [状态机](web-design.md#ux-contracts) |
| B04 | 一路直连请求 60，加入一路中继请求 60，限制到 1 Mbps 后恢复，再移除中继 | 记录每路放行、采集和实际呈现，直连不被永久限到 30，中继恢复有上界可量 | [预算测试](../../desktop/deps/submodules/minirtc/tests/relay_budget_test.cpp) |
| B05 | 按下修饰键、复制 A、复制 B、A 的写入回执晚到、窗口失焦或转只读 | 只在最新内容写入确认且仍有操作权限时粘贴，失焦释放按键，其他设备偏好不变 | [剪贴板](../../desktop/apps/desktop/tests/clipboard_session_test.cpp) · [Mac 输入](../../desktop/apps/desktop/tests/mac_windows_input_test.cpp) |
| B06 | 隐私屏切换时拔屏，控制端退出，服务接管，随后登录 | 不发布错误显示器，不残留输入隔离，恢复时校验屏幕身份。无多余桌面宿主 | [采集回退](../../desktop/apps/desktop/tests/capture_backend_policy_test.cpp) · [服务寿命](../../desktop/apps/desktop/tests/windows_service_lifetime_test.cpp) |
| B07 | 双向传文件、开声音、切路径、取消队首任务，同时触发更新下载 | 不发送已取消块，音频和按键持续可用，记录秒级出网与最老排队时间 | [文件节奏](../../desktop/apps/desktop/tests/file_transfer_pacing_test.cpp) · [ECS 分组](../testing/ecs.md) |
| B08 | 节点离线时发起并取消唤醒，任务过期后恢复节点。便携控制中拔出并重启已有服务 | 过期任务不再执行，应答与上线分别显示。便携权限失效，原有服务身份保留 | [便携宿主](../../desktop/apps/desktop/tests/portable_host_policy_test.cpp) · [自启](../../desktop/apps/desktop/tests/windows_autostart_test.cpp) |

**复核记录**　保存构建号、平台、连接入口、路由变化、协商能力、动作时间、最后一次有效请求、预期与实测、是否回退和未覆盖项。用匿名代号串联同一轮事件，不收集明文密码、配对码、票据、剪贴板正文或真实文件名。
