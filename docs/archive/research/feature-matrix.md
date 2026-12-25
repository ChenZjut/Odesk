# 开源远控能力逐条对照（以 Odesk 现有实现为基线）

> 建立 2026-12-22
> 用途：把 RustDesk / Sunshine+Moonlight / GoDesk / BilldDesk 的能力**一条条**摊开，对照 Odesk 现状，判断"能不能直接用、怎么改造后用到我们项目里"
> 原则：**基于现有实现增量改造**，不推倒重来；每条都给落点文件
> 本表保留 12 月 22 日的竞品比较和产品提案。实现状态按[版本核对表](../../testing/history.md#版本和工作区的分界)复核。另见[路线设计](roadmap.md)。

## 图例

| 标记 | 含义 |
|---|---|
| ✅ | 我们已有 |
| 🟡 | 部分有 / 有但不完整 |
| ❌ | 没有 |
| **判断** | 直接采用 / 改造后采用 / 不采用（附理由） |

---

## 0. 一句话结论

**我们缺的不是"功能数量"，而是三件事的完成度**：

1. 网络侧（直连率、多档中继配额）——决定游戏档能不能成立；
2. 自适应决策（降档顺序与判据）——决定"糊不糊"；
3. 游戏档产品化（码率可见可控、档位推荐与提示）——决定付费意愿。

UI 层面我们已经不缺：会话内画质三档、帧率、适应策略、统计面板、多屏独立窗口、隐私屏、仅查看、双栏文件都在。

---

## 1. 域 A：连接与网络

| 能力 | 对方做法 | 我们现状 | 判断 | 落点 |
|---|---|---|---|---|
| 直连优先、中继兜底 | RustDesk 有 `Connect via relay` / `Always connect via relay` 两个显式开关：[template.rs:211-L212](https://github.com/rustdesk/rustdesk/blob/a43ac78/src/lang/template.rs#L211-L212)；GoDesk 局域网直连不经服务器 | ✅ 有"强制中继"设置项 | 直接采用（保留现有） | 设置页"网络模式" |
| 中继回退提示 | RustDesk 有 `relay-fallback-delay-tip`（直连失败多久后走中继的提示）：[template.rs:781](https://github.com/rustdesk/rustdesk/blob/a43ac78/src/lang/template.rs#L781) | 🟡 只有状态面板里的 Mode 显示 | **改造后采用**：连接后若走了中继，弹一次气泡"当前走中继，画质将自动适配" | 会话状态回调 + 控制栏提示 |
| 连接前的网络预检 | Moonlight 连接前就让用户选分辨率/帧率/码率，并给推荐值 | ❌ | **改造后采用**：连接前做一次 RTT/带宽粗测，直接推荐档位（见 §6） | 连接页 |
| IPv6 候选 | RustDesk/GoDesk 均支持 IPv6 直连 | 🟡 已有候选收集和诊断，曾有测试机无全局 IPv6 | 按网络验证 | ICE 候选收集 |
| 虚拟网卡候选过滤 | 商业产品普遍过滤 | ❌ 候选里出现 `172.18.68.x` 等虚拟网卡（问题 32） | 直接采用 | ICE 候选收集 |
| 打洞失败快速回退 | GoDesk "WebRTC 能直连就直连，打不通走自己的 TURN" | 🟡 回退慢（问题 27/32） | 改造后采用：3–5 秒快速回退 | ICE 控制器 |
| 自部署服务器 | RustDesk 完全自托管；GoDesk 一台 `godesk-server` | ✅ 有自部署 + 自建 coturn | 直接采用（保留） | — |
| 强制中继（企业白名单场景） | RustDesk `Always connect via relay` | ✅ 有 | 保留 | — |
| 中继按档位配额 | 商业方案按套餐限速 | 🟡 0.4.3 有原生视频上限，测试分支新增共享预算与可选跨宿主建议 | 套餐分级另行评估 | [ISSUES](../../ODESK-ISSUES.md#当前代码风险复核) |
| 连接质量自检 | RustDesk 中继失败会给原因提示 | 🟡 诊断包有日志，界面无 | 改造后采用：诊断页给出"为什么走中继" | 诊断导出 + 设置页 |

---

## 2. 域 B：画质与会话控制

| 能力 | 对方做法 | 我们现状 | 判断 | 落点 |
|---|---|---|---|---|
| 画质三档 | RustDesk 三档质量 → 码率比例（0.5 / 0.67 / 1.5）：[codec.rs:893-L895](https://github.com/rustdesk/rustdesk/blob/a43ac78/libs/scrap/src/common/codec.rs#L893-L895) | ✅ 低/中/高：[stream_window.slint:50-L52](../../../desktop/apps/desktop/src/gui/ui/stream_window.slint#L50-L52) | 保留 | — |
| 帧率选择 | Moonlight 10–240 可选，默认 60 | ✅ "Capture frame rate" | 保留，**补推荐值** | [stream_window.slint:48](../../../desktop/apps/desktop/src/gui/ui/stream_window.slint#L48) |
| 适应策略（保帧率/保画质/平衡） | RustDesk 内部自动，不暴露 | ✅ 我们直接暴露给用户：[stream_window.slint:49-L55](../../../desktop/apps/desktop/src/gui/ui/stream_window.slint#L49-L55) | **保留并加强**（这是我们的差异点） | — |
| 分辨率显示/选择 | Moonlight 连接前选；RustDesk 会话内看 | ✅ 显示 Res；🟡 不可选 | 改造后采用：加"锁定原始分辨率"开关 | 会话设置 |
| 实时统计面板 | Moonlight 有叠加层（网络/解码延迟、丢帧）；RustDesk 有连接状态 | ✅ 已有 In/Out/丢包/实际 FPS/目标 FPS/分辨率/视频延迟/RTT/模式/端点/采集方式/编码器：[stream_window.slint:94-L108](../../../desktop/apps/desktop/src/gui/ui/stream_window.slint#L94-L108) | **保留**，我们比多数开源项目更细 | — |
| 码率可见 | 少见，商业产品才有 | ❌ 只有日志里的 `Estimated available bandwidth` | **改造后采用**：统计面板加"当前/目标码率"两行 | 统计面板 + QoS 回调 |
| 码率可调 | Moonlight 500–200000 Kbps 可调 | ❌ 只能选三档 | **改造后采用**：三档之上加"自定义上限"（放在高级设置，避免干扰普通用户） | 设置页 + 编码器 |
| 降档原因可见 | 商业产品提示"网络不佳已降低画质" | ❌ 静默降档 | **改造后采用**：状态胶囊显示"当前档位/降档原因" | 控制栏 |
| 多屏独立窗口 | RustDesk 有 display tabs + 独立窗口 | ✅ "Open in separate window"：[stream_window.slint:57-L59](../../../desktop/apps/desktop/src/gui/ui/stream_window.slint#L57-L59) | 保留 | — |
| 全屏 | 全都有 | ✅ | 保留 | — |
| 分辨率锁定（游戏必备） | Sunshine 由客户端请求固定分辨率与帧率 | 🟡 有"适应策略"，无"锁分辨率优先帧率"的独立语义 | 改造后采用：适应策略里补 `MaintainResolution` 的显式命名与文案 | 策略枚举 |
| HDR | Sunshine 支持 | ❌ | **不采用**（PLAN 已列明确不跟） | — |
| 会话录制 | RustDesk 支持自动录制入/出会话、快捷键开关：[template.rs:361-L366](https://github.com/rustdesk/rustdesk/blob/a43ac78/src/lang/template.rs#L361-L366) | ❌ | 改造后采用（P2）：录制对客诉取证有用，但要先想清存储与隐私告知 | 录制模块（新建） |
| 远程更新提醒 | RustDesk 有 | ✅ 有 `remote-update-title` 提示：[stream_window.slint:34-L36](../../../desktop/apps/desktop/src/gui/ui/stream_window.slint#L34-L36) | 保留 | — |

---

## 3. 域 C：输入与外设

| 能力 | 对方做法 | 我们现状 | 判断 | 落点 |
|---|---|---|---|---|
| 相对鼠标（游戏核心） | RustDesk `17401f3e`；Sunshine 默认 | 🟡 已移植，完成度低于上游（PLAN M3-1：`relative` 命中 13 vs 上游 87） | **必须补齐**（游戏档前置条件） | 输入层 |
| 指针灵敏度 | RustDesk 有 | ✅ `mouse-sensitivity` | 保留 | — |
| 滚轮灵敏度/反向 | RustDesk 有 | ✅ `wheel-sensitivity`、`invert-wheel` | 保留 | — |
| Ctrl/Cmd 互换 | RustDesk 有 | ✅ `swap-macos-ctrl-cmd` | 保留 | — |
| 键盘模式（映射/直通） | RustDesk 有 `keyboard_mode` | 🟡 有输入法路由（问题 20），无显式模式选择 | 改造后采用：加"按键直通/本地输入法"开关 | 输入设置 |
| 游戏手柄 | Sunshine 支持；PLAN 已列不跟 | ❌ | **不采用** | — |
| 触屏映射 | PLAN 已列不跟 | ❌ | 不采用 | — |
| 隐私屏 | RustDesk 有 mag / 虚拟显示两种实现：[template.rs:544-L545](https://github.com/rustdesk/rustdesk/blob/a43ac78/src/lang/template.rs#L544-L545) | ✅ 有启用/恢复、支持本地快捷键解锁提示 | 保留 | — |
| 仅查看模式 | RustDesk `1d045496`；GoDesk 三连接方式之一 | ✅ `view-only` | 保留 | — |
| 远程锁屏 | RustDesk 支持 | ✅ `lock-remote` / `lock-and-disconnect` | 保留 | — |
| 多人同控提示 | BilldDesk 主打多人同控 | ✅ 有"Other controllers are using this device" | 保留 | — |

---

## 4. 域 D：文件与剪贴板

| 能力 | 对方做法 | 我们现状 | 判断 | 落点 |
|---|---|---|---|---|
| 双栏文件浏览 | GoDesk 双栏 + SHA-256 逐文件校验；RustDesk 双栏 | ✅ 本地/远端双栏：[file_browser.slint:495-L531](../../../desktop/apps/desktop/src/gui/ui/file_browser.slint#L495-L531) | 保留 | — |
| 拖拽传输 | RustDesk/GoDesk 都支持 | ✅ 有 drop 处理 | 保留 | — |
| 排序/过滤/隐藏文件 | 常见 | ✅ 有 | 保留 | — |
| 传输进度与取消 | 常见 | ✅ 有（progress/active/failed/can-cancel） | 保留 | — |
| **传输吞吐显示** | 商业产品有速度与剩余时间 | ❌ 只有进度 | **改造后采用**：加 KB/s 与预计剩余时间 | 文件面板 + 吞吐日志 |
| **文件传输优先级** | RustDesk 走独立通道 | 🟡 测试分支新增原生与 Web 文件预算 | 验证双向传输和路径切换时的配额 | [ISSUES](../../ODESK-ISSUES.md#当前代码风险复核) |
| 断点续传 | RustDesk 支持 | 🟡 待核实 | 改造后采用（若缺） | 文件传输层 |
| 剪贴板开关（全局/单设备） | RustDesk 全局 + 每设备开关 | ✅ 全局 + 会话内开关 | 保留 | — |
| 剪贴板文件 | RustDesk 支持 | 🟡 `clipboard_files` 通道存在 | 保留，验证可用性 | — |

---

## 5. 域 E：部署、多端与运营

| 能力 | 对方做法 | 我们现状 | 判断 | 落点 |
|---|---|---|---|---|
| Web 端免安装控制 | BilldDesk 把浏览器放进主控席 | ✅ Web 端已上线（办公场景护城河） | 保留 | — |
| Web 被控（仅观看） | BilldDesk 支持 | ❌ | 不采用（PLAN 不做） | — |
| 屏幕墙 | BilldDesk 屏幕墙；RustDesk 无 | 🟡 主界面有"wall rail"（设备缩略图轨道），非多路实时画面 | 改造后采用（P2）：先做"多设备缩略图墙 + 一键接管"，不做多路实时解码 | 主界面 |
| 自定义设备码 | BilldDesk | ❌ | 不采用（会削弱 ID 唯一性与风控） | — |
| 无账号、本机配置 | GoDesk | ❌ 我们有账号体系 | 不采用（与产品形态冲突） | — |
| 诊断包导出 | RustDesk 有日志目录 | ✅ 已有诊断包机制（多份日志） | 保留，**补 BWE 分量日志** | 诊断模块 |
| 公告/消息中心 | 商业产品有 | ✅ 已有 | 保留 | — |
| 多语言 | 都有 | ✅ 中/英/俄等（`localization_data.h`） | 保留 | — |

---

## 6. UI/UX 专项：值得抄的具体交互

这一节只写"能落到我们现有界面上"的，不写好听但用不上的。

### 6.1 连接前：网络预检 + 档位推荐

**对方做法**：Moonlight 连接前让用户选分辨率/帧率/码率，并给默认推荐（1080p60 → 20 Mbps，远程建议 10–15 Mbps）。

**我们怎么用**：在现有"连接"按钮前加一步轻量预检（1–2 秒 RTT + 打洞结果），直接给出三选一：

| 预检结果 | 推荐档位 | 文案 |
|---|---|---|
| 直连且 RTT < 30 ms | 游戏档 | "可开启游戏模式（1080p60）" |
| 直连且 RTT 30–80 ms | 性能档 | "流畅办公/设计（1080p60，中等码率）" |
| 中继或 RTT > 80 ms | 日常档 | "当前网络建议 1080p30；游戏模式可能掉帧" |

**落点**：连接页（现有设备卡片流程）+ 会话启动参数。

### 6.2 会话中：状态胶囊 + 降档原因

我们已有控制栏和统计面板，缺的是"一句话解释"。建议在主窗口右上角加一个小胶囊：

- `直连 · 60fps · 8.2 Mbps`
- 降档时变成 `中继 · 已降档（带宽不足）`

点击展开就是现有统计面板。**这是把日志里的结论翻译成用户能看懂的一句话**，也是付费档差异化的展示位（游戏档能显示"直连 · 60fps · 20 Mbps"）。

**落点**：`stream_window.slint` 控制栏 + QoS 回调已有字段。

### 6.3 统计面板：字段对齐 Moonlight

我们已有 15 个字段，比多数开源项目细。建议只补三个：

| 新增字段 | 为什么 | 数据来源 |
|---|---|---|
| 当前/目标码率 | 用户判断"钱花在哪" | `congestion_control` 的 target rate |
| 队列延迟（pacer 排队毫秒） | 解释"为什么卡" | `BulkPacer` / pacer 已有指标 |
| 档位（A/B/C/D） | 付费档标识 | 新增 profile 枚举 |

### 6.4 设置页：把"高级"折叠起来

GoDesk/Sunshine 的教训是配置项一多就没人看。我们设置页已经有编解码、低负载编码、最小化暂停、远程光标、虚拟显示、网络模式、代理、自部署等 10+ 项。建议：

- 一级只留：画质档位、编码器、网络模式、开机自启；
- 其余进"高级"，并给每个开关一行说明（现在部分开关只有标题）。

### 6.5 错误与异常文案

RustDesk 的做法是"每条失败都给可执行下一步"（例如中继失败提示检查服务器地址）。我们已知的几类静默失败都值得补文案：

| 场景 | 现在 | 建议文案 |
|---|---|---|
| 硬编失败回落软编 | 仅日志 | "硬件编码不可用，已切换软件编码，CPU 占用会升高" |
| H.265 缺 HEVC 扩展 | 仅日志 | "系统缺少 HEVC 视频扩展，已使用 H.264" |
| 文件传输被限速 | 只有慢 | "视频优先中，文件传输已降速；可暂停画面提升速度" |

---

## 7. 采用清单（三批）

### 第一批：改现有代码就能做（低风险）

1. 统计面板补"当前/目标码率 + 队列延迟"
2. 状态胶囊（直连/中继 + 实际 fps + 码率 + 降档原因）
3. 三类静默失败的界面文案（硬编、HEVC、文件限速）
4. 文件面板补 KB/s 与剩余时间
5. 降档策略改"码率先行、fps 地板、分辨率最后"

### 第二批：需要一点设计（中风险）

6. 连接前网络预检 + 档位推荐
7. 四档 profile（A/B/C/D）与切换规则
8. 文件通道独立配额
9. 直连率三件套（IPv6、虚拟网卡过滤、快速回退）
10. 编码器补 VBV=一帧、intra refresh

### 第三批：产品化与商业化

11. 相对鼠标补齐 + 全屏收尾（PLAN M3/M4）
12. 中继按档位配额 + 第二节点
13. 会话录制（P2）
14. 屏幕墙（缩略图版，P2）

### 不采用（附理由）

| 项 | 理由 |
|---|---|
| HDR / 手柄 / 触屏映射 | PLAN 已定不跟；维护成本高且与办公定位冲突 |
| Web 被控 | 只做 Web 主控，避免双端维护 |
| 自定义设备码 | 削弱 ID 唯一性与风控 |
| 无账号本机配置 | 与我们服务端账号体系冲突 |
| 自研编解码器 | 无静态链接栈积累，不可能短期追平 ToDesk |

---

## 8. 参考

- RustDesk 源码：`.work/oss/rustdesk`（`a43ac78`）
- Sunshine 源码：`.work/oss/Sunshine`（`93cf1bc`）
- Moonlight 串流设置：https://moonlight.zip/docs/guides/moonlight-stream
- GoDesk 文档：https://tangoui.github.io/godesk/
- BilldDesk 仓库：https://gitee.com/qimincow/billd-desk
- Sunshine 配置文档：https://docs.lizardbyte.dev/projects/sunshine/v2026.213.34323/md_docs_2configuration.html
