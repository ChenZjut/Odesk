# 直连率与中继改造计划（分步、可回滚）

> 建立 2026-12-23
> 原计划范围为提升直连率和改善中继体验。当前 3 Mbps 桌面配置与可选的服务端带宽建议见 [排期与验收](../ODESK-ISSUES.md#当前排期与验收)。新增信令按登录能力协商，Web 复用现有 QoS 消息的可选字段。
> 纪律：
> 1. `6082707` 已将 0.4.3 原生中继视频目标上限调至 2.6 Mbps。进程共享 2.2 Mbps 网络预算与独立直连复查属于测试提交 `c5b64ad`。`MINIRTC_ICE_DIRECT_RECHECK=0` 恢复旧协商，额外 STUN 与跨宿主建议默认关闭。
> 2. **先加观测，再改行为**——没有日志证明的事不做；
> 3. 每条都写明参考来源，**没有可靠参考的项标注"通用做法，需先观测"**，不冒充移植；
> 4. 改动只做"增加候选 / 增加并行路径 / 调整优先级"，不删除现有可用路径（见 §6 风险控制）。

## 0. 12 月 23 日的单机观测与当前实现

| 事实 | 证据 |
|---|---|
| 中继走的是 UDP，不是 TCP | 日志 `relay/udp/121.40.139.130:50xxx`，`TURN mode [auto_udp_tcp]` |
| 服务器带宽与 coturn 限制分开 | 12 月 24 日记录 coturn `max-bps=0`，临时 10 Mbps 已退回 3 Mbps，下载重新共用 ECS。部署记录见 [§44](../archive/issues/36-44.md#issue-44) |
| 多 STUN 能力取决于 libnice 构建 | [ice_agent.cpp](../../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp#L397-L420) 检查属性，缺少支持时回退到第一个端点。即使支持也需实际配置多视点 |
| 显式关闭 ICE-TCP 有范围限制 | [ice_agent.cpp](../../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp#L350-L378) 仅在 `direct_policy_.enabled()` 分支设置。普通会话需查实际候选 |
| UPnP 属性已接，但无映射结果日志 | [ice_agent.cpp:427-L432](../../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp#L427-L432)，`upnp-timeout=3000ms` |
| 一次后台复查未升级 | 此次日志为 `background_direct={state=IN_PROGRESS valid=0}`，不能代表所有连接 |
| 连接质量统计已实现 | `4925eab`、`f1bb2a9`，参见 [SessionRoutes](../../server/src/device_db_manager/session_routes.h) 与 [管理说明](../../server/docs/ADMIN.md) |
| 本机无全局 IPv6 | 日志 `excluded 1 IPv6 link-local addresses; retained 1 addresses` |

## 1. 阶段 0：只加观测（零行为变更）

| # | 内容 | 参考 | 落点 | 风险 |
|---|---|---|---|---|
| 0.1 | 补全"最终选中传输"日志：现在 `Selected local TURN transport:` 打印为空 | 我们自己的日志缺陷 | `ice_transport.cpp` 约 645 行 | 无 |
| 0.2 | UPnP 映射结果日志：是否成功、外部端口、IGD 名称、失败原因 | 属性已存在（[ice_agent.cpp:427-L432](../../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp#L427-L432)），仅补日志 | `ice_agent.cpp` | 无 |
| 0.3 | 候选清单日志：接口名、是否虚拟网卡、是否有全局 IPv6 | 我们日志里已能看出 `2.0.0.1`、`172.18.68.x` 污染 | `ice_agent.cpp` | 无 |
| 0.4 | 打洞时间线：开始打洞 → 首次成功 check → 提名 → 选中 / 升级 | 上游 `e758ebb` 的统计口径 | `ice_agent.cpp` | 无 |

**验收**：一份诊断包里能直接回答"这次为什么没直连"。

**进度**　`ca6825e`、`123b95c`、`8f1faf6` 已补选路、接口、候选和打洞诊断。候选地址有变化只能证明映射发生过，UPnP 结果和失败原因仍需独立证据。

- 0.1 `Selected local TURN transport` 在有值/直连时分别输出（`ice_transport.cpp::OnNewSelectedPair`）；
- 0.2/0.3 `gathering candidate` 逐条输出 type/transport/address/base —— `address` 与 `base` 不同即说明经过一次地址映射（UPnP 或 NAT），虚拟网卡与 IPv6 也可直接看出；
- 0.4 [ICE 日志](../../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp) 已改用 `ready_elapsed_ms`，测试分支另有 `direct_recheck` 与 `late_check`。
- 同时把 `Selected ICE addresses` 从 DEBUG 提为 INFO，并补 `base` 地址，便于判断对端看到的映射结果。

**源码管理**　MiniRTC 在本仓库是普通目录快照，随主仓库提交。上游基线和本地补丁见 [UPSTREAM.md](../../desktop/deps/submodules/minirtc/UPSTREAM.md)。

## 2. 阶段 1：提升直连率（每项独立开关）

| # | 改法 | 参考项目（具体出处） | 做法要点 | 风险 |
|---|---|---|---|---|
| 1.1 | 多 STUN 视点 | RustDesk 多视点 rendezvous 思路（[rendezvous_mediator.rs:316](https://github.com/rustdesk/rustdesk/blob/a43ac78/src/rendezvous_mediator.rs#L316) `test_nat_type`、[:170-L171](https://github.com/rustdesk/rustdesk/blob/a43ac78/src/rendezvous_mediator.rs#L170-L171) v4/v6 顺序）；frp `nathole discover` 的"先探测再决定"思路 | 先做**STUN 端点轮换 + 失败重试**（低风险）；再评估"自建 STUN 收集后作为 trickle 候选注入"（属自研，需单独评审） | 低（只是多加候选） |
| 1.2 | 核对普通会话的 ICE-TCP 候选 | 直连 TCP 候选与 TURN/TCP 需分开观测 | 先采集普通会话的候选与选中路径，保留定向直连策略约束 | 观测优先 |
| 1.3 | 全局 IPv6 候选 | RustDesk v4 优先、v6 兜底（[rendezvous_mediator.rs:170-L171](https://github.com/rustdesk/rustdesk/blob/a43ac78/src/rendezvous_mediator.rs#L170-L171)） | 先确认是系统未启用还是 libnice 只注册了链路本地 | 低 |
| 1.4 | UPnP 有效性验证与修复 | Sunshine 独立 UPnP 实现（`src/upnp.cpp`，412 行）；我们已接 libnice 属性 | 先验证 libnice UPnP 在常见路由器上是否真能映射；不行再考虑移植 Sunshine 的 IGD/NAT-PMP 实现 | 低（映射失败自动跳过） |
| 1.5 | 候选过滤（虚拟网卡） | **无直接参考项目** | 先观测（0.3）；之后只做**降优先级**，不做剔除——避免把"唯一能通的虚拟网卡路径"删掉 | 中（须保守） |
| 1.6 | relay → direct 后台升级 | frp XTCP 官方语义："打通后流量不再经过 frps"；上游 `e758ebb` 已有统计口径 | 先中继起画面，后台继续打洞，成功后切直连并释放中继 | 中（切流时机需设计） |

**本轮进度（代码已改，待统一测试）**

- 1.1 默认仍用现有 coturn。信令服务可通过 `ODESK_EXTRA_STUN_URLS` 追加受信任的独立 STUN。已有多端点实现继续并行收集，旧版单端点实现按连接轮换。完整配置与部署步骤见 [部署说明](../../server/docs/DEPLOYMENT.md)。
- 1.2、1.3、1.5 在收集结束时汇总主机 TCP、非链路本地 IPv6 与 UDP 映射候选，按同一本地套接字比较映射。未增加虚拟网卡过滤规则。
- 1.6 新版原生两端可独立协商复查现有直连候选，首次选中中继后约 35～40 秒和有进展时的 90～95 秒。沿用现有单进程预算及路径切换机制。对照测试见 [问题清单 §38](../archive/issues/36-44.md#issue-38)。

**1.6 原设计中仍需单独验证的切换条件**
- 只在"当前帧已解码、无输入积压"的窗口切换；
- 切换前先在新路径请求关键帧，拿到关键帧再切，避免黑屏；
- 切换失败自动回退到中继，并记一次失败计数，连续失败 N 次本会话不再尝试。

**验收**：同一对端连续 20 次连接，记录直连成功率、升级成功率、升级耗时；与改动前对比。

## 3. 阶段 2：中继体验改善（服务端为主）

| # | 改法 | 参考 | 落点 | 风险 |
|---|---|---|---|---|
| 2.1 | 原生网络下限 | 0.4.3 中继下限为 1.2 Mbps，测试分支启用共享预算时下限取 300 kbps 与上限中的较小值 | [congestion_control.cpp](../../desktop/deps/submodules/minirtc/src/qos/congestion_control.cpp) | 低 |
| 2.2 | 中继帧率 | `6082707` 已将中继采集上限调至 30 fps，R4 静态 10 fps 默认关闭 | [研究记录](relay-quality.md) | 低 |
| 2.3 | 修 BWE 低估（`drain_large_queues` 关闭、delay 虚高） | 我们自己的日志：`Estimated available bandwidth 240 kbps` | pacer + BWE | 中 |
| 2.4 | coturn 参数与内核缓冲 | coturn 官方 manpage：`total-quota` / `relay-threads` / `--relay-port` 共享 socket / `--udp-recvmmsg` | 服务端 `/etc/turnserver.conf` + sysctl | 低（配置可回滚） |
| 2.5 | 第二节点 + 就近选择 | ZeroTier moon（私有根/中继固定端点）思路；RustDesk 多 `relay-servers` | 运维 | 需预算 |
| 2.6 | 443/TCP + QUIC 兜底 | frp 单端口复用思路 | 运维 | 低 |

**验收**：单路 1080p 中继下的码率稳定度、卡顿次数；并发路数上限；中继占用时长（升级后应显著下降）。

## 4. 阶段 3：游戏档前置（可选，先不做）

- 编码器补 `vbvBufferSize = bitrate / fps`、开 intra refresh —— 参考 Sunshine（[nvenc_base.cpp:260-L280](https://github.com/LizardByte/Sunshine/blob/93cf1bc/src/nvenc/nvenc_base.cpp#L260-L280)、[:329-L336](https://github.com/LizardByte/Sunshine/blob/93cf1bc/src/nvenc/nvenc_base.cpp#L329-L336)）；
- 相对鼠标与全屏收尾 —— 参考 ODESK-PLAN M3/M4（上游提交）。

## 5. 顺序与依赖

```
阶段0（观测） → 1.4 UPnP 验证 → 1.2 ICE-TCP → 1.3 IPv6 → 1.1 多 STUN
                                   ↘ 1.6 relay→direct 升级（依赖 0.4 时间线）
阶段2 可与阶段1并行：2.1/2.2/2.3 在客户端，2.4 在服务端
```

理由：UPnP 与 ICE-TCP 都是"多给一条路"，不改现有选择逻辑，先做最安全；`relay→direct` 收益最大但涉及切流，放在观测与前面几项验证之后。

## 6. 风险控制（防"改坏"）

单台服务器按[当前排期与验收](../ODESK-ISSUES.md#当前排期与验收)依次验证中继网络预算、弱网像素上限和文件共享。

1. **只增不减**：新增候选/路径默认全部参与，但**不删除**任何现有候选；过滤类改动只降优先级。
2. 客户端设置 `MINIRTC_RELAY_NETWORK_BPS=0` 与 `MINIRTC_LOW_BANDWIDTH_PIXELS=0` 可关闭共享预算和临时像素限制。服务端 `ODESK_RELAY_POOL_BPS=0` 可关闭跨宿主建议。改后重启对应进程。
3. **固定 A/B 场景**：同一对端、同一时段、同一操作脚本（静止 / 拖动 / 播视频 / 传 10MB 文件）。
4. **回退验证**　记录修改前配置，重启对应进程后核对实际生效的预算和候选。
5. **每次只跨一层**：不把"候选过滤 + 切流 + 码率策略"放在同一次提交。

## 7. 明确不做

- 不引入虚拟网卡 / L2 overlay（ZeroTier 模式）；
- 不做默认走 frp 式全量转发；
- 端口预测：默认不做；但 12-23 日志显示 CGNAT 端口呈连续分配（`3996` / `3998` / `3999`），列为“第二档实验”，需单独评审通过后再动；
- 不在这一轮动 UI 结构与协议字段。

## 8. 参考实现：RustDesk 的 NAT 处理（2026-12-23 代码核对）

来源：`https://github.com/rustdesk/rustdesk`，本地副本 `.work/oss/rustdesk`。

| # | 做法 | 代码位置 | 我们的现状 | 可抄性 |
|---|---|---|---|---|
| 1 | **NAT 类型探测 + 缓存**：连两台不同端口的信令服务器，比对映射端口，相同为 `ASYMMETRIC`、不同为 `SYMMETRIC`，结果写入配置 | `src/common.rs:746-798`（`test_nat_type_`） | 无 NAT 类型判定，每次连接都盲试 | 高。我们不必额外探测——ICE 候选本身就能判定（同一 base 端口映射出多个地址/端口即对称） |
| 2 | **已知对端对称 → 只给 1 秒** | `src/client.rs:1434` `if peer_nat_type == SYMMETRIC { connect_timeout = MIN }`（MIN=1000ms） | 打洞磨很久才回退，连接体感差 | 高，改动小 |
| 3 | **按历史成功率调预算**：双方都 `ASYMMETRIC` 才给满超时；有失败历史则 `punch_time_used * 6`（无历史 `* 3`） | `src/client.rs:1440-1456` | 固定超时 | 中，需要记录历史成功率 |
| 4 | **多路并行 race**：TCP punch / UDP punch / IPv6 / WebRTC 同时发起 | `src/client.rs:1462` 起 | 串行尝试 | 中 |
| 5 | **策略强制中继**（`force_relay`）与 `punch_type` 可配 | `src/client.rs:855`、`958` | 无 | 低，产品策略项 |

补充：RustDesk 在对称 NAT 下同样无法直连，它的取舍是**尽早放弃并保证中继可用**，而不是硬打。这一点与 12-23 的实测结论一致。

## 9. 上游 CrossDesk 对齐结果（2026-12-23）

- 上游仓库：`https://github.com/kunkundi/crossdesk`，HEAD `c574babe`（`[fix] recover stalled previews after DXGI NV12 readback timeouts, refs #1247`）。
- 上游 MiniRTC 指针：`4cf87993`（`https://github.com/kunkundi/minirtc`）。
- 我们当前 MiniRTC：`c211982`（`[fix] drain async logs before spdlog destroys its console mutex`）。

**落后 3 个提交：**

| 提交 | 内容 | 与本轮关系 |
|---|---|---|
| `4cf8799` | reduce NVDEC memory use and recover from allocation failures (#1249) | 无关（解码侧内存） |
| `6392b4f` | count outbound video RTP bytes and packets after successful sends | **相关**：出向码率统计口径，影响我们把 BWE 低估问题量化 |
| `2dc9de4` | raise ICE and video RTCP thread priorities and measure wake delays | **相关**：ICE/RTCP 线程优先级与唤醒延迟，可能影响抖动 |

**关键结论**：上游 12-19～12-21 那批“update MiniRTC for multi-exit ICE checks / ICE failure reason / direct ICE consent recovery / Quick Sync HEVC rate control / black screens on low-bandwidth”**都已经包含在我们当前的 `c211982` 里**，不是待同步项。

因此：**对称 NAT 导致的中继问题，上游同样没有解决**；他们的改进集中在“多出口检查、失败原因上报、直连失效后恢复”，属于可观测性与恢复能力，不是穿透能力。不要指望同步上游来解决直连率。
