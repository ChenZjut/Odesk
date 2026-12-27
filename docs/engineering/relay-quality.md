# 中继画质与带宽

[3 Mbps 参数](#relay-settings) · [跨编码验证](#relay-codecs) · [真机结果](#relay-results) · [采样命令](#relay-sample) · [直连计划](network.md) · [当前排期](../ODESK-ISSUES.md)

本文记录 0.4.x 的中继实现与对照条件。[1.0 的资源调度与扩容](odesk-rtc.md#scale)以实测效果选型。2.2 Mbps 共享预算、30 fps 上限和现有码率表仅用于复现特定测试组。重构前先看[预算如何逐层生效](#relay-model)。

> 12 月 24 日已从临时 10 Mbps 环境回到 3 Mbps，下载与中继共用出口。按[版本分界](../testing/history.md#版本和工作区的分界)选择参数，按 [ECS 测试方案](../testing/ecs.md)采样。§0–8 记录当时的假设与处理过程。

## 0. 12 月 23 日早期样本和假设（后续证据见 §10、11）

1. **是带宽不足，但瓶颈是「目标高于出口」，不是「出口太小要扩十倍」**。
   ECS 公网带宽为 **3 Mbps 固定带宽**（控制台确认，按固定带宽计费），而编码目标是
   4.33 Mbps——目标天然高于出口。`eth0 tx` 能测到 7 Mbps，是因为**超限部分在公网网关
   被丢弃、网卡仍计数**：播视频那轮 78 个有效秒里平均 2.14 Mbps、14 秒超过 3.5 Mbps、
   峰值 7 Mbps，意味着高峰时近一半流量没送到。
   → 处置见 §5.5（方案 A：目标与突发压到出口以内，免费）或扩容到 8 Mbps（方案 B）。
2. **根因是低速随机丢包被误判为拥塞**。链路 RTT 仅 12–13 ms、无排队、无抖动，却在
   1.68 Mbps 下持续丢包（5 秒 164 个 RTX 补包）。带宽估计是 loss-based 的，看到丢包就降码率，
   一路降到中继下限 1.2 Mbps 再也不上来。
3. **卡顿的另一半是关键帧恢复太慢**。`fir_response_avg_ms=837`、`fir_suppressed=156`——
   丢了关键帧要近 1 秒才补回来，期间画面停在旧帧。
4. **1.2 Mbps 下限 + 1080p 只能换来 15 fps**（`quality frame rate: 15 fps at 1216730 bps`），
   每帧约 10 KB，文字必然糊。这是"糊"的直接来源，但它是结果不是原因。
5. 下一条验证只差一项：**被控 → ECS 的上行丢包率**（主控侧、出口侧、服务器网卡丢包均已排除）。

## 1. 分支与已落地改动

分支：`chore/net-observability`（2026-12-24 fast-forward 合并进 `main`，随 0.4.2 发布）。

| 提交 | 内容 |
|---|---|
| `ca6825e` | 补充 ICE 直连诊断日志 |
| `123b95c` | 诊断包记录网卡地址清单与全局 IPv6 状态 |
| `b9133c3` | 修复 `std::atomic<bool>` 无法被 fmt 格式化导致的编译失败 |
| `3dfe5a4` | **R1** 中继画质三项修复（下限切换、协商日志、relay 就绪耗时相对化） |
| `4139ec0` | **R2** 中继下限生效修正 + BWE 分量日志 + `drain_large_queues` 开关 + 中继帧率上限 30 |
| `8f1faf6` | **R3** NAT 类型判定与「打洞未武装」原因日志 |
| `369b9e9` | 便携版提示同机安装版宿主，避免产生第二个设备号 |
| `bce3cc3` | **R4** 中继静态画面降帧至 10 fps（`MINIRTC_RELAY_STATIC_FPS`，0 关闭） |
| `a3b7e0f` | **临时 CI 改动**：分支 push 触发构建且只编译 Windows |
| `fb994e6` | 修复 `SetMinMaxBitrate` 传入 `optional<DataRate>` 的编译错误 |

### 1.1 已回滚项

`a3b7e0f` 是影子包验证用的**临时改动**，合并 main 前已在 `fc974ec` 全部回滚：

1. `.github/workflows/desktop-build.yml` 中 `push.branches` 的 `chore/net-observability`（已删）
2. `build-linux` 任务的 `if:` 条件（已删）
3. `build-macos` 任务的 `if:` 条件（已删）
4. `workflow_dispatch` 的 `windows_only` 输入（一并删除，避免后续误用）

### 1.2 关键修正记录

R1 曾把「中继下限 1.2 Mbps」写在 `SetRelayPath()` 里，实际**从未生效**——随后
`ResetConstraints()` → `SetBitrates()` 用 300 kbps 覆盖；路由切换分支的调用还被包在
`if (initial_constraints_)` 里。R2 改为写入约束集（`min_target_rate_` + `ClampConstraints()`），
并在 `Relay QoS:` 日志中输出 `min_bps` 以便核对。影子包实测已确认 `min_bps=1200000`。

## 2. 拓扑与服务器配置（实测）

| 角色 | 机器 | 备注 |
|---|---|---|
| 主控 | i5-9300H + GTX 1650（笔记本） | 客户端，开发机亦可作主控 |
| 被控 | i7-14700 + UHD 770 | 装有深信服 aTrust，CGNAT（100.82.x） |
| 中继/信令 | 阿里云 ECS `121.40.139.130` | **2 核**，8 天 uptime，load 0.08–0.33 |

中继配置（`/etc/turnserver.conf`，实测）：

```
listening-port=3478
listening-ip=172.26.44.16
relay-ip=172.26.44.16
external-ip=121.40.139.130/172.26.44.16
min-port=50000
max-port=60000
max-bps=3000000          # 当时配置，单位 B/s，约合 24 Mbps。后续调整见 §8
```

服务端下发（`/etc/odesk/server.env` 键名）：`EXTERNAL_IP`、`COTURN_PUBLIC_HOST=121.40.139.130`、
`COTURN_PORT=3478`、`COTURN_CREDENTIAL_TTL_SECONDS=3600`。
（该文件另含 TURN 共享密钥与管理员凭据，勿外传、勿写入仓库。）

同机服务：`odesk-server`（9099 信令）、`odesk-business`（127.0.0.1:8081）、`wol-center`、`turnserver`。
**443 端口当前空闲**（下载站已迁 OSS+CDN，仅 PCP 监控占 44321/44322），
将来做 443 兜底通道无端口冲突。

## 3. 实测数据（2026-12-23）

### 3.1 采样方法

- 出口吞吐：ECS 上读 `/sys/class/net/eth0/statistics/tx_bytes`，1 秒与 100 ms 两种粒度
- 包级：`tcpdump -i eth0 -nn -q 'udp portrange 50000-60000'`
- UDP 计数器：`/proc/net/snmp` 的 `Udp:` 行增量
- 网卡丢包：`/sys/class/net/eth0/statistics/{rx,tx}_{dropped,errors}`
- 路径质量：主控 `ping -n 60 -l 1400 121.40.139.130`

### 3.2 数据

| 项 | 结果 |
|---|---|
| 出口 1 秒粒度（45 s） | tx p50=0.03 / p90=1.24 / p99=1.66 / **max=1.68 Mbps** |
| 出口 100 ms 粒度（30 s，n=260） | p50=0.00 / p90=0.17 / p99=0.69 / **max=0.98 Mbps** |
| ≥2.8 Mbps 的秒数 | **0** |
| 主控→中继 ping（1400B ×60） | **0% 丢包**，min 7 / avg 8 / max 23 ms |
| 主控→中继 ping（32B ×20） | 0% 丢包，min 7 / avg 7 / max 10 ms |
| 应用层 RTT | 12–13 ms |
| eth0 rx/tx dropped / errors | 全为 **0** |
| UDP `SndbufErrors` | 累积 10614283（历史值）；无流量 20 秒增量 **0** |
| 55 秒全 UDP 抓包（空闲期） | 仅 21 个包（其中 10 个来自阿里云内部 100.100.2.136） |
| 视频播放（78 个有效秒） | avg **2.14 Mbps**，>3.5 Mbps 有 14 秒，>5 Mbps 2 秒，**max 7 Mbps**（eth0 tx，含被网关丢弃部分） |
| turnserver UDP socket | 7 个，含 relay 端口 52834 |
| ECS 公网带宽（控制台） | **3 Mbps 固定带宽**，按固定带宽计费 |
| 会话在、静态时 | 出口 ≈0.02–0.14 Mbps |

### 3.3 判读

- 45 秒那轮（15:55 会话，主控本机）确实有媒体：1 秒粒度峰值 1.68 Mbps。
- 100 ms 粒度峰值仅 0.98 Mbps → **不存在能撞 3.5 Mbps 令牌桶的大突发**，
  "pacer 2.5 倍突发撞出口"的假设**被数据否定**。
- 静态时出口 ≈0.02 Mbps → R4（静态降帧）生效，静态几乎不占带宽。
- 主控侧路径 0 丢包 → 丢包不在「ECS → 主控」这一段。

## 4. 根因分析

### 4.1 日志证据（被控侧诊断包 `20261223-152840`）

```
Relay QoS: min_bps=1200000 probe_duration_ms=100 ...        # R1/R2 生效
Relay frame-rate cap active: max_fps=30                     # R2 生效
Pacer queues: drain_large_queues=false bounded_video_queue=true
ICE NAT verdict: mapping=destination-dependent srflx_port=4465 prflx_port=4467 stun_endpoints=1 samples=1
ICE punch ... event=not-armed reason=mapping-samples        # 打洞从未启动
ICE READY: ready_elapsed_ms=431 / 1179
Quick Sync H.265 quality frame rate: 15 fps for 1920x1080 at 1216730 bps (ceiling 60 fps)
Quick Sync H.265 frame rate: 15 -> 24 fps (target=3743762 bps) -> 15 fps (target=1672366 bps)
```

主控侧（15:55 会话，H.264）：

```
Selected ICE path: local=relay/udp remote=relay/udp
BWE Setting start bitrate to: 2500 kbps
Video recovery degraded: rtt_ms=12 ... accepted_rtx_packets=164 fir_suppressed=156
Delayed recovery keyframe: first_fir_age_ms=1197   fir_response_avg_ms=837
Use video decoder [NVDEC (H.264)] for [Display1]
```

### 4.2 因果链

1. ECS 公网带宽 **3 Mbps 固定带宽**，而编码目标 4.33 Mbps、pacer 突发倍数 2.5；
   目标与突发都高于出口，超出部分在**公网网关被直接丢弃**（网卡 tx 仍计数，所以
   `eth0` 看到 7 Mbps 时最高近一半没送到）。接收端看不到拥塞，只看到丢包。
2. 接收端缺包 → NACK/RTX（5 秒 164 个），部分能补回。
3. 若丢的是关键帧 → 发 FIR；FIR 被抑制 156 次，实际响应耗时 837–1197 ms，此间画面停在旧帧 → **卡**。
4. loss-based 带宽估计把丢包当拥塞 → 码率降到中继下限 1.2 Mbps。
5. 1.2 Mbps 跑 1080p → 编码器把帧率压到 15 fps，每帧约 10 KB → **糊**。
6. 因为丢包与速率无关，降速并不能消除丢包 → BWE 永远停在 1.2 Mbps，画质无法恢复。

### 4.3 尚未定位的一环

丢包具体发生在哪一段，目前只剩一种可能：**被控 → ECS 的上行**。

- 主控 → ECS：已验证 0% 丢包
- ECS 网卡：dropped / errors 全 0
- ECS → 主控（下行）：包含在出口吞吐验证中，未超限

验证方法（需被控机可操作时执行）：

```powershell
ping -n 60 -l 1400 121.40.139.130
```

有丢包 → 被控上行链路问题；0 丢包 → 中间设备（深信服 aTrust 等）对 UDP 大包有区别策略。

## 5. 早期方案与验证设计（已实施部分以 §8、10、11 为准）

> 原则：每项独立开关、独立可观测、独立可回滚；参数集中配置，禁止散落魔法数；
> 先写验收场景再写代码，用 netem 注入而非真机试运气。

### 5.1 关键帧恢复（收益最大，风险中）

现状：只有时间阈值（`transport/channel/rtp_video_receiver.cpp:1008-1013` 的
`GetFrameRecoveryTiming()`），抑制计数在同文件 1068 行；抑制过度导致 837 ms 恢复。

设计要点：

1. **三级恢复通道**：NACK/RTX（RFC 4585）→ 参考帧失效（借鉴 Sunshine
   `invalidate_ref_frames`）→ FIR/PLI 完整 IDR（RFC 5104 / RFC 4585）。
2. **状态机取代阈值**：`UNKNOWN → WAIT_RTX → REF_INVALIDATE_REQUESTED → FIR_REQUESTED
   → 连续失败 n 次升级为链路降级事件`。
3. **抑制必须有上限**：token bucket（每 RTT 允许一个请求），但保证 `hard_deadline`
   到达时一定发得出去；现状是抑制吞掉了绝大部分请求。
4. **两端确认**：编码端需返回"实际做了什么"（IDR / 失效参考帧 / 忽略），
   接收端据此判断恢复是否生效——837 ms 里有相当部分来自"请求发出但不知对面是否执行"。
5. **可观测**：每次恢复记录 `cause / level / latency / result`，新增 P95 恢复时延指标。

验收：netem 注入 1% 与 3% 随机丢包 + 20 ms RTT，关键帧恢复 **P95 ≤ 200 ms**（当前 837 ms）。

风险：跨接收端 + 编码端 + 协商，需两端同步升级。

### 5.2 丢包归因（风险最高，改 BWE 核心）

现状：`qos/loss_based_bwe_v2.h:124` `bound_best_candidate = true`，对应
`qos/loss_based_bwe_v2.cc:240-245`，注释写明 *"If network is lossy, cap the best estimate
by the instant upper bound"*——**上游取向是"有丢包就压上限"，与我们的需求相反**。

设计要点（用信号交叉，不用固定阈值）：

每个 observation window 记录 `(acked_rate, loss_fraction, one_way_delay_gradient)`，
连续 K 个窗口（默认 3）确认后归因：

| 现象 | 归因 | 动作 |
|---|---|---|
| loss↑ 且 owd_gradient > 阈值 | 拥塞丢包 | 正常降码率（保持现有行为） |
| loss↑ 但 owd_gradient ≈ 0 | 随机丢包 | 只抑制增长，不降码率 |
| loss↓ 且 owd_gradient ≈ 0 | 恢复 | 走探测升速 |
| loss↑ 且 acked_rate 已到上限 | 出口瓶颈 | 保持，不做惩罚 |

`one_way_delay_gradient` 已由 `delay_based_bwe` 计算，无需引入新算法，只需交叉复用。

必备防护：

1. 开关默认关闭，灰度开启，异常时回落到现有 loss-based 行为。
2. 保险丝：累计丢包率 > 20% 且持续 30 秒 → 强制降，防止归因错误导致过发。
3. 确认探测在 loss-limited 状态下仍能周期进行，不被永久压制。

验收（两套场景都要过）：

- 2% 随机丢包、无延迟变化 → BWE 不低于链路容量 70%
- 100 ms 缓冲膨胀 → 必须正常降速（防"改坏"的保险，比第一套更重要）

### 5.3 编码格式统一（风险最低）

现象：安装版起手 H.264、便携版 H.265（同源问题见 `ODESK-ISSUES.md` §36 双设备号）。
协商逻辑本身 H.265 优先（`src/transport/ice_transport.cpp:1844-1850`），差异来自
**两个实例各自持久化的配置**（此点为推断，验证方式为对比两个版本的配置目录）。

设计要点：

1. **决策链唯一**：硬件能力探测 → 候选列表（H.265 优先）→ 协商；配置只有三态
   `auto` / `force_h264` / `force_h265`，不存在隐式历史偏好。
2. **配置作用域改为机器级**：codec 偏好同一台机器上的安装版/便携版共享。
3. **schema 迁移幂等**：读到旧版显式 codec 字段时，若用户从未在 UI 手动改过则重置为
   `auto`，改过则保留。
4. **可观测**：协商日志增加"决策来源"（探测 / 配置 / 迁移重置）。

验收：同机两实例协商结果一致率 100%；H.265 可用时默认选中 H.265。

### 5.4 通用约束

1. 每项独立功能开关，默认关闭或保持现有行为。
2. 每项独立指标进诊断包，不靠猜。
3. 每项先有 netem 验收场景，再有代码。
4. 参数集中在配置结构体 + 文档，禁止散落魔法数。

### 5.5 中继出口固定带宽适配（方案 A，已实现）

实测 ECS 为 **3 Mbps 固定带宽**，公网网关对超出部分**直接丢弃而不是排队**，因此
「目标低于出口」比「出口更大」更关键：

1. **pacer 突发倍数**：中继路径由 2.5 降为 **1.2**（`qos/congestion_control.cpp`
   `kRelayPaceMultiplier`）。1.2 Mbps 的下限目标 × 2.5 = 3 Mbps，正好压在限速线上。
2. **编码目标上限**　原生中继的 `RelayTargetBitrateCap()` 默认 2.6 Mbps，限制 FEC 分配后的每路视频。`MINIRTC_RELAY_MAX_BPS` 可覆盖，设 `0` 关闭。若网络估计为 2.6 Mbps，原生 pacing 乘 1.2 即 3.12 Mbps，已超过 3 Mbps。
3. **日志**　`Relay caps active` 提供 `max_fps`、`max_bps` 与 `network_bps`。最后一项为可选的单连接网络目标上限，0 表示未启用。

3 Mbps 实验与回退步骤见[问题库](../ODESK-ISSUES.md#当前排期与验收)。

验收：播视频 60 秒，ECS 侧 `tx` 峰值 ≤ 3.2 Mbps，主控侧 `fraction_loss` < 1%。

若仍不够，走方案 B：带宽升到 8 Mbps 后可放开 4.33 Mbps 目标。

### 5.6 编码器抖动与 R4 自锁（2026-12-24，已实现）

扩容到 10 Mbps 后实测仍未改善，诊断包 `20261224-094416` 给出两个叠加缺陷：

**缺陷 1：编码器切换的退避失效**

```
09:38:11 / 09:38:24 / 09:38:30 / 09:38:36 / 09:39:54 / 09:43:05
Using capture-adapter encoder [Quick Sync (H.265)]      ← 6 分钟内 8 次重建
```

`SelectSource` 在切回默认编码器时先 `observed_device_.Reset()` 再调用
`RestoreDefault()`，而后者内部的 `ScheduleCaptureRetry()` 依赖 `observed_device_`
判断适配器类型——设备已被清空，函数直接 return，10→60 秒的指数退避从未生效。
结果编码器每 6–13 秒重建一次，每次 `ForceIdr()`，形成周期性码率尖峰与丢包。

修复（`windows_capture_encoder.cpp`）：

1. 调换顺序：先 `RestoreDefault()`，再 `observed_device_.Reset()`；
2. 增加抖动保护：60 秒内切换超过 3 次即锁定默认编码器 5 分钟并打印 `WARN`。

**缺陷 2：R4 把 ALR 误判为「画面静止」，形成 10 fps 自锁**

```
target_bps ≈ 854544 ~ 1299337
Quick Sync H.265 quality frame rate: 15 fps for 1920x1080 at 1000000 bps
Quick Sync H.265 quality frame rate: 24 fps for  960x540 at  854544 bps
Freeze resolution for static content × 16 / Leave static-content × 8（播视频期间）
```

`static_content_candidate = static_alr || idle_detail`，其中 `static_alr` 来自带宽
估计的应用受限状态。低码率 → ALR 常驻 → 判为静止 → R4 把帧率压到 10 → 流量更小
→ 更 ALR，闭环锁死，永远回不到 30 fps。

修复（`ice_transport_controller.cpp`）加两道门槛：

1. 码率充足（`media_bps >= 1.5 Mbps`）才允许压帧——低码率说明是带宽问题而非内容静止；
2. `static_content_candidate` 连续保持 3 秒以上才生效，避免 1 秒内反复进出。

**同时放宽中继目标上限**：默认 2.6 Mbps → 6.5 Mbps（适配 10 Mbps 出口，
pacer 1.2 倍峰值约 7.8 Mbps，给关键帧突发留余量）。（注：该环境变量在 12-24 实测
未进入进程，仍打印 `max_bps=2600000`，故当时改为调整默认值，不再依赖环境变量。）
**12-24 晚出口回退 3 Mbps 后，默认值已改回 2.6 Mbps**（`bitrate_limits.h` 的
`kRelayDefaultTargetBitrateBps`）；10 Mbps 出口的部署用
`MINIRTC_RELAY_MAX_BPS=6500000` 覆盖。

验收：6 分钟内 `Using capture-adapter encoder` ≤ 2 次；帧率回到 25–30；
`target_bps` 能随内容升到 2 Mbps 以上。

## 6. 参考资料与出处

本机可验证：

- Sunshine `src/video.h:537-553`（`request_idr_frame` / `invalidate_ref_frames`）、
  `src/video.cpp:579-621`（NVENC `force_idr`）、`src/video.cpp:422-430`（编码特性配置）
  —— 位于 `.work/oss/Sunshine`（该目录在 `.gitignore` 内，可重新克隆）
- 本仓库 minirtc：`rtp_video_receiver.cpp:1008-1013`、`loss_based_bwe_v2.h:124`、
  `loss_based_bwe_v2.cc:240-245`、`ice_transport.cpp:1844-1850`

协议标准：RFC 4585（PLI/RTPFB）、RFC 5104（FIR/CCM）。

业界方案（**未在本机验证行号，引用前需核对**）：

- WebRTC `video/key_frame_request.cc`（关键帧请求节流，丢关键帧时立即请求）
- WebRTC `modules/congestion_controller/goog_cc/loss_based_bwe_v2.*`（按丢包持续时间区分临时丢包）
- SCReAM（`EricssonResearch/scream`，Erisson 开源，loss/delay 分离 + 最小窗口保护）

> 注：`.work/oss/minirtc` 当前为**空目录**（此前克隆失败），若要对比上游需先重新克隆。

## 7. ToDesk 对照结论（同日实测）

- 会话走 **TCP 443**：`42.194.191.45:443`（腾讯云）、`123.156.165.48:443`（浙江电信），
  **无任何 UDP 对端** → 它没有打洞，走就近 TCP 中转。
- 静态 **5 fps**、延时 4 ms、H.264 硬编。
- 结论：它的"稳"来自「就近节点 + 静态几乎不发帧 + TCP 可靠传输」，与我们"死磕 UDP 打洞"是两条路。
- 对我们的启示：443 是保命通道（企业网/封 UDP），不是画质方案；画质主线仍是本文件的 §5。

## 8. 未解决 / 待办清单

| 项 | 状态 | 备注 |
|---|---|---|
| 关键帧恢复改造（§5.1） | 暂缓 | 编码器退避修好后关键帧频率已降，优先级下降 |
| 丢包归因（§5.2） | **可不做** | R4 关闭后 UDP 零丢包、BWE 能爬到上限，「随机丢包误导 BWE」前提已不成立 |
| 编码统一（§5.3） | 待实施 | 安装版起手 H.264 / 便携版 H.265，属配置分裂 |
| 回滚临时 CI 改动（§1.1） | **已完成** | `fc974ec`，随 0.4.2 进 main |
| 重新克隆 `.work/oss/minirtc` | 待办 | 上游对比用 |
| 方案 A（中继压目标 + pacer 突发） | 历史测试 | §10 为临时 10 Mbps 环境，§11 为返回 3 Mbps 后的参数 |
| coturn `max-bps` 放开 | **已完成** | 12-24 改为 `0`（不限），备份 `turnserver.conf.bak-20261224` |
| 带宽扩容 | **10 Mbps 为临时，12-24 晚已回退 3 Mbps** | 见 §11 |
| 中继编码目标上限 | **2.6 Mbps（3 Mbps 出口）** | `kRelayDefaultTargetBitrateBps`；10 Mbps 用 `MINIRTC_RELAY_MAX_BPS=6500000` |
| 重连后保留中继带宽估计 | **已实现** | 按对端缓存上次中继目标码率（TTL 45 分钟）+ 中继→中继重建沿用当前估计，见 §11 |
| 中继路径采集帧率钳制 | **已实现** | 控制器走中继时采集目标帧率 ≤ 30 fps，见 §11 |
| R4 中继静态降帧 | **已默认关闭** | ALR 判据自锁，见 §10 |
| 第二节点 / 443 兜底 | 暂不做 | 用户已决定本轮不做 |
| 双实例与周期性断连（ISSUES §36、§41） | **待分别验证** | 已补启动接管和信令空闲恢复，需在同一设备号上对齐两端与服务端日志 |

<a id="relay-sample"></a>

## 9. 复现命令

采样出口吞吐（ECS，1 秒粒度）：

```bash
IF=eth0
for i in $(seq 1 45); do
  a=$(cat /sys/class/net/$IF/statistics/tx_bytes); sleep 1
  b=$(cat /sys/class/net/$IF/statistics/tx_bytes)
  awk -v a=$a -v b=$b 'BEGIN{printf "%.2f\n",(b-a)*8/1e6}'
done | sort -n | awk '{v[NR]=$1} END{printf "p50=%s p99=%s max=%s\n", v[int(NR/2)], v[int(NR*0.99)], v[NR]}'
```

包级确认是否真有媒体：

```bash
timeout 25 tcpdump -i eth0 -nn -q 'udp portrange 50000-60000' > /tmp/pk.txt 2>&1
tail -2 /tmp/pk.txt
```

UDP 错误增量（判断服务器是否在丢包）：

```bash
u1=$(grep -A1 "^Udp:" /proc/net/snmp | tail -1); sleep 20
u2=$(grep -A1 "^Udp:" /proc/net/snmp | tail -1)
echo "$u1 $u2" | awk '{printf "In=%d NoPorts=%d InErr=%d Out=%d RcvbufErr=%d SndbufErr=%d\n",$7-$1,$8-$2,$9-$3,$10-$4,$11-$5,$12-$6}'
```

路径质量（主控）：

```powershell
ping -n 60 -l 1400 121.40.139.130
```

当前复核时记录构建标签、环境变量与实际选路。

- 0.4.3 核对 30 fps 中继上限和单路 2.6 Mbps 媒体目标上限。默认关闭 R4。
- 测试版核对 `Relay caps active`、`Native relay share`、`Web relay share` 和 `Relay QoS`。分别记录网络预算、连接份额、视频目标及实收速率。
- ICE 按 `ready_elapsed_ms`、`direct_recheck` 和 `event=not-armed reason=mapping-samples` 区分各阶段。

<a id="relay-results"></a>

## 10. 2026-12-24 真机验证结论

`29c2b21` 记录了 `7e32113`、`bf9de6d` 和 `69d6463` 的四项结果。三项有改善或达到该次目标，R4 双门槛无效。以下数据来自临时 10 Mbps 出口。

| 项 | 改动 | 验证结果 |
|---|---|---|
| 编码器退避失效 | `windows_capture_encoder.cpp` 调换 `Reset()` 与 `RestoreDefault()` 顺序 + 60 秒 3 次风暴保护 | 切换 8 次/6min → 3–4 次 |
| R4 双门槛 | `media_bps >= 1.5M` + 静止 3 秒 | 门槛用错变量（BWE 目标而非实际码率），无效 |
| R4 默认关闭 | `kRelayDefaultStaticFrameRate = 0` | 帧率 10 → **25–30 fps**，音画同步恢复 |
| 中继目标上限 | 2.6 → **6.5 Mbps** | 1080p30 @ 4.3–4.9 Mbps 稳定 |

**服务器侧实测（10 Mbps 带宽 + `max-bps=0`）**：

| 指标 | R4 关闭前 | R4 关闭后 |
|---|---|---|
| 平均出口 | 2.60 Mbps | **5.73 Mbps** |
| ≥3 Mbps 秒数 | 33 / 98 | **95 / 98** |
| 峰值 | 6 Mbps | **12 Mbps**（超 10 Mbps 出口，注意丢包风险） |
| UDP 入/出 | 零丢包 | 157618 / 157625 |

**关键结论**：

1. 6.5 Mbps 是当时的编码目标上限，观察到的稳定值为 4.3–4.9 Mbps。不能由上限推断实际占用，也不能把当时的帧率外推至 3 Mbps。
2. R4 使用应用受限信号推断静态画面，双门槛没有解除 10 fps 自锁。`69d6463` 已默认关闭，后续不要把静态 10 fps 当作通过条件。
3. 网卡侧实测峰值 12 Mbps，超过当时的 10 Mbps 出口。需要接收侧数据才能定位损失。
4. **周期性掉帧需分开归因**。历史日志出现过重新加入和 ICE 初始化。两个设备号同时在线不足以证明会话抢占，未发生重新加入时还应核对采集、编码与发送队列，见 [ISSUES §41](../archive/issues/36-44.md#issue-41)。

<a id="relay-settings"></a>

## 11. 3 Mbps 发布配置和本地共享预算

10 Mbps 实测只换来「更稳」，且 17:27–17:47 日志显示 20 分钟内整场重建 7 次，
每次 BWE 都从下限 1.2 Mbps 重爬；10 Mbps 出口下 1080p 仍需 3.19 Mbps 才有 24 fps。
下表区分 0.4.3（`6082707`、`f03f0b8`）与尚未发布的测试分支。媒体目标和网络预算分别约束编码与传输。

| 项 | 值 | 说明 |
|---|---|---|
| 中继目标上限 | **2.6 Mbps** | `bitrate_limits.h` 的 `kRelayDefaultTargetBitrateBps`，`ice_transport_controller.cpp` 的 `RelayTargetBitrateCap()` 消费；`MINIRTC_RELAY_MAX_BPS` 可覆盖 |
| 原生网络下限 | 0.4.3 为 1.2 Mbps | 本地启用共享预算时取 300 kbps 与当前上限中的较小值。关闭共享预算时恢复旧下限。详见 [SetRelayPath](../../desktop/deps/submodules/minirtc/src/qos/congestion_control.cpp) |
| 中继起步 | 默认 1.5 Mbps | 命中缓存时受当前预算与上下限约束。[缓存逻辑](../../desktop/deps/submodules/minirtc/src/transport/ice_transport_controller.cpp) 中的恢复下限也随预算开关变化 |
| pacer 倍数 | 1.2 | 原生常规发送速率按网络估计乘倍数，另有音频预留和探测，无法从单路媒体上限推算整机峰值 |
| 采集帧率 | ≤ 30 fps（仅中继） | `SessionDeviceManager::UpdateInteractions`：控制器走中继时采集目标帧率钳到 30，与编码上限一致，避免 60 fps 采样后一半帧被准入丢弃 |
| 重连保留带宽估计 | 已实现 | ① 会话销毁时缓存该对端最近一次中继目标码率（TTL 45 分钟），下次建连作 `starting_bitrates_.relay_bps`；② 同一会话内中继→中继选路重建沿用当前估计，不退回起步值（对齐 WebRTC ICE restart 保留 BWE） |

明确不做：把编码器媒体码率硬 clamp 到 1.2 Mbps（会超出传输预算约 22%，加重
`Video admission blocked`）；抬高中继下限。

测试分支的 Odesk 桌面构建默认 `MINIRTC_RELAY_NETWORK_BPS=2200000`，按进程内的活跃中继连接分摊。单台 TURN 服务器的信令进程可配置 `ODESK_RELAY_POOL_BPS=2200000` 协调多个宿主。建议值无法保证整机流量或 1080p 帧率，按 [A～E 分组](../testing/ecs.md#单台-3-mbps-服务器的验证顺序) 检查实际收包、发送队列与服务器出站。回到旧策略时将网络预算和像素开关显式设为 0，再重启发送端。6.5 Mbps 仅适用于曾经的 10 Mbps 测试组。

下载站也在这台 3 Mbps 主机时，可先用 2 Mbps 做[同机出网对照](../testing/ecs.md#下载站与中继共用出口)。各登录连接的份额独立维护，撤销一条不会擦除另一条。下载站每笔 12 KiB/s、最多两笔的配置需要单独启用，当前没有线上压测结果。

<a id="relay-codecs"></a>

## 12. 12 月 25 日中继复盘与跨编码验证

**本次证据**　Windows 正式版控制 Windows #84，UDP 中继，Quick Sync H.265 编码、NVDEC 解码。画质优先截图为 1080p 9 fps。帧率优先请求 30 fps，采集和编码曾同时达到 27 fps，分辨率从 1056×594 降到 928×522。首次切回画质优先仅停留 1.09 秒。[面板](../../desktop/apps/desktop/src/gui/runtime/received_video_stats.h#L27)立即更新尺寸，帧率按至少一秒的窗口统计，缺少连续解码数据确认稳态。13:40:52 信令 1006 对应主动切换 VPN，换网前已有 198 次发送队列拦截。换网后信令约 2.48 秒恢复，新中继就绪后约 13.46 秒回到 1080p，两项独立计时。

### 先核对每路实际可用帧率

1. **原生中继的放行和升档基准可能不同。** [帧率优先](../../desktop/deps/submodules/minirtc/src/media/resolution_adapter/resolution_adapter.cpp#L192)返回请求帧率。[入口](../../desktop/deps/submodules/minirtc/src/transport/ice_transport_controller.cpp#L1052)局部限制为中继上限，[升降档](../../desktop/deps/submodules/minirtc/src/transport/ice_transport_controller.cpp#L1718)重新读取未限速的目标。若请求 60、放行 30，[升分辨率要求](../../desktop/deps/submodules/minirtc/src/media/resolution_adapter/video_adaptation_policy.h#L65)可能仍为 55 fps，按 30 计算应为 28 fps。采集受限保护能抑制部分降档，升档仍可能等不到足够帧。此次帧率优先实际请求为 30，不能用这个风险解释 27 fps 当次降档。低帧条件看最近三个窗口中至少两个低于门槛，需要补齐历史窗口。
2. **多控制端共用采集。** [采集端](../../desktop/apps/desktop/src/gui/features/devices/session_device_manager.cpp#L976)先取最高需求，再因任一中继连接把整体压到 30。对照 [CrossDesk 9146728](https://github.com/kunkundi/crossdesk/blob/914672819053e10e35967f89292ab66713eff50b/apps/desktop/src/gui/features/devices/session_device_manager.cpp#L1082) 和 [MiniRTC 8f9e965](https://github.com/kunkundi/minirtc/blob/8f9e9651f634db18090217db4cd6aa0cd88ff17d/src/transport/ice_transport_controller.cpp#L947)，这两处中继限速是本地差异。建议先按连接算路径上限，再取各路有效需求的最大值采集，各路单独限帧。保留预览、设备过载保护和纯中继节能。
3. **建议统一同一路的持续目标。** 取用户请求、路径上限、媒体预算允许帧率和协商能力的最小值，供放行、编码器输入提示和升档判断使用。启动暂降、关键帧重试和实测低帧单列，避免把一次卡顿固化成长期上限。路径切换时重新计算并清除旧路径的评估窗口，保留用户偏好。

### 共同预算与后端差异

原生画质优先的 [1080p 码率表](../../desktop/deps/submodules/minirtc/src/media/resolution_adapter/video_bitrate.cpp#L20)在三种编码上共用。常规升到 10、12、15 fps 分别需要 1.70、2.04、2.55 Mbps 媒体预算。小差分帧允许提速，降档有滞回。日志中 1.87–2.02 Mbps 是编码目标，缺少逐秒媒体预算和放行帧率。先记录实际限制来源，暂不改表。

| 范围 | 已有行为 | 验收重点 |
|---|---|---|
| H.264 | [OpenH264](../../desktop/deps/submodules/minirtc/src/media/video/encode/openh264/openh264_encoder.cpp#L107)随偏好决定能否跳帧。[Quick Sync](../../desktop/deps/submodules/minirtc/src/media/video/encode/wmf/wmf_video_encoder.cpp#L472)的画质优先控制也覆盖 H.264 | 对照老 AMD 软件回退和 Intel 硬编，分开记录编码耗时、主动跳帧与网络拒绝，防止弱 CPU 反复降档 |
| H.265 | [高画质均衡](../../desktop/deps/submodules/minirtc/src/media/resolution_adapter/resolution_adapter.cpp#L166)有单独预算。[WMF](../../desktop/deps/submodules/minirtc/src/media/video/encode/wmf/wmf_video_encoder.cpp#L596)还按偏好设置编码节奏 | 与同一 Intel 机器 H.264 对照，再用 NVENC 区分后端影响。检查静止转滚动、恢复清晰度和关键帧峰值 |
| AV1 | [新序列启动](../../desktop/deps/submodules/minirtc/src/transport/ice_transport_controller.cpp#L2266)对均衡模式单次延迟有例外。[Web 协商](../../desktop/deps/submodules/minirtc/src/transport/web_video_limits.cpp#L113)可限制像素率 | 记录协商结果和实际编码器，分开验证硬编与可用的软件路径。检查重建首帧、持续积压、旧端协商回退 |
| Web 与原生 | [Web QoS](../../desktop/deps/submodules/minirtc/src/qos/web/web_qos_controller.cpp#L318)独立预留音频、开销并分档，浏览器还有[解码统计平滑](../../web/src/remoteSession.ts#L1847) | 同一出口预算下比实际收包、解码和交互恢复时间。按浏览器实际支持的编码记录，协商回退单记 |

### 参考实现与最小回归顺序

1. 借鉴 [WebRTC 资源限制跟踪](https://webrtc.googlesource.com/src/+/refs/heads/main/call/adaptation/resource_adaptation_processor.cc#170)和 [MiniRTC 网络线程唤醒统计](https://github.com/kunkundi/minirtc/blob/8f9e9651f634db18090217db4cd6aa0cd88ff17d/src/thread/network_thread.cpp#L124)。每路按秒汇总限制来源、实际媒体预算、采集、放行、编码、发送队列和解码，关键帧单列。区分网络拥塞、线程调度延迟、编码过载和源画面静止。只在当前限制缓解后试升一级，已有探测和回滚逻辑继续使用。
2. 参考 [RustDesk 的恢复测试](https://github.com/rustdesk/rustdesk/blob/6fe8bfa696763b3ae3f9ec5447eaf9dd97ee0af7/src/server/video_qos/tests/adaptation.rs#L30)，用固定时间序列重放滚动、限速至 1 Mbps、恢复后静止、再次滚动。每种编码先比中继请求 30 和 60，轮换三种偏好。记录首帧、恢复到基线 90% 用时、卡顿、反复降档、文字清晰度及声音连续性。仅在相同动态内容下比较帧率。
3. 参考 [BilldDesk 发送端参数](https://github.com/galaxy-s10/billd-desk/blob/ad7c2f98609ed36718029a734872a0ce91265907/src/utils/network/webRTC.ts#L147)，将请求值和实际值分列。Odesk 的远端屏幕预算由被控端执行。追加纯直连、直连与中继同时观看、中继转直连及 VPN 换网，检查中继退出后直连恢复。多宿主、下载和文件并发复用 [ECS 测试](../testing/ecs.md)。

以上是静态审查与待验证方案。保留 3 Mbps 出口、2.2 Mbps 共享网络预算和默认中继 30 fps，先对照原版，再逐项试验。若提高帧率同时导致排队、音频中断、文字可读性或直连表现恶化，回退该项。

<a id="relay-model"></a>

## 13. 1.0 设计输入，追踪一份预算

### 同一条链路上的数字不能混用

| 计量位置 | 当前实现 | 改版前要保留的观察 |
| --- | --- | --- |
| 云主机出口 | 3,000,000 bit/s 约等于 375,000 B/s。同机 Web、下载、TURN 和反向数据共用出站 | 同时采集公网出站、网卡出站和接收端有效吞吐，分别记录峰值与持续值。只限制公网出站时不把单向屏幕流入站再扣一次 |
| 服务端共享池 | [环境配置](../../server/src/signal_server.cpp#L136)默认关闭。[当前路由](../../server/src/device_db_manager/session_routes.h#L92)按中继会话计数，宿主已报告路径时优先采用。按参与设备下发[建议值](../../server/src/signal_server.cpp#L1356)，忙碌连接可跳过本轮 | 记录参与会话数、建议值、接收时间。旧端、路径未知、尚未收到建议和未启用服务端池要分开。该机制不能保证全机硬限速 |
| 发送进程 | [每个信令连接的建议](../../desktop/deps/submodules/minirtc/src/common/relay_share.h#L25)有效 15 秒，进程使用有效建议中的最小值，再与本地分摊取小。[关闭时撤销](../../desktop/deps/submodules/minirtc/src/signaling/signaling_client.cpp#L98) | 测两个登录身份、两个独立宿主进程、断开一个身份以及建议过期。多个不同服务端共用进程时额外检查建议是否相互影响 |
| 原生流 | [媒体预算](../../desktop/deps/submodules/minirtc/src/transport/ice_transport_controller.cpp#L5154)来自分配与保护开销之后，再受本地目标上限限制。[近期帧大小](../../desktop/deps/submodules/minirtc/src/transport/encoder_bitrate_adjuster.h#L149)可能让小更新提速 | 记录每路媒体预算、准入、实际编码、关键帧大小、队列拒绝和修复流量。编码器配置值不能代替实测帧率 |
| Web 流 | [Web QoS](../../desktop/deps/submodules/minirtc/src/qos/web/web_qos_controller.cpp#L318)先留音频和开销，再分帧率档。[采集准入](../../desktop/deps/submodules/minirtc/src/transport/datachannel_transport.cpp#L251)与[编码前调整](../../desktop/deps/submodules/minirtc/src/transport/datachannel_transport.cpp#L340)都存在，后者也用公共码率表 | 两端共用能力和限制原因，允许采用不同反馈来源。改公共码率表必测 Web，改原生 ICE 入队上限也要检查共享采集 |
| 接收与显示 | [Web 解码计数](../../web/src/remoteSession.ts#L1847)和[桌面统计](../../desktop/apps/desktop/src/gui/runtime/received_video_stats.h#L27)采样方式不同 | 同屏同尺寸区间再比较。缺少呈现时间戳时只报解码帧率。静止、后台暂停、编码停顿和网络无包独立记录 |

### 两个可复算的边界

**总池。** 令服务端池为 2,200,000 bit/s，活跃中继会话数为 N。N 大于零时当前建议为 `max(64000, floor(2200000 / N))`。单路、两路、四路分别为 2.20、1.10、0.55 Mbps。到 35 路时，仅按每会话一个建议值相加已经达到 2.24 Mbps。这只是公式边界，不能推断 34 路可用。实际会更早受音频、修复、双向传输、旧端和队列限制。并发验收从 1、2、4 路逐档推进。资源不足时优先限制后台任务和预览，明确提示新增会话的降级或等待原因。

**控制与文件。** [宿主为 Web 预留文件额度](../../desktop/deps/submodules/minirtc/src/qos/web/web_media_handler.cpp#L147)，网络预算 64,000 bit/s 时总文件预留 8,000 bit/s，双向同时活动时[每向约 4,000 bit/s](../../desktop/deps/submodules/minirtc/src/qos/web/web_media_handler.cpp#L281)。[浏览器上传](../../web/src/remoteSession.ts#L1319)在该额度下选择 512 B 负载，[宿主向 Web 发送](../../desktop/apps/desktop/src/gui/features/file_transfer/file_transfer_manager.cpp#L173)中继分块配置为 4096 B。按负载除以份额，两者分别相当于 1.024 秒和 8.192 秒的预算。实际调度还含消息头、[浏览器发送间隔](../../web/src/remoteSession.ts#L1273)、[宿主记账与活动到期](../../desktop/deps/submodules/minirtc/src/qos/web/web_media_handler.cpp#L570)。该换算不代表按键必然等待这些时间。

**下一轮实验。** 固定音视频内容，对照当前分块和双向按目标时间片选择分块，记录文件有效吞吐、最长无进度间隔、输入反馈 P95、音频中断和排队峰值。浏览器额度 3 秒、宿主文件活动 2.5 秒、信令建议 15 秒各有用途。分别在 2.5、3、15 秒前后暂停反馈和切换路径，验证不沿用旧额度、不积攒突发信用、额度失效后仍能取消。

### 如何决定先改哪一层

| 可重复的观察 | 下一项对照 | 暂不调整 |
| --- | --- | --- |
| 动态画面采集已低，编码基本跟上 | 固定网络，比较后端、系统权限、共享采集需求和 GPU 重置前后 | 公网码率 |
| 采集正常，发给编码器的帧很少 | 同一内容核对请求、有效目标、准入与拒绝原因，再对照 30/60 请求 | 盲目提高编码器上限 |
| 编码完成慢，网络队列健康 | 分别试硬编与软件回退，测单帧时间、CPU/GPU 和重建耗时 | 网络重传 |
| 排队上涨，首帧或切屏触发尖峰 | 记录关键帧体积、线程唤醒、文件队列和反向流量，做无文件对照 | 一次性撤掉所有拥塞保护 |
| 解码足够，呈现仍卡 | 同屏同刷新率看渲染等待、窗口拖动、垂直同步和浏览器后台状态 | 服务端扩容 |

使用[统一回放 B04、B07](baseline-review.md#replay)评估收益。以上是代码推导和实验设计，没有新增网络实测。
