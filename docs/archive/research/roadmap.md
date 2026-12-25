# Odesk 技术路线：从办公可用到游戏级（含开源对标）

> 建立 2026-12-22，修订 2026-12-22（合并 ODESK-ISSUES 已知问题与 ODESK-PLAN 游戏地基）
> 方法：阅读公开源码，非反编译。闭源 ToDesk 只做公开资料与黑盒参数面对比（见 [历史诊断](../issues/26-35.md) 第 33、34 节）
> 本文是 12 月 22 日的路线设计，产品档位为提案。按[版本核对表](../../testing/history.md#版本和工作区的分界)判断已实现的能力，按[能力对照](feature-matrix.md)查原始落点。私有主计划不随仓库提供。

## 0. 先回答那个问题：能不能做到"打游戏很顺畅"

分三种情况，结论不一样，必须分开看：

| 场景 | 能否达到"游戏级" | 关键约束 |
|---|---|---|
| **局域网 / 同城直连** | **可以**，能做到接近 Sunshine+Moonlight 的体验 | 缺的是相对鼠标、全屏、码率档位、编码器细节；引擎本身够用 |
| **跨网中继** | **不能做到 60fps 高画质**，只能做"可玩兜底" | 20 Mbps 的广域中继成本 ≈ 7 元/小时/会话，商业上不成立 |
| **跨网但直连打通** | **可以**，取决于家庭/单位 NAT 类型 | 我们当前直连率是主要短板（问题 27/32） |

所以付费游戏档的正确形态是：**直连优先 + 中继只做降档兜底**，而不是"把游戏画质塞进中继"。这一点决定了后面所有技术取舍。

## 1. 对比对象与版本

| 项目 | 技术栈 | 版本 |
|---|---|---|
| RustDesk | Rust + Flutter，自研 rendezvous/relay | `a43ac78`（2026-12-22） |
| Sunshine（配 Moonlight） | C++，NVENC/AMF/VAAPI，游戏串流专用 | `93cf1bc`（2026-12-21） |
| CrossDesk（Odesk 基座） | C++ + Slint + MiniRTC | `0fb3dc99`（2026-12-21） |
| GoDesk | Go + WebRTC(pion)，macOS 走 ScreenCaptureKit/VideoToolbox | 官方文档 + `8a17173` |
| BilldDesk | Vue3 + WebRTC + Node.js + Electron + Flutter | 线上文档/README |

源码快照在 `.work/oss/`（gitignore 内，不提交）。

## 2. 各家真实优势

### 2.1 RustDesk：降档决策机（最值得抄的一份）

`video_qos.rs` 把整套策略写成了规格说明，要点：

- 复用视频流里的 `TestDelay` 探针测**队列延迟**，再减去 RTT 得到"超出基线的部分"：[video_qos.rs:104](https://github.com/rustdesk/rustdesk/blob/a43ac78/src/server/video_qos.rs#L104)
- 基线用**窗口最小值**滚动学习，旧最小值 20 个新样本后过期
- 降档顺序明确：**码率还能降就先降码率，帧率有地板（`MIN_AUTO_FPS=5`），分辨率最后动**：[video_qos.rs:21-L22](https://github.com/rustdesk/rustdesk/blob/a43ac78/src/server/video_qos.rs#L21-L22)
- 拥塞要**连续 3 个坏样本**确认；恢复后 5 个样本内再拥塞就回滚：[video_qos.rs:67](https://github.com/rustdesk/rustdesk/blob/a43ac78/src/server/video_qos.rs#L67)、[:125-L132](https://github.com/rustdesk/rustdesk/blob/a43ac78/src/server/video_qos.rs#L125-L132)
- 码率调的是"质量比例"，每 3 秒一次；1080p 基准 2073 kbps × 比例（Low 0.5 / Balanced 0.67 / Best 1.5）：[codec.rs:893-L943](https://github.com/rustdesk/rustdesk/blob/a43ac78/libs/scrap/src/common/codec.rs#L893-L943)

### 2.2 Sunshine / Moonlight：游戏级编码参数

NVENC 侧（[nvenc_base.cpp:260-L280](https://github.com/LizardByte/Sunshine/blob/93cf1bc/src/nvenc/nvenc_base.cpp#L260-L280)）：

- CBR + `zeroReorderDelay = 1` + `enableLookahead = 0` + `lowDelayKeyFrameScale = 1`
- **`vbvBufferSize = bitrate / framerate`（正好一帧）**
- 可选两遍编码（quarter-res）、`enableAQ`、`minQP` 下限

渐进刷新：[nvenc_base.cpp:329-L336](https://github.com/LizardByte/Sunshine/blob/93cf1bc/src/nvenc/nvenc_base.cpp#L329-L336)，`enableIntraRefresh = 1`，用逐条带刷新替代整帧 IDR。

码率档位（Moonlight 官方默认）：720p60 = 10 Mbps，**1080p60 = 20 Mbps**，远程场景建议降到 10–15 Mbps，4K = 60–80 Mbps。

### 2.3 GoDesk / BilldDesk：产品形态

- GoDesk：解码后交给**系统原生视频视图**渲染，不经 canvas 合成，Mac 自连延迟中位 33 ms / P95 50 ms；局域网直连不经服务器，异地才用自建 TURN。
- BilldDesk：浏览器当主控，多端矩阵最全；Pro 版有 NVENC H.264/H265/AV1 与 AMD 硬编。

## 3. 12 月 22 日差距矩阵（实施状态见问题库）

这张表是本轮核心。左侧全部来自 [ODESK-ISSUES.md](../../ODESK-ISSUES.md)，中间是对标依据，右侧是我们要改的地方。

| # | 我们的问题（ISSUES/PLAN） | 开源参照 | 具体改法 | 落点 |
|---|---|---|---|---|
| 1 | 问题 28/33：可用带宽被估到 240 kbps，低于 min 300，而中继实际未被占满 | RustDesk 用相对基线判定，不用绝对阈值 | BWE 周期日志（delay/loss/acked/pacer 队列/RTT）+ 把中继档 min bitrate 从 300 kbps 抬到能撑 1080p 的量级（≥800 kbps） | [congestion_control.cpp](../../../desktop/deps/submodules/minirtc/src/qos/congestion_control.cpp)、[ice_transport_controller.cpp](../../../desktop/deps/submodules/minirtc/src/transport/ice_transport_controller.cpp) |
| 2 | 问题 25/33：静态保持 1000 ms 进 / 3000 ms 出，约 6 秒一次抖动；`loss>2%` 或 `RTT>150ms` 直接失格 | RustDesk 连续 3 坏样本 + 回滚守卫；判据是相对基线 | 判据改相对基线（`delay - rtt` 与窗口最小值比较）；迟滞改成"3 次坏样本进入" | [video_adaptation_policy.h:38-L44](../../../desktop/deps/submodules/minirtc/src/media/resolution_adapter/video_adaptation_policy.h#L38-L44)、[:183-L191](../../../desktop/deps/submodules/minirtc/src/media/resolution_adapter/video_adaptation_policy.h#L183-L191) |
| 3 | 问题 14/21/33：先降分辨率导致"1080p 但整屏糊" | RustDesk 先降码率、fps 有下限、分辨率最后 | 改成码率先行；fps 地板 5–10；分辨率作为最后一档 | 同上 + 降档调用处 |
| 4 | 问题 26/31：硬编 MF/AMD 全失败退 OpenH264，且每 10 秒重试一次打断编码 | Sunshine 有明确的编码器选择与失败日志 | 失败打印 HRESULT、指数退避、退避期间不再重建编码器 | 编码器工厂 + WMF/AMF 封装 |
| 5 | 问题 24/28：自动升级 `code 1`、孤儿宿主进程 | 与本主题无关，仅记录 | 见 ISSUES 行动清单 | `updater/` |
| 6 | 问题 29/34：文件传输只有几十 KB/s，BulkPacer 把文件当从属流量 | 无开源可直接抄（RustDesk 文件走独立通道，不与视频共享配额） | 文件计入 `priority_bps`、地板抬到 512 KB/s–1 MB/s、传文件时视频同步降一档、补每秒吞吐日志 | [bulk_data_channel.h](../../../desktop/deps/submodules/minirtc/src/transport/channel/bulk_data_channel.h) |
| 7 | 问题 15/27/32：跨网几乎必然中继（对称 NAT + 虚拟网卡候选 + 无 IPv6） | GoDesk/Sunshine 都是直连优先，中继只兜底 | 全局 IPv6 候选、过滤虚拟网卡候选、打洞 3–5 秒快速回退 | ICE 候选收集与配对 |
| 8 | 丢包后请求整帧 IDR，1080p 单帧就能顶满中继 | Sunshine `enableIntraRefresh` 渐进刷新 | 开 intra refresh，配合现有 NACK/RTX | [nvidia_video_encoder.cpp:199-L205](../../../desktop/deps/submodules/minirtc/src/media/video/encode/nvcodec/nvidia_video_encoder.cpp#L199-L205) |
| 9 | `vbvBufferSize = 0`，单帧峰值无约束 | Sunshine 设为 `bitrate/fps` | 改成一帧缓冲 | 同上 |
| 10 | 游戏地基缺口（PLAN §3 M3/M4）：相对鼠标完成度、全屏窗口 | 上游已有实现，Sunshine 有 VSync 相位锁定做法 | 按 PLAN 逐项移植，不重复造 | `gui/ui/stream_window.slint`、输入层 |
| 11 | 已有直连与中继起始码率差异，`6082707` 另设中继上限 | Moonlight 按网络场景分档 | 区分现有路径策略和第 5 节四档提案 | 配置层与会话启动 |
| 12 | 当前单节点 3 Mbps，下载重新共用出口 | 多节点方案仅供比较 | 先测同出口并发 | 见 ISSUES §44 |

## 4. 更正：我们已经做对的部分

上一版文档把"采集无节拍"列为差距，**这一条不准确，已修正**。实际我们已有：

- 采集帧节奏器：高精度可等待定时器、分数帧周期、漂移补偿、慢帧后不补发：[capture_frame_pacer.h](../../../desktop/apps/desktop/src/platform/windows/screen_capturer/capture_frame_pacer.h)
- DXGI 侧按 `live_frame_rate_` 与 `display_refresh_hz_` 计算节奏计划（`kFullFrame` / `kMinInterval`），空闲时让 `AcquireNextFrame` 阻塞以相位锁定 DWM VSync：[screen_capturer_dxgi.cpp:668-L689](../../../desktop/apps/desktop/src/platform/windows/screen_capturer/screen_capturer_dxgi.cpp#L668-L689)
- 编码器已用 P1 预设 + `ULTRA_LOW_LATENCY`、`frameIntervalP = 1`、CBR、`enableLookahead = 0`、AQ、`minQP/maxQP` 双向夹紧：[nvidia_video_encoder.cpp:87-L90](../../../desktop/deps/submodules/minirtc/src/media/video/encode/nvcodec/nvidia_video_encoder.cpp#L87-L90)、[:170-L205](../../../desktop/deps/submodules/minirtc/src/media/video/encode/nvcodec/nvidia_video_encoder.cpp#L170-L205)
- 屏幕内容编码模式已启用（OpenH264 `SCREEN_CONTENT_REAL_TIME`、SVT-AV1 `screen_content_mode`）

**结论：采集和编码的"地基"是够的，真正的短板在①自适应决策 ②中继容量 ③直连率 ④游戏档产品化（相对鼠标/全屏/多档）。**

## 5. 四档产品参数设计

四档是对原办公与游戏时延目标的设计拆分。实际运行参数见[中继研究 §11](../../engineering/relay-quality.md)。

| 档位 | 场景 | 分辨率 / 帧率 | 码率 | 网络前提 | 编码 | 备注 |
|---|---|---|---|---|---|---|
| **A 日常** | 办公、看文档、改代码 | 1080p30 | 1.5–2.5 Mbps | 中继可 | H.264 / H.265 | 现有默认档，重点保清晰度 |
| **B 性能** | 设计、视频、多窗口 | 1080p60 / 2K30 | 4–8 Mbps | 直连优先 | H.265 | 付费中档 |
| **C 游戏-直连** | 局域网/同城游戏 | 1080p60–120 | 20–40 Mbps | **必须直连** | H.265/AV1 + ULL + 一帧 VBV | 付费高档，对标 Sunshine |
| **D 游戏-中继兜底** | 跨网但打不通直连 | 720p60 / 1080p30 | 6–10 Mbps | 中继 | H.265 + intra refresh | 体验降级但可玩 |

档位切换规则（建议）：

- 进入游戏模式：用户显式开启（相对鼠标 + Esc 退出提示），或检测到前台为全屏 3D 应用；
- 网络不满足 C 档：明确提示"当前网络仅支持流畅档"，降级到 D，而不是静默变糊；
- A 档永不因为带宽不足而降到 480p 以下——宁可降帧。

## 6. 中继侧：能力、并发与成本

这是"能不能做游戏档"的真正门槛，必须单独算。

**单会话占用**

| 档位 | 码率 | 折算流量 |
|---|---|---|
| A 日常 | 1.5–2.5 Mbps | 0.7–1.1 GB/小时 |
| B 性能 | 4–8 Mbps | 1.8–3.6 GB/小时 |
| C 游戏-直连 | 20–40 Mbps | 9–18 GB/小时（不经中继） |
| D 中继兜底 | 6–10 Mbps | 2.7–4.5 GB/小时 |

**成本粗估**（按公网流量 0.8 元/GB，实际以账单为准）

- D 档 8 Mbps ≈ 3.6 GB/小时 ≈ **2.9 元/小时/会话**
- C 档若走中继 20 Mbps ≈ 9 GB/小时 ≈ **7.2 元/小时/会话**

结论：**C 档走中继商业上不成立**，这也是为什么必须把"直连率"当成游戏档的一等公民。

**并发与节点**

- 当前单节点约 3.5 Mbps 共享出口 → A 档只能 1–2 路并发，这是办公场景的隐性上限；
- 目标：办公 20 路 ≈ 40 Mbps 出口；D 档 10 路 ≈ 60–100 Mbps 出口；
- 扩容顺序建议：① 华东第二节点（就近接入、降低 RTT）② 中继带宽包 ③ 443/TCP + QUIC 兜底（应付企业网只放 443 的情况）。

**中继参数**

- `max-bps` 的单位是**字节/秒**（coturn 官方定义，非 bit/s）。`3000000` ≈ 24 Mbps/会话，**它本来就不是瓶颈**，真正的天花板是 ECS 约 3.5 Mbps 的公网出口；
- relay 端口 50000–60000/UDP 已开，需确认安全组与 ufw 同步；
- 现状：`TURN mode = auto_udp_tcp`，日志里 relay 候选是 `relay/udp/121.40.139.130:50xxx`，**说明走的是 UDP 中继，不是被 TCP 拖慢**（`host/minirtc.log` 已多次确认）。

### 6.1 对照参考值

| 参考 | 数值 | 对我们的含义 |
|---|---|---|
| RustDesk hbbr 默认 `SINGLE_BANDWIDTH` | 128 Mb/s / 会话 | 单会话几乎不设限，靠总量控 |
| RustDesk hbbr 默认 `TOTAL_BANDWIDTH` | 1024 Mb/s | 单机吞吐按线卡算 |
| RustDesk 1080p 中继实际占用 | 0.8–3 MB/s（约 6–24 Mbps）；办公约 100 KB/s | 我们 3.5 Mbps 出口只能撑 1 路 1080p |
| coturn 官方提示 | TURN 先打满网卡，再看 CPU | 扩容先看带宽，不是先看核数 |

### 6.2 参考改法（按性价比排序）

**第一层：应用层，不花钱，先做**

| # | 改法 | 依据 | 落点 |
|---|---|---|---|
| 1 | 中继会话按档位给 `min bitrate`（现在 min 300 kbps 等于"允许糊到底"） | RustDesk 用质量比例控码率、fps 有地板 | [congestion_control.cpp](../../../desktop/deps/submodules/minirtc/src/qos/congestion_control.cpp) |
| 2 | 中继下钳制 60fps 请求，帧率跟随链路 | ISSUES 行动清单已有此条 | 会话参数 |
| 3 | 开 `drain_large_queues` / 加压探测，修 BWE 低估 | RustDesk 的 ALR/探测思路 | pacer + BWE |
| 4 | 中继会话直接推 D 档（720p60 或 1080p30），不等 BWE 掉到底 | Moonlight 远程档位思想 | profile 层 |
| 5 | 直连率三件套（IPv6 / 虚拟网卡过滤 / 3–5 秒快速回退） | GoDesk 直连优先 | ICE |
| 6 | 补 relay 选择日志（`Selected local TURN transport` 目前打印为空，无法判断最终传输） | 可观测性 | `ice_transport.cpp` |

**第二层：coturn 配置，半小时能改**

| 参数 | 现状/建议 | 说明 |
|---|---|---|
| `max-bps` | 保持较大值（如 1,000,000 字节/秒 ≈ 8 Mbps 起，按档位上调） | 它是安全阀，不是限速器；注意 `bps-capacity` 非 0 时 `max-bps` 不能为 0 |
| `total-quota` / `user-quota` | 按节点容量设并发 | 控并发比卡单会话更合理 |
| `relay-threads` | 按 CPU 核数 | 并发高时是关键 |
| `--relay-port`（新版共享 socket） | 评估启用 | 突破端口范围带来的 allocation 上限、减少内核 rcvbuf 丢包 |
| `--udp-recvmmsg` | 保持开启 | 批量收包，降 CPU |
| `channel-lifetime` / `stale-nonce` | 默认即可 | 不要过短，避免频繁重绑定 |
| 内核参数 | `net.core.rmem_max` / `wmem_max` / `netdev_max_backlog` / `txqueuelen` | UDP 中继丢包常见根因 |

**第三层：架构，要花钱**

| 改法 | 效果 | 成本 |
|---|---|---|
| 出口带宽从 3.5 Mbps 升到固定带宽包（50–100 Mbps） | 直接决定能开几路 | 按带宽包计费，比按流量更适合游戏档 |
| 华东/华南第二节点 + relay 候选按地域排序 | 降 RTT、分摊出口 | 一台中配 ECS |
| 443/TCP + QUIC 兜底 | 过企业网白名单 | 低，但 TCP 中继吞吐差，只作兜底 |
| relay 与信令/管理面分离 | 避免互相抢带宽（下载已分离） | 已部分完成 |

### 6.3 一个反直觉但重要的结论

**"中继弱"最有效的改法不是把中继做强，而是少用中继。** 每 1 Mbps 中继都是真金白银，而直连是零成本；直连率每提升 10%，等效于给中继扩容 10%。所以第 5 条（直连率）应该和第 1 条（min bitrate）同时做，而不是等带宽扩容。

### 6.4 组网 / 穿透类方案能不能用（ZeroTier / Tailscale / frp）

这三个常被问到，但它们的定位完全不同，**不能混为一谈**：

| 方案 | 本质 | 对"打洞成功率"的影响 | 我们能用的部分 | 不采用的部分 |
|---|---|---|---|---|
| **ZeroTier** | L2 虚拟组网（planet 根节点 + moon 私有根 + 多路径） | 提升的是"候选多样性与并行度"，不是把对称 NAT 变通 | 多视点 rendezvous、多路径并行、路径缓存、私有 relay 固定端点 | 虚拟网卡 / ARP 广播域（与"安装轻、常驻开销低"定位冲突） |
| **Tailscale** | 覆盖网 + DERP 中继 + STUN | 唯一靠软件改善对称 NAT 的手段：birthday-paradox 端口喷洒 | 作为"最后一搏"的可选探测 | 常驻覆盖网、账号强绑定 |
| **frp** | 反向代理隧道（frpc 主动连 frps，流量默认全过服务器） | **默认不提升**；只有 `XTCP` 走 P2P 打洞，成功才绕过 frps | `XTCP` 的"服务端牵线 → 打通即绕开"流程；`nathole discover` 的 NAT 行为探测；单端口复用 | 默认全量过服务器的转发模型（对我们是负优化）、TCP 隧道做视频（队头阻塞） |

关于 frp 的三条明确事实（官方文档）：

1. XTCP 用 P2P 打洞，"如果成功，后续流量不经过 frps，不再受 frps 带宽限制"，但**成功率取决于 NAT 类型，官方建议不可靠时改用 STCP**；
2. 打洞要求两端 NAT 映射/过滤行为为 endpoint-independent 或 address-dependent，**address-and-port-dependent（NAT4）不满足常规打洞**；
3. frpc 自带 `nathole discover` 用于探测 NAT 行为。

**结论：frp 与我们不是同类**——它是"用服务器换可达性"，我们用 ICE/TURN 本来就是同一思路的更实时版本；它唯一值得抄的是 XTCP 的"先经服务器、打通即绕开"的流程，而这恰好就是我们要补的 **relay → direct 升级**。

可落地的四条（按收益排序）：

1. **多 STUN 视点并行**——我们代码里目前是降级实现：`libnice lacks multi-STUN support; using first endpoint`（[ice_agent.cpp:415-L417](../../../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp#L415-L417)）；
2. **UDP / TCP / v4 / v6 多路径并行**——现在是 `ice-tcp = FALSE`（[ice_agent.cpp:373](../../../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp#L373)）；
3. **路径缓存**——记住上次成功的候选对，重连优先重试；
4. **私有中继固定端点**（moon 思路）——第二节点既兜底又当第二视点。

可选：对判定为对称 NAT 的对端，用限额的端口喷洒做最后一搏。

## 7. 分阶段路线（含验收指标）

### 阶段 A：先让"看得见的指标"可信（不碰网络架构）

1. BWE 周期日志 + 编码器失败 HRESULT + 文件吞吐日志（可观测性三件套）
2. 降档策略改造：相对基线判据 + 码率先行 + fps 地板 + 3 坏样本确认
3. 编码器补 `vbvBufferSize = bitrate/fps`、开 intra refresh

验收：同一链路同一场景，改前/改后各出一份诊断包，`分辨率/帧率/码率/丢包` 四条曲线可对比；静态场景不再出现 6 秒周期抖动。

### 阶段 B：把带宽花在该花的地方

4. 文件通道独立配额（不再饿死）
5. 直连率：IPv6 候选 + 虚拟网卡过滤 + 3–5 秒快速回退
6. 中继扩容第一刀：华东第二节点 + 按档位配额

验收：直连成功率（同一对端连续 20 次连接）；文件传输 ≥ 512 KB/s 且视频帧率下降 ≤ 20%。

### 阶段 C：游戏档产品化

7. 相对鼠标 + 全屏 + 光标渲染收尾（PLAN M3/M4 剩余项）
8. 四档 profile 落地，进入游戏模式时自动选档并提示
9. 输入到画面四段埋点（PLAN 中标注为"自研"的项），拿到基线

验收（沿用 PLAN §4）：采集抖动 ≤ 2 ms、编码 p95 ≤ 8 ms、输入反馈 ≤ 40 ms、掉帧 < 0.2%；局域网输入到画面 < 80 ms，同城公网 < 120 ms。

### 阶段 D：商业化边界

10. 付费门槛按档位（C/D 档限时长或限设备）
11. 中继流量记帐与限额（避免被当成免费加速器）

## 8. 明确不做

- 不做"HDR 色调映射"、手柄/触屏映射（PLAN 已列"明确不跟"）；
- 不在 Web 端追 60fps 以上的游戏档（维护成本翻倍，PLAN 已定）；
- 不为游戏档自研编解码器（我们没有 66 MB 的静态链接栈，也不可能短期追平）；
- 不把 C 档塞进中继（成本不成立）。

## 9. 附：源码获取

```bash
mkdir -p .work/oss && cd .work/oss
git clone --depth 1 --filter=blob:none https://github.com/rustdesk/rustdesk.git
git clone --depth 1 --filter=blob:none https://github.com/LizardByte/Sunshine.git
git clone --depth 1 --filter=blob:none https://github.com/tangoui/godesk.git
```

`.work/` 已在 `.gitignore` 中，确认无用后可直接删除 `.work/oss`。

## 10. 参考链接

- RustDesk 官方站点：https://rustdesk.org.cn/
- RustDesk 编码器支持：https://flathub.org/fi/apps/com.rustdesk.RustDesk
- Moonlight 串流设置（码率档位）：https://moonlight.zip/docs/guides/moonlight-stream
- Moonlight 客户端文档（默认码率表）：https://docs.lizardbyte.dev/projects/sunshine-client/latest/index.html
- GoDesk 官方文档：https://tangoui.github.io/godesk/
- GoDesk 跨网服务部署：https://tangoui.github.io/godesk/deploy/server.html
- BilldDesk 开源仓库：https://gitee.com/qimincow/billd-desk
- Sunshine 配置文档：https://docs.lizardbyte.dev/projects/sunshine/v2026.213.34323/md_docs_2configuration.html
- ToDesk 公开技术资料（对照用，不逆向）：见 [历史诊断](../issues/26-35.md) 第 33 节
