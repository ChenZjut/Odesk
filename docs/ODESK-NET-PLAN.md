# 直连率与中继改造计划（分步、可回滚）

> 建立 2026-12-23
> 范围：只做"提升直连率"和"改善中继体验"两件事，**不动 UI 结构、不动协议、不改现有功能语义**
> 纪律：
> 1. 每步单独提交、**默认关闭**（配置开关），失败立即回退；
> 2. **先加观测，再改行为**——没有日志证明的事不做；
> 3. 每条都写明参考来源，**没有可靠参考的项标注"通用做法，需先观测"**，不冒充移植；
> 4. 改动只做"增加候选 / 增加并行路径 / 调整优先级"，不删除现有可用路径（见 §6 风险控制）。

## 0. 当前事实基线（全部有证据）

| 事实 | 证据 |
|---|---|
| 中继走的是 UDP，不是 TCP | 日志 `relay/udp/121.40.139.130:50xxx`，`TURN mode [auto_udp_tcp]` |
| `max-bps` 是字节/秒，3,000,000 ≈ 24 Mbps/会话，不是瓶颈 | coturn 官方定义；实测瓶颈是 ECS 约 3.5 Mbps 出口 |
| libnice 多 STUN 是降级实现 | [ice_agent.cpp:415-L417](../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp#L415-L417) 日志 `libnice lacks multi-STUN support; using first endpoint` |
| ICE-TCP 被显式关闭 | [ice_agent.cpp:373](../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp#L373) `"ice-tcp", FALSE` |
| UPnP 属性已接，但无映射结果日志 | [ice_agent.cpp:427-L432](../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp#L427-L432)，`upnp-timeout=3000ms` |
| 后台打洞恒不成立 | 日志 `background_direct={state=IN_PROGRESS valid=0}` |
| 上游服务端已在统计"中继升级为直连" | `.work/crossdesk-server` 提交 `e758ebb track direct connections and relay upgrades in the admin dashboard` |
| 本机无全局 IPv6 | 日志 `excluded 1 IPv6 link-local addresses; retained 1 addresses` |

## 1. 阶段 0：只加观测（零行为变更）

| # | 内容 | 参考 | 落点 | 风险 |
|---|---|---|---|---|
| 0.1 | 补全"最终选中传输"日志：现在 `Selected local TURN transport:` 打印为空 | 我们自己的日志缺陷 | `ice_transport.cpp` 约 645 行 | 无 |
| 0.2 | UPnP 映射结果日志：是否成功、外部端口、IGD 名称、失败原因 | 属性已存在（[ice_agent.cpp:427-L432](../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp#L427-L432)），仅补日志 | `ice_agent.cpp` | 无 |
| 0.3 | 候选清单日志：接口名、是否虚拟网卡、是否有全局 IPv6 | 我们日志里已能看出 `2.0.0.1`、`172.18.68.x` 污染 | `ice_agent.cpp` | 无 |
| 0.4 | 打洞时间线：开始打洞 → 首次成功 check → 提名 → 选中 / 升级 | 上游 `e758ebb` 的统计口径 | `ice_agent.cpp` | 无 |

**验收**：一份诊断包里能直接回答"这次为什么没直连"。

**进度（2026-12-23）**：0.1–0.4 已实现，**纯日志、无行为变更**：

- 0.1 `Selected local TURN transport` 在有值/直连时分别输出（`ice_transport.cpp::OnNewSelectedPair`）；
- 0.2/0.3 `gathering candidate` 逐条输出 type/transport/address/base —— `address` 与 `base` 不同即说明经过一次地址映射（UPnP 或 NAT），虚拟网卡与 IPv6 也可直接看出；
- 0.4 `ICE READY: punch_advertise=... punch_remote_supported=... relay_ready_ms=...`（`ice_agent.cpp::OnNiceStateChanged`）；
- 同时把 `Selected ICE addresses` 从 DEBUG 提为 INFO，并补 `base` 地址，便于判断对端看到的映射结果。

**注意**：改动位于 `minirtc` 子模块内，提交时需要先在子模块内提交，再在主仓库更新子模块指针。

## 2. 阶段 1：提升直连率（每项独立开关）

| # | 改法 | 参考项目（具体出处） | 做法要点 | 风险 |
|---|---|---|---|---|
| 1.1 | 多 STUN 视点 | RustDesk 多视点 rendezvous 思路（[rendezvous_mediator.rs:316](../.work/oss/rustdesk/src/rendezvous_mediator.rs#L316) `test_nat_type`、[:170-L171](../.work/oss/rustdesk/src/rendezvous_mediator.rs#L170-L171) v4/v6 顺序）；frp `nathole discover` 的"先探测再决定"思路 | 先做**STUN 端点轮换 + 失败重试**（低风险）；再评估"自建 STUN 收集后作为 trickle 候选注入"（属自研，需单独评审） | 低（只是多加候选） |
| 1.2 | 打开 ICE-TCP 候选 | RustDesk UDP punch + TCP punch 双路（[rendezvous_mediator.rs:139](../.work/oss/rustdesk/src/rendezvous_mediator.rs#L139)） | 把 [ice_agent.cpp:373](../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp#L373) 的 `ice-tcp` 改为可配置 | 低（TURN/TCP 兜底，不用就闲置） |
| 1.3 | 全局 IPv6 候选 | RustDesk v4 优先、v6 兜底（[rendezvous_mediator.rs:170-L171](../.work/oss/rustdesk/src/rendezvous_mediator.rs#L170-L171)） | 先确认是系统未启用还是 libnice 只注册了链路本地 | 低 |
| 1.4 | UPnP 有效性验证与修复 | Sunshine 独立 UPnP 实现（`src/upnp.cpp`，412 行）；我们已接 libnice 属性 | 先验证 libnice UPnP 在常见路由器上是否真能映射；不行再考虑移植 Sunshine 的 IGD/NAT-PMP 实现 | 低（映射失败自动跳过） |
| 1.5 | 候选过滤（虚拟网卡） | **无直接参考项目** | 先观测（0.3）；之后只做**降优先级**，不做剔除——避免把"唯一能通的虚拟网卡路径"删掉 | 中（须保守） |
| 1.6 | relay → direct 后台升级 | frp XTCP 官方语义："打通后流量不再经过 frps"；上游 `e758ebb` 已有统计口径 | 先中继起画面，后台继续打洞，成功后切直连并释放中继 | 中（切流时机需设计） |

**1.6 的安全做法**（重点，决定会不会"改坏"）：
- 只在"当前帧已解码、无输入积压"的窗口切换；
- 切换前先在新路径请求关键帧，拿到关键帧再切，避免黑屏；
- 切换失败自动回退到中继，并记一次失败计数，连续失败 N 次本会话不再尝试。

**验收**：同一对端连续 20 次连接，记录直连成功率、升级成功率、升级耗时；与改动前对比。

## 3. 阶段 2：中继体验改善（服务端为主）

| # | 改法 | 参考 | 落点 | 风险 |
|---|---|---|---|---|
| 2.1 | 中继会话按档位给 `min bitrate`（现 300 kbps 等于允许糊到底） | RustDesk 码率比例 + fps 地板（[video_qos.rs:21-L22](../.work/oss/rustdesk/src/server/video_qos.rs#L21-L22)） | [congestion_control.cpp](../desktop/deps/submodules/minirtc/src/qos/congestion_control.cpp) | 低 |
| 2.2 | 中继下钳制 60fps | 已在 ISSUES 行动清单 | 会话参数 | 低 |
| 2.3 | 修 BWE 低估（`drain_large_queues` 关闭、delay 虚高） | 我们自己的日志：`Estimated available bandwidth 240 kbps` | pacer + BWE | 中 |
| 2.4 | coturn 参数与内核缓冲 | coturn 官方 manpage：`total-quota` / `relay-threads` / `--relay-port` 共享 socket / `--udp-recvmmsg` | 服务端 `/etc/turnserver.conf` + sysctl | 低（配置可回滚） |
| 2.5 | 第二节点 + 就近选择 | ZeroTier moon（私有根/中继固定端点）思路；RustDesk 多 `relay-servers` | 运维 | 需预算 |
| 2.6 | 443/TCP + QUIC 兜底 | frp 单端口复用思路 | 运维 | 低 |

**验收**：单路 1080p 中继下的码率稳定度、卡顿次数；并发路数上限；中继占用时长（升级后应显著下降）。

## 4. 阶段 3：游戏档前置（可选，先不做）

- 编码器补 `vbvBufferSize = bitrate / fps`、开 intra refresh —— 参考 Sunshine（[nvenc_base.cpp:260-L280](../.work/oss/Sunshine/src/nvenc/nvenc_base.cpp#L260-L280)、[:329-L336](../.work/oss/Sunshine/src/nvenc/nvenc_base.cpp#L329-L336)）；
- 相对鼠标与全屏收尾 —— 参考 ODESK-PLAN M3/M4（上游提交）。

## 5. 顺序与依赖

```
阶段0（观测） → 1.4 UPnP 验证 → 1.2 ICE-TCP → 1.3 IPv6 → 1.1 多 STUN
                                   ↘ 1.6 relay→direct 升级（依赖 0.4 时间线）
阶段2 可与阶段1并行：2.1/2.2/2.3 在客户端，2.4 在服务端
```

理由：UPnP 与 ICE-TCP 都是"多给一条路"，不改现有选择逻辑，先做最安全；`relay→direct` 收益最大但涉及切流，放在观测与前面几项验证之后。

## 6. 风险控制（防"改坏"）

1. **只增不减**：新增候选/路径默认全部参与，但**不删除**任何现有候选；过滤类改动只降优先级。
2. **每项一个开关**，默认关闭，灰度开启；开关关闭时代码路径与现在完全一致。
3. **固定 A/B 场景**：同一对端、同一时段、同一操作脚本（静止 / 拖动 / 播视频 / 传 10MB 文件）。
4. **回滚成本为零**：服务端参数有备份文件；客户端开关走配置。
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
