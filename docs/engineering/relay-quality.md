# 中继画质与带宽

[3 Mbps 参数](#relay-settings) · [真机结果](#relay-results) · [采样命令](#relay-sample) · [直连计划](network.md) · [当前排期](../ODESK-ISSUES.md)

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
