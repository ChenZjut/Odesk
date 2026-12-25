# Odesk 问题记录与处理跟踪

> 最后更新：2026-12-25<br>
> 发布代码 `v0.4.3-20261224`（`f03f0b8`），远端文档至 `21a614d`。测试分支 `ci/real-device-043` 的变化见[构建与部署计划](#测试包与阿里云-ecs-切换)。见[按提交核对的进度](#按提交核对的进度)、[原计划真机测试进度](#原计划真机测试进度)、[风险清单](#当前代码风险复核)与[回归安排](#当前排期与验收)。
> ✅ 已有处理结论　🔵 主要改动已进标签　🟡 分场景判断。标记表示证据范围，不能直接用颜色统计未修故障。

## 问题总览

| ID | 时间 | 问题 | 状态 | 处理/对应提交 |
|---|---|---|---|---|
| 1 | 2026-12-18 | Windows 便携版被控记录突然消失、没有数据 | ✅ | `8bbf974` |
| 2 | 2026-12-18 | 移除自动画质偏好后 CLI/桌面端编译失败 | ✅ | `bebde03` |
| 3 | 2026-12-18 | Mac 退出报异常 | 🔵 | §3 `59fd0b0` 已进 0.2.0。退出回调和按键清理为测试分支增量 |
| 4 | 2026-12-18 | Windows 被控端输入卡死、画面闪烁 | 🟡 | `1048af4`，AMD 主机仍有 360 场景，见 ID 11 和 §31 |
| 5 | 2026-12-18 | Windows 打包缺失 VB-CABLE 虚拟麦克风 | 🔵 | §5 `0454e9a` 已进 0.2.0。打包校验与安装前检查为测试分支增量 |
| 6 | 2026-12-18 | Web 连接密码明文持久化/可被读取 | ✅ | `ab383cc` |
| 7 | 2026-12-18 | Web 相对上游的功能缺口 | ✅ | `5695688` |
| 8 | 2026-12-18 | Web 卡顿、2K 分辨率被降级 | 🔵 | §8 `9de4e0d` 已进 0.2.0，2K 选择与弱网下实际帧尺寸分别验证 |
| 9 | 2026-12-18 | 旧 IP:8443 残留入口与域名入口不一致 | ✅ | 运维停用旧配置，统一 `https://odesk.online` |
| 10 | 2026-12-18 | Windows 控制窗口顶栏闪白、全屏跳动 | ✅ | `6a723de`，已发布 `v0.2.0-20261218` |
| 11 | 2026-12-18 | AMD R5 430 被控机卡住 + 360 报木马 | 🟡 | `7e32113` 有退避改善记录。§31 的 AMD 专项回退为测试分支增量。输入卡顿、安全软件拦截、签名和厂商复核仍单独跟进 |
| 12 | — | 多控制端连接模式能力说明 | 说明 | 当前多对一，无独占开关 |
| 13 | 2026-12-18 | 本端消息中心看不到公告 | 🔵 | §13 `5806ac5` 已进 0.3.0。T01 归档，重挂后复现再查 |
| 14 | 2026-12-18 | 刚连接能维持 1920×1080，随后很快降到 1696×954，偶发稳定在 1080p30 | 🟡 部分修复 | §29、31、33 已改弱网档位、DXGI 恢复及 WGC 失败处理。按中继与直连分组验证动态画面 |
| 15 | 2026-12-18 | 该 AMD 被控机跨网始终直连不通、只能走中继 | 🟡 | §38 增加独立的直连复查协商和可选 STUN 视点。NAT、IPv6 及现场网络限制待验证 |
| 16 | 2026-12-19 | 被控机文件传输提示“无法读取远端目录”，浏览器/剪贴板转发失败 | ✅ | 当次退出托盘再打开后恢复。Windows 前端重新挂接及剪贴板状态恢复另见 §42 |
| 17 | 2026-12-19 | AMD R5 430 机自动更新失败，未能恢复全部 Odesk 文件 | 🔵 | §17 `046196b` 已进 0.3.1。两轮恢复、43 / 44 联动另有测试分支改动 |
| 18 | 2026-12-19 | Web 端“下载 Odesk”被置灰无法下载；密码输入框无法查看已输入内容 | ✅ | Web 改为运行时读取 `version.odesk.online/version.json` 生成下载地址（含 `macos-arm64-portable` 推导），保留构建环境变量兜底；`version.json` 补 CORS；密码框新增小眼睛显隐按钮。已构建并部署到 `https://odesk.online` |
| 19 | 2026-12-19 | 被控端鼠标滚动页面/列表时明显掉帧 | 🔵 | §19 `90dc69b` 和 `10fcb2c` 已进 0.3.1。新版节奏结合 §33 回归 |
| 20 | 2026-12-21 | Mac 控制 Windows 时半角标点无法按本机显示输入 | 🔵 | §20 `7d39a11` 已进 0.4.0。测试分支新增输入法激活时的独立标点路由 |
| 21 | 2026-12-21 | 画面持续很糊（608×342、1fps、75kbps），且手动画质偏好被移除 | 🔵 | §21 `04439ec` 已进 0.4.0。偏好和记忆已有实现，弱网表现按 §33 分组 |
| 22 | 2026-12-21 | 升级到 0.4.0 后一直显示“未连接服务器”，后台反复重连失败 | ✅ | 根因：服务端 Let's Encrypt 证书只有 DNS SAN，0.4.0 新增的 IP 目标证书校验触发 `err=64`。修复 `ee092fd`，随 `v0.4.1-20261221` 发布 |
| 23 | 2026-12-21 | 0.4.0 界面大量文案空白（设置页“主题”、最近连接主控/被控、关于页诊断按钮等） | ✅ | 根因：本地化 catalog 被截断，`localization_data.h` 文案数组 293→242 而 UI 引用到 291。修复 `24be81d`，随 `v0.4.1-20261221` 发布 |
| 24 | 2026-12-21 | Windows 自动升级卡满 45 秒后报 code 1 | 🟡 | §28 已提前停止本进程的守护程序，区分授权、服务、进程占用和安装结果。旧版残留进程仍需现场确认 |
| 25 | 2026-12-21 | 画面周期性变糊再变清 | 🟡 | §31 先验证 DXGI 出帧，再离开 GDI。仍需对照采集切换和静态保持时间线 |
| 26 | 2026-12-22 | 用户称“中继能稳 1080p30，一动就掉帧”，同时文件传输只有几十 KB/s | 🟡 | 09:35 包：1080p 那段实际是 09:26 的**直连**，纯中继会话只到 960x540；硬编 MF/AMD MF 全失败退 OpenH264；cursor-free 再次掉 GDI；文件传输被 BulkPacer 压到 8 KB/s 量级。详见第 31、34 节 |
| 27 | 2026-12-22 | 该用户单位网络下始终中继（家里可直连） | 🟡 | §32、38 记录多端口映射、虚拟网卡和 IPv6 情况。请按同一套接字重采样，原始现象不足以判定 NAT 类型。单位网络待复测 |
| 28 | 2026-12-22 | 静止 1080p，移动后掉帧且模糊 | 🟡 | §33 按分配给画面的码率降档，再根据丢包、排队和恢复时长逐档升回。待测原生和 Web |
| 29 | 2026-12-22 | 文件传输吞吐只有几十 KB/s | 🟡 | §34 已加入同进程共享、可选跨宿主分配、原生双向文件和 Web 上传下载节流。待测并发吞吐与交互延迟 |
| 30 | 2026-12-23 | 同一台机器出现两个设备号 | 🔵 | §36 `a6d78cd` 已进 0.4.2。测试分支追加进程复核、接管租约和后装服务上线提示 |
| 31 | 2026-12-24 | 中继画面每 2.5–3 分钟变糊后恢复，伴随信令断开 | 🟡 | §41 已改空闲探测与重连退避，新增断开诊断。双实例与断连的因果关系尚未证实 |
| 32 | 2026-12-24 | 远程剪贴板复制失败、Ctrl+V 弹出 Windows 剪贴板历史 | 🟡 | §42 补 Mac 修饰键映射和 Web 回执时的按键检查，待双向验证 |
| 33 | 2026-12-24 | `download.odesk.online` HTTPS 报证书主机名不匹配 | ✅ | 该域 nginx 复用了只含 `version.odesk.online` 的 Let's Encrypt 证书；已 `certbot --expand` 加入 `download.odesk.online` 并 reload，两个域名 SAN 均生效 |
| 34 | 2026-12-24 | CI 四平台编译失败：libnice 归档校验值不匹配 | ✅ | GitLab archive 接口同一 URL 会返回不同字节（两轮报错互为反向）。改用官方发布包 `nice.freedesktop.org/releases/libnice-0.1.24.tar.gz` 固定 sha256，20 个补丁按 xmake 实际调用方式验证全过。见 `2bf7199` |

## 按提交核对的进度

核对范围为 `21a614d` 可达的 319 条提交。先筛选提交说明，再查修复、回退、验收记录的实际差异与标签归属。文档检查覆盖仓库中 98 份 Markdown 的目录清单，排除 `docs/archive/` 下的 28 份归档，对其余 70 份做关键词和引用比对，重点看 12 月 17 日起改过且仍在仓库的 45 份。未逐行审计所有代码，未重跑 CI、实机或线上测试。

| 总览分类 | 数量 | ID | 排期处理 |
|---|---:|---|---|
| ✅ 已有修复、恢复或运维结论 | 12 | 1、2、6、7、9、10、16、18、22、23、33、34 | 保留原结论。16 只证明当次恢复，33 只证明当时证书处理 |
| 🔵 主要改动已进入版本标签 | 9 | 3、5、8、13、17、19、20、21、30 | 沿用既有结果，仅对后续变更或新复现安排回归 |
| 🟡 仍需区分现场条件、部分修复或测试分支增量 | 12 | 4、11、14、15、24、25、26、27、28、29、31、32 | 按现象合并验证，同一故障跨多个 ID 不重复计数 |
| 说明 | 1 | 12 | 多对一与独占模式属于能力说明 |

### 已有验收证据

| 记录提交 | 结果 | 有效范围 |
|---|---|---|
| `fefa17a` | M0 手机 Safari 通过 | 系统键盘、文件选择返回、面板主题、手势、横竖屏、大文件下载 |
| `c86b77f`、`b0a799c`、`30f3716` | Q1 可打印字符和中文、Q2 Web 双光标、Q6 面板单次发送通过 | 分别对应 `7247f1c`、`d0e037c`、`9cb9cb9`。现有 [文本接收](../desktop/apps/desktop/src/gui/runtime/peer_data_callbacks.cpp)、[光标模式](../desktop/apps/desktop/src/gui/application/gui_application.cpp) 和 [Web 发送重试](../web/src/remoteSession.ts) 仍保留相关处理。Q6 没有覆盖后来报告的 Ctrl+V 或宿主重挂 |
| `125b3df`、`30f3716` | Windows 相对鼠标入口可见，Q7 当次恢复直连 | 仅覆盖入口显示和当次网络，不能推断游戏手感或单位网络的直连率 |
| `b0a799c`、`c2c713e` | Q4 切换 709 无差别，Q5 在对照项目也复现 | 保留已知限制，不能记成修复通过 |
| `a193ec1` | ID 16 重挂后传输恢复，ID 18 线上浏览器下载和密码显隐通过 | 不覆盖后续下载站迁移和剪贴板问题 |
| `29c2b21` | 编码器切换次数下降，关闭 R4 后恢复 25–30 fps，临时 6.5 Mbps 上限跑通 | 10 Mbps 环境。R4 双门槛本身无效，详见[实测表](ODESK-RELAY-QUALITY-RESEARCH.md)。不能据此关闭 R5 430 兼容性或 3 Mbps 并发问题 |
| `ad3caca`、`21a614d` | §43、44 记录 0.4.2 / 0.4.3 发版和下载验证 | 构建、发布和 HTTP 206 各自有记录，不证明旧安装版原地升级或所有平台实机通过 |

部分验收从旧版 `docs/ODESK-PLAN.md` 的提交差异追溯。主计划后来移出 Git 跟踪，更新的清单由维护者补充。

### 原计划真机测试进度

**第 1.3 节「统一真机测试清单」共 36 项，维护者确认大部分已在真机测过。** 原表的结果栏未及时更新，整批移出待执行。以下按后续工作分类，不能据此统计通过或失败数量。T 编号指测试场景，和总览 ID、正文章节 § 分别计数。

| 后续安排 | 原编号 | 范围和依据 |
|---|---|---|
| 归档 19 项 | T01、T02、T10–T14、T16、T18、T20–T22、T25–T30、T35 | 保留原场景。公告 `5806ac5`、显示及输入 `10fcb2c`、管理统计 `4925eab` / `f1bb2a9`、MCP `c519440`、游戏模式和密码 `c46f599` 等均有实现。出现新反馈或相关行为变化再开 |
| 合并回归 15 项 | T03–T06、T09、T15、T17、T19、T23、T24、T31–T34、T36 | 只检查下列有变化的部分。每组共用一次现场记录，不按旧编号逐项重跑 |
| 按现场条件跟进 2 项 | T07、T08 | T07 看原网络的新直连复查结果（§32、35、38）。T08 看原机开启防护时的输入与拦截记录（§11）。已有历史现象，缺少对应环境时无需重复安排 |

**合并回归的范围**

- **视频和带宽**　T03、T04、T05、T23、T32 共用 §33、34、37 的单路及并发数据。`29c2b21` 的 10 Mbps 结果留档，`6082707` 恢复 3 Mbps 配置后，另看本地共享预算、动态降档和恢复。
- **采集**　T06、T19、T24 共用 §31 的 DXGI、WGC、GDI 日志。记录回退时能否持续出帧及恢复是否稳定。3 Mbps 中继不以恒定 1080p30 为通过条件。
- **更新与传输**　T09、T15、T36 只看 §17、28 的下载续传、占用和回滚。T36 的并发文件随 §34 记录。标题栏、Linux 登录和隐私屏不用重新整组执行。
- **Mac 输入**　T17、T31、T34 随 §20、42 检查修饰键释放、组词与半角标点。§5 的 Windows 虚拟麦克风打包独立于 T34 的共享记忆。
- **会话恢复**　T33 的主动断网恢复见 `0750e67`、`6d8985c`。后报的周期性断连要观察正常连接下的心跳和信令（§41），GPU 恢复随 §31 记录。

T27 的文件缓存失效、Q6 的面板发送和 §42 的 Ctrl+V 是三个场景。§36 的双实例、§41 的周期性断连和 §42 的文本粘贴保留独立记录。补录时写明受影响的子场景、版本、环境和实际结果。

### 版本和工作区的分界

| 首个包含改动的仓库标签 | 提交依据 | 当前应关注的差异 |
|---|---|---|
| 0.2.0 | §3 `59fd0b0`、§4 `1048af4`、§5 `0454e9a`、§8 `9de4e0d` | Slint 补丁、输入稳定性、麦克风捆绑、Web 2K 已有实现。测试分支新增退出顺序、打包校验和弱网策略 |
| 0.3.0 | §13 `5806ac5` | [托管前端](../desktop/apps/desktop/src/platform/windows/gui/application/local_host_application.cpp) 在 detached / status 同步公告连接状态。T01 归档，重挂后新复现再查 |
| 0.3.1 | §17 `046196b`、§18 `bf5b426`、§19 `90dc69b` / `10fcb2c`、统计 `4925eab` | 回滚保护、Web 下载、滚动优化和直连统计均已有提交。安装恢复增强及传输调度在测试分支另有修改 |
| 0.4.0 / 0.4.1 | §20～25 `7d39a11`、`04439ec`、`0750e67`、`e0105d4`、`f1bb2a9`、`c47f2c8`，§26、27 `ee092fd`、`24be81d` | 原有半角输入、画质记忆、会话恢复、麦克风记忆、分类统计等进入版本树。服务端和 Web 仍需独立判断部署版本 |
| 0.4.2 | `a6d78cd`、`e73696d`、`3018ca6`、`7e32113`、`69d6463`、`8f1faf6`、`2bf7199` | 双实例三选一、编码器退避、关闭 R4、直连诊断与 libnice 来源已处理。`3018ca6` 正文仍写“已修复待验证”。未证明周期性断开只有一个原因 |
| 0.4.3 | `6082707`、`f03f0b8` | 3 Mbps 出口下原生每路媒体目标上限 2.6 Mbps、重连保留估计、中继采集上限 30 fps。下载站回退见 §44 |
| 测试分支 `c5b64ad` | [桌面构建](../desktop/xmake.lua)、[服务端配置](../server/.env.example)、[Web 会话](../web/src/remoteSession.ts) 及各节本轮改动 | 2.2 Mbps 进程共享、跨宿主建议、独立直连复查、心跳、采集与 AMD 恢复、更新和输入增强均不得倒算进 0.4.3 |

### 测试包与阿里云 ECS 切换

本轮使用 `ci/real-device-043`。按提交选取 Actions 产物，桌面包使用运行编号区分。测试分支不会发布正式标签、改下载站或更新线上版本清单。已测的 T01–T36 继续沿用原记录，本轮优先验证下表和下一节的变化。

| 组件 | 构建依据 | 验证边界 |
|---|---|---|
| 桌面 | [v0.4.3-84-20261225](https://github.com/ChenZjut/Odesk/actions/runs/51693543721) · `5a9b55a` | 第 83 次 Windows 编译找不到光标头文件，改成相对引用后 Windows x64、macOS ARM64、Linux amd64 / arm64 均构建成功。已核对 Windows 便携包内 VB-CABLE 与源包一致。测试包未走 Windows 签名及 macOS 公证，自动升级另需两个递增版本与受信任的更新清单 |
| 信令 | [服务端构建](https://github.com/ChenZjut/Odesk/actions/runs/51688625080) · `c5b64ad` | 部署检查、Linux amd64 / arm64 原生程序和 amd64 镜像已通过。测试镜像供手动导入，不走正式升级通道 |
| 浏览器 | [Web 构建](https://github.com/ChenZjut/Odesk/actions/runs/51688625168) · `c5b64ad` | 测试与打包已通过。上传下载限额和路径切换还需新版被控端配合 |

1. **先用现有服测桌面**。保留旧包和本机登录入口。直连与中继各测 15 分钟，记录两端版本、路由、断连时间、粘贴和输入结果。同一台 Windows 先只开一个宿主，双实例另测。
2. **确认现网与备份**。单台 3 Mbps、2 GB、2 核 ECS 在维护窗口用 `uname -m`、`docker compose ps` 或 `systemctl status odesk-server` 核对架构、部署方式和服务名。使用已有 SSH 通道传输预构建产物至站点外的暂存目录，核对 SHA-256。备份原镜像或程序、管理页、环境文件、证书、Web 与数据库。SQLite 使用在线备份或停服后备份完整目录。保留阿里云控制台连接。
3. **只切信令**。amd64 Compose 在校验 `SHA256SUMS` 后用 `docker load` 导入镜像，用临时覆盖文件指定 `odesk/odesk-server:ci-c5b64ad725886d06ea570c0dca293308c31f55fd`。沿用原项目和文件列表，检查配置后仅对 `odesk-server` 执行 `up -d --no-deps --no-build --pull never`。原生服务使用同架构程序和同提交的 [admin 页面](../server/src/admin/web)，停服换入并恢复执行权限。ARM64 容器需另备匹配镜像。保留原有数据挂载与 Coturn。核对登录、设备号、重连、直连和 TURN 回退后再切下一层。
4. **再切 Web**。将 Web 产物解压到独立版本目录，保留原站点的代理和证书。核实实际根目录，历史路径为 `/opt/odesk/web`。切换前保留原目录，修改 Nginx 配置时先执行 `nginx -t` 再重载。检查无痕窗口的登录、首帧、剪贴板和双向文件。保持 `version.json` 和安装包目录不变。
5. **最后测共用出口**。新版发送端的 `MINIRTC_RELAY_NETWORK_BPS` 先设 `2000000`，多个宿主共用出口时信令端的 `ODESK_RELAY_POOL_BPS` 也设为 `2000000`，分别重启对应进程生效。按单路、双路、叠加下载依次采样。下载站限流独立启用，见[估算与代价](#下载站与中继共用出口)。
6. **回滚**。登录或设备号异常、持续断线、Web 无法连接时停止推进。按相反顺序撤销限流、切回旧 Web、恢复上一版镜像或程序与管理页及配置。核对旧设备可重连。只有确认数据不兼容才恢复数据库，先保留切换期间新增数据。

### 当前代码风险复核

**原复核的 8 项已在 `c5b64ad` 中做了处理。** 第 4 项的客户端已调整，站点总量控制仍需在下载站启用配置。CI 覆盖范围见上节，尚未在 ECS 部署或完成本轮真机回归。按下表验证具体变化，保留第 1.3 节的历史进度。

| 顺序 | 原问题 | 本轮处理 | 最小回归 |
|---|---|---|---|
| 1 | Web 双向额度下界不一致 | [发送端](../desktop/deps/submodules/minirtc/src/qos/web/web_media_handler.cpp) 在 64000 bit/s 下双向各分 4000。[网页](../web/src/remoteSession.ts) 接受该值，分开更新时间戳，非法文件额度不再丢弃有效画面状态 | 64000、65536 对应 4000、4096 bit/s。另送 3999，画面统计更新，旧文件额度不续期 |
| 2 | 路径切换后沿用过期上传额度 | [Web 端](../web/src/remoteSession.ts) 在视频采样前读取 ICE 路径，切换清除额度和排队时间。[发送端](../desktop/deps/submodules/minirtc/src/transport/datachannel_transport.cpp) 明示 `relay_budget_disabled`。确认直连时恢复原窗口，中继下普通零值回退至 32768 bit/s | 直连 → 中继 → 直连，暂停状态 5 秒，包含无视频采样和显式关闭限速。检查 3 秒时效 |
| 3 | 升级器不识别服务端标签且缺少同仓库 ZIP | [工作流](../.github/workflows/server-build.yml) 保留 Linux 二进制，新增双架构 ZIP、Compose 包与升级脚本。[升级器](../server/updater/odesk-update.py) 接受在用旧版 `vX.Y.Z`，只选稳定 `server-vX.Y.Z`。原生检查平台包、大小、摘要和后台资源。Compose 沿用固定镜像仓库并校验平台摘要 | 先跑[离线用例](../server/tests/updater_release_test.py)，再用两版真实产物验证安装和失败回滚。缺包、替换摘要、桌面标签不能触发切换。详见[升级说明](../server/docs/UPDATES.md) |
| 4 | 下载站与 TURN 共用 3 Mbps 出口 | [后台下载](../desktop/apps/desktop/src/updater/download_policy.h) 在会话活跃时每客户端合计 12 KiB/s。[下载站配置](#下载站与中继共用出口) 可限制手动下载和旧客户端。未部署配置时只有客户端约束 | 单路中继叠加两笔包下载，再发第三笔检查 429。记录真实总出网、首帧、输入和丢包 |
| 5 | 同进程一个登录身份的零值撤销另一个身份的份额 | [信令](../desktop/deps/submodules/minirtc/src/signaling/signaling_client.cpp) 按连接管理[建议值](../desktop/deps/submodules/minirtc/src/common/relay_share.h)，独立到期和撤销。取所有有效建议与本地份额的最小值 | 宿主与 C- 身份交换消息顺序，覆盖撤销、关闭、15 秒到期与恢复。没有建议时只按本地分摊 |
| 6 | 不支持 Range 的慢速下载重复触发 30 分钟超时 | [下载器](../desktop/apps/desktop/src/updater/package_download.cpp) 按大小设置任务和请求时限。分片切整包后重算一次，保留取消、低速中止及整包校验 | 对照 206 和忽略 Range 的 200 响应，64 MiB 包按 12 KiB/s 下载超过 30 分钟。检查 206 断点、整包校验、取消和重试 |
| 7 | 便携版先开时漏掉后安装的宿主 | [启动决策](../desktop/apps/desktop/src/app/main.cpp) 对无服务、仅辅助服务和已停服务统一处理。未持有独占锁且未选择共存时启用[上线监测](../desktop/apps/desktop/src/platform/windows/gui/application/local_host_application.cpp) | 便携版先上线，再安装或启用独立宿主。两者在线时只告警一次，已有会话保留。显式共存不提示 |
| 8 | Mac 输入法激活后字母紧跟逗号、句点仍受远端全角影响 | [两条输入路径共用规则](../desktop/apps/desktop/src/device_controller/keyboard_layout_mode.h)。常用半角标点走文本，组词期间保留减号、等号、方括号、斜杠和单引号的物理键 | T31 对照 `abc,`、`abc.`、选词、翻页与退格。自定义逗号或句号翻页的输入法有兼容限制，见 §20 |

**另行留证**　ID 11 的特定 AMD 设备及安全软件现象、ID 31 的周期性断开仍缺少同版本同一时间窗的复测证据。旧日志不能直接算作本版复现。ID 15、27 的家庭与单位网络分开看，既往一次恢复不代表所有网络都能直连。

## 当前排期与验收

按[原计划真机测试进度](#原计划真机测试进度)合并旧用例，本表只排有改动、已有新反馈或依赖现场的部分。总览 ID 和 § 从 22 起不再一一对应。按一名开发者、单台 2 核 / 2 GB / 公网出站 3 Mbps 估算，T+ 表示测试包和对应环境就绪后的工作日。已有同版同场景记录可直接沿用。

| 优先级与窗口 | 总览 ID | 本轮结果或下一步 | 通过条件 |
|---|---|---|---|
| P0 本轮，随对应包 | 上表 1–8 | 优先执行[代码风险复核](#当前代码风险复核)的最小回归。服务端升级与桌面升级独立记录 | 与下列相同测试共用结果。配置未启用和测试未执行分开登记 |
| P0 本轮，T+1 天复核 | 32、30、31 | 先测 §42 双向复制及失败保护，再按 §36 排除双宿主，最后按 §41 分辨信令、ICE 和降码率 | 每个方向复制 20 次，旧文本不得误粘贴。正常启动仅一个宿主。单宿主直连和中继各连续 15 分钟，无非预期断开或 ICE 重建 |
| P0 本轮，T+1～2 天 | 17、24 | T09、T15、T36 合并看 §17、28 的续传、退出协调、安装回滚和服务恢复 | 正常升级后版本一致。短暂占用解除后能完成。超时或取消不换文件。43 可恢复，44 留存备份且不自动拉起 |
| P0 本轮，T+2～3 天 | 8、14、19、21、25、26、28、29 | §29、33、34、37、40 依次测中继预算、弱网和并发文件。WGC 回退数据与 §31 共用 | 同路径对照首帧、清晰度、队列、文件校验和重连。每组观察 10 分钟，检查是否周期性降档、采集切换或断开 |
| P0 发版前，环境就绪后 1～2 天 | 4、11、14、25、26 | §31 核对 R5 430 硬编、采集、输入及安全软件事件。正式签名和厂商复核另需证书与授权 | 保持防护开启。失败时软编继续出帧，不能反复黑屏或出现双光标。存档签名、编码器、采集和输入日志 |
| P1 原网络可用时 | 15、27 | T07 随 §32、35、38 分同网、跨网、IPv6 记录首选路径及中继转直连。先单 STUN，再按条件测第二视点 | 分开统计首次直连、后续升级、首帧耗时和中继回退。无第二公网视点时记录缺项 |
| P1 随对应测试包 | 3、5、20 | §3 Mac 退出，§5 Windows 麦克风打包，§20 与 §42 共测 Mac 输入。T17、T31、T34 只看变更部分 | Mac 退出无异常、无残留按键，输入法组词和半角标点互不干扰。Windows 安装包和便携包分别核对驱动 |
| 新复现或相关行为变化时 | 1、2、6、7、9、10、13、16、18、22、23、33、34 | 沿用历史处理记录和版本信息。ID 13 的公告随 T01 归档 | 按具体场景重开。ID 16 是当次恢复，不能据此关闭 ID 32 |
| P2 需求确认后 | 12 | 多主控独占模式、驱动拆包、硬编能力提示及预检。单机阶段暂缓第二节点和 443 兜底 | 先提供并发带宽、用户需求和兼容性数据 |

### 单台 3 Mbps 服务器的验证顺序

测试分支的 Odesk 桌面构建默认将进程内中继网络预算设为 2.2 Mbps，原生和 Web 共用。0.4.3 发布版没有这项共享预算。先确认选中的是 TURN 中继。客户端变量改在实际发送端，改后重启对应进程，Windows 服务宿主需核对变量是否继承。浏览器测试同时更新被控端和 Web 前端。

| 组别 | 配置 | 要验证的行为 |
|---|---|---|
| A 旧策略对照 | 桌面 `MINIRTC_RELAY_NETWORK_BPS=0`、`MINIRTC_LOW_BANDWIDTH_PIXELS=0`。服务端 `ODESK_RELAY_POOL_BPS=0` | 关闭共享预算和临时像素限制。用同一编码器、画质和文件做对照 |
| B 单宿主 | 移除 A 的客户端变量，服务端保持 0 | 一路发送上限 2.2 Mbps。第二路加入后，同进程的原生和 Web 连接各约 1.1 Mbps。关闭第二路后释放份额。切回直连时不再受中继上限约束 |
| C 多宿主 | 新版信令服务设置 `ODESK_RELAY_POOL_BPS=2200000`，确认所有会话共用一个 TURN 出口 | 两台被控电脑分别中继，每路建议上限 1.1 Mbps。两端报告同一路径只计一次。同一进程的两路仍各 1.1 Mbps。离线、直连及恢复信令后复测 |
| D 弱网 | B / C 下对屏幕共享的保分辨率模式限速 | 按 §33 测阈值上下抖动、持续低码率、暂停再恢复。检查降档后文字、关键帧和静止画面。单独关闭 `MINIRTC_LOW_BANDWIDTH_PIXELS=0` 做对照 |
| E 并发 | 组合原生文件、剪贴板文件、浏览器上传与下载、更新后台下载 | 对照 §34 的预留、排队、ACK 和取消。检查两个方向的文件校验和、控制延迟和是否有传输饥饿。另做一次直连回归 |

每组静止、滚动文字、拖动窗口、播放视频各 60 秒，再传同一 10 MiB 文件，重复 3 次。比较实际接收码率、丢包、队列、帧率、分辨率、传输耗时、服务器出网、CPU 和可用内存的中位数与 P95。查看 `Native relay share`、`Web relay share`、`Low bandwidth limit`、`Web video adaptation`、`Bulk pacer` 日志。记录切换时间，预算放宽后实际码率仍需逐步恢复。

**跨宿主配置**　[Compose](../server/compose.yaml) 从 [环境文件](../server/.env.example) 读取 `ODESK_RELAY_POOL_BPS`，原生部署设置在信令服务进程。仅在多台宿主共用一个出口时配置。该项默认 0，合法范围 300000～20000000 bit/s。维护周期约 5 秒，按有效会话路径分摊，优先取被控端报告，仅向协商 `relay_budget_version=1` 的相关设备发建议。客户端取本机份额与服务端建议的较小值，各信令连接的建议 15 秒未刷新分别失效，撤销只影响发送建议的连接。旧服务仍可用本机分摊。单独关闭跨宿主功能时将服务端值改回 0 并重启服务，等旧建议过期。

**预算边界**　3 Mbps 理论出口为 375,000 B/s。常规原生发包速率上限按预算的 1.2 倍计算，2.2 Mbps 对应约 2.64 Mbps。后台更新、双向流量、TURN 封装、重传、探测和其他业务仍会占用出口。服务端只下发建议，无法强制旧客户端限速，也无法区分多个独立 TURN 出口。每路建议保留至少 64 kbps，远超负载时无法保证总和。客户端网络预算接受 300000～20000000 bit/s，0 关闭，非法值回到构建默认值。

Linux 宿主可在仓库根目录运行 [relay_sample.py](../server/tests/relay_sample.py)，把 `eth0` 换成实际出网接口。每组单独保存 CSV。脚本只读本机计数器，约 100 ms 一次，约 1 秒汇总 CPU、可用内存和发送速率。接口计数含同机其他流量，无法证明网关没有丢包，需要对照接收端。

```bash
python3 server/tests/relay_sample.py eth0 --seconds 600 > baseline.csv
```

### 下载站与中继共用出口

单台 2 核、2 GB、3 Mbps 主机可复用现有 Nginx。将 [download-zones.conf](../server/nginx/download-zones.conf) 引入 `http`，将 [download-limits.conf](../server/nginx/download-limits.conf) 引入下载域名现有的安装包静态 `location`。同一下载站的别名使用同一个 `server` 块。保留原有证书、文件目录、跨域及 Range 支持。版本清单、Web、信令和管理接口不套用。部署前先检查配置冲突并执行 `nginx -t`。本轮未操作服务器。

- 跨工作进程最多两笔并行，每笔 12 KiB/s，超限返回 429。另限制短请求的启动速率。站点限制在空闲时也生效，64 MiB 单包按 12 KiB/s 理论约 91 分钟。需要恢复原速时移除下载位置的限速引用并重新检查配置。
- 按原生常规发送上限估算，2.2 Mbps × 1.2 加两笔下载约 2.84 Mbps，仍有封装、探测和重传。下载和中继长期同机时建议先把客户端 `MINIRTC_RELAY_NETWORK_BPS` 和信令端 `ODESK_RELAY_POOL_BPS` 都设为 `2000000`，同一算例约 2.60 Mbps。它们是容量估算，不能保证瞬时总出网。使用 §34 和 A～E 的记录对照后再调高。

### 工作区新增用例与回归入口

Web 测试、服务端升级器离线检查和中继采样自检已通过。桌面打包流程未运行下列非默认 C++ 测试目标。以下步骤供相应变更验证时选用，原第 1.3 节的历史真机进度见[上表](#原计划真机测试进度)。

优先检查[本轮 8 项](#当前代码风险复核)。离线升级检查用 `python3 server/tests/updater_release_test.py`。下列 Web、`relay_budget_test`、`update_exit_timeout_test`、`portable_host_policy_test`、`mac_windows_input_test` 均已补充用例。

1. 桌面工程新增 [clipboard_session_test](../desktop/apps/desktop/tests/clipboard_session_test.cpp) 和 [portable_host_policy_test](../desktop/apps/desktop/tests/portable_host_policy_test.cpp)，MiniRTC 新增 [heartbeat_policy_test](../desktop/deps/submodules/minirtc/tests/heartbeat_policy_test.cpp)。在各自工程构建并运行同名非默认 xmake 目标。它们验证协议和策略，Windows 进程与命名管道需另测。
2. Web 在仓库根目录执行 `npm --prefix web test`、`npm --prefix web run build`。[remote-session.test.mjs](../web/scripts/remote-session.test.mjs) 增加迟到回执、丢焦点、同通道新复制和旧请求退避等用例。
3. 桌面工程运行 [update_exit_timeout_test](../desktop/apps/desktop/tests/update_exit_timeout_test.cpp) 和 [file_transfer_pacing_test](../desktop/apps/desktop/tests/file_transfer_pacing_test.cpp)，MiniRTC 运行 [relay_budget_test](../desktop/deps/submodules/minirtc/tests/relay_budget_test.cpp)，服务端运行 [signal_negotiation_test](../server/tests/signal_negotiation_test.cpp)。Web 新增额度过期、直连恢复和取消排队上传用例。
4. 桌面工程运行 [capture_backend_policy_test](../desktop/apps/desktop/tests/capture_backend_policy_test.cpp)，MiniRTC 运行 [capture_retry_policy_test](../desktop/deps/submodules/minirtc/tests/capture_retry_policy_test.cpp) 和 [direct_recheck_test](../desktop/deps/submodules/minirtc/tests/direct_recheck_test.cpp)，服务端运行 [turn_credentials_test](../server/tests/turn_credentials_test.cpp)。它们覆盖策略、协商及下发，驱动和网络需另测。
5. 在有本地操作途径且可回退的测试机上按 §42 → §36 → §41 → §17、28 → A～E → §31 → §38 验收。Windows 需要两份版本递增的签名安装包，起始版本应含新版升级器，目标版本应含新版安装器。另测旧版升级到新版，记录两端和服务端版本、路径与时间差。
6. 桌面工程运行 [mac_windows_input_test](../desktop/apps/desktop/tests/mac_windows_input_test.cpp)，覆盖左右 Ctrl、心跳、取消、连续组合键、Command、Option 和半角标点。Web 用第 2 项命令检查组合键共用 Ctrl、等待期间按 Win 及发送失败。再做 §3、5、20、42 的真机回归，同步登记本机键位、互换开关、双方输入法、连接路径和版本。
7. Mac 上运行 [macos_video_shutdown_test](../desktop/apps/desktop/tests/macos_video_shutdown_test.mm)，检查旧通知在停止、重启和析构后均无效，新调度器仍能正常合并画面请求。此用例不覆盖完整的 AppKit 和 Slint 退出链路。

### 上一轮本地回归记录（不覆盖本轮改动）

- `npm --prefix web test` 校验协议并运行 10 个测试。覆盖协商大小、UTF-8、空文件、确认窗口、重试、前端会话丢失、旧通道和过期指标。`npm --prefix web run build` 已通过。
- 新增 [relay_budget_test](../desktop/deps/submodules/minirtc/tests/relay_budget_test.cpp)、[capture_backend_policy_test](../desktop/apps/desktop/tests/capture_backend_policy_test.cpp)、[update_exit_timeout_test](../desktop/apps/desktop/tests/update_exit_timeout_test.cpp)。本机 Zig C++17 独立编译运行通过，QoS 测试替换日志宏。Windows 升级器主流程及平台层已编译为目标文件。
- 修正 `ControlType` 的底层类型以允许拒绝未知整数，编号不变。`wire_test` 调试和优化构建都通过。同步修复光标形状、局域网连接提示、状态交换和 Windows HDR 目录可见性回归。
- 上一轮本地回归未覆盖整套桌面构建、真实图形采集、UAC 安装、跨设备剪贴板或服务器压测。上述数值属于配置、策略测试和验收目标。

---

## 1. Windows 被控记录突然消失、没有数据

**现象**

- Windows 端被控记录/最近连接预览无数据，像是历史记录突然消失。

**根因**

- `thumbnail.cpp` 在 Windows 上直接使用普通路径处理缩略图和连接记录。
- 便携版或深层数据目录下，`incoming-<hash>.json`、缩略图元数据临时文件等路径可能超过 Windows `MAX_PATH`，导致保存或读取失败。

**修复**

- 提交：`8bbf974 fix(history): 修复 Windows 长路径下被控记录保存与读取失败`
- 修改：[thumbnail.cpp](../desktop/apps/desktop/src/thumbnail/thumbnail.cpp)
- 为 Windows 引入扩展长度路径前缀，覆盖：
  - 目录打开；
  - 元数据临时文件写入和重命名；
  - 记录读取；
  - 缩略图写入、删除和遍历。

**后续验证**

- 在便携版、深层目录、较长用户名路径下重新连接一次，确认最近设备记录和缩略图都能写入并可再次读出。
- 若仍无数据，检查 `%ProgramData%` / 便携目录下 `host/thumbnails/` 是否可写。

---

## 2. 移除自动画质偏好后编译失败

**现象**

- CI 构建失败。

**根因**

- 删除三档手动画质偏好后，`controller_session.cpp` 仍引用已移除的 `PreviewSubscription::preference` 字段，导致编译错误。

**修复**

- 提交：`bebde03 fix(cli): 修复自动画质偏好移除后的编译失败`
- 改为统一使用 Balanced 自动降级策略，并同步 CLI 预览说明为自动适配文案。

**状态**

- ✅ 已修复并推送，CI 验证通过。

---

## 3. Mac 退出时报异常

**现象**

- Mac 控制 Windows 后退出客户端，系统报告异常/崩溃。

**根因**

- 本地缺少上游 Slint 的定时器销毁补丁。
- 定时器销毁时仍可能触发挂起回调，主线程 `slint_callback_call` 访问已释放的回调，导致退出/断开时崩溃。

**修复**

- 提交：`59fd0b0 fix(macos): 补齐 Slint 定时器销毁回调补丁`
- 同步上游 `6d3d2859` / `1.19.1-timer-destruction.patch`：定时器销毁时取消挂起回调。

**状态与后续验证**

- 🟡 上述补丁已在仓库中。本轮另改 [退出顺序](../desktop/apps/desktop/src/gui/application/gui_application.cpp) 和 [托盘回调](../desktop/apps/desktop/src/platform/macos/gui/tray/mac_tray.mm)，待 Mac 真机确认。退出时让排队的 UI 回调失效，停画面调度、键盘监听与文件选择，趁连接仍可用释放按键和鼠标，再关闭会话。保留退出轮询直至会话清理完成。
- 分别在播放画面、拖动或按住组合键、文件选择器打开、刚断线时退出，交替使用 Cmd+Q 和托盘退出，重复 10 轮。检查崩溃报告、进程残留和远端卡键，再测升级退出。关闭主窗口时按原托盘偏好验证是否保留后台。

---

## 4. Windows 被控端远程使用中卡死、屏幕闪烁

**现象**

- Mac 控制 Windows 时：
  - 被控 Windows 屏幕一闪一闪；
  - 用着用着卡死，鼠标键盘无反应；
  - 日志中看到 `SendInput ... err=31`、输入队列持续积压；
  - 老 Radeon 显卡机器上画面明显卡顿/闪烁。

**根因（早期版本）**

1. **输入路径**
   - 旧输入注入逻辑在遇到高权限窗口/托盘菜单时返回 `error=31`，反复重试，输入队列阻塞，客户端表现为卡死。
2. **视频链路**
   - 老 AMD 显卡硬件 H.264 编码初始化失败，回退 `OpenH264` 软件编码，但仍按较高帧率运行，过载。
   - 视频准入持续丢帧、帧丢弃阈值较紧、LAN pacing 频繁切换、首次连接 UDP 受阻后退化 TCP 队头阻塞等叠加，导致周期性闪烁。
3. **输入残留**
   - 断连/恢复时存在残留帧等问题。

**修复**

- 提交：`1048af4 fix(desktop): 同步上游 v1.7.13 视频与输入稳定性修复`
- 主要内容：
  - MiniRTC 同步到 `ba4208a`，保留本地零码率保护和共享库构建补丁；
  - 统一自动视频画质适配、300kbps 起步，移除三档手动偏好；
  - 移植上游 `2d03c5e3`：按目标进程完整性路由 Windows 输入；
  - 移植上游 `f6a83539`：恢复/断开残留帧清理；
  - 同步本地化与测试。
- 相关：`59fd0b0` 修复 Mac 退出异常。

**状态与遗留**

- 🟡 代码已修复并进入 `v0.2.0-20261218`；早期日志对应的是 `v0.1.0-20261217`。
- AMD R5 430 在 `v0.1.0-20261218` 仍有卡住的反馈。上一版日志记录了 `SendInput` 错误 31。360 告警与输入失败是否同因见 §11 的 T08 记录。
- 该机器硬件编码失败、只能软件编码的问题仍存在，后续单独优化。

---

## 5. 打包缺失 VB-CABLE 虚拟麦克风

**现象**

- Windows 安装/便携包相对上游缺少虚拟麦克风相关组件，麦克风功能不完整。

**根因**

- NSIS 安装包和便携包清单未重新纳入 `VBCABLE_Driver_Pack46.zip`，安装阶段也未调用内置驱动准备命令。

**修复**

- 提交：`0454e9a fix(windows): 打包补齐 VB-CABLE 虚拟麦克风`
- 修改：
  - [nsis_script.nsi](../desktop/apps/desktop/scripts/windows/nsis_script.nsi)：重新纳入 `VBCABLE_Driver_Pack46.zip`，安装阶段调用内置显示/音频驱动准备命令；
  - [desktop-build.yml](../.github/workflows/desktop-build.yml)：便携包清单加入 `VBCABLE_Driver_Pack46.zip`。

**状态与后续验证**

- 🟡 本轮在 [安装包脚本](../desktop/apps/desktop/scripts/windows/pkg_x64.ps1) 和便携包工作流中调用 [驱动校验脚本](../desktop/apps/desktop/scripts/windows/verify_vb_cable.ps1)。从安装脚本读取固定 SHA-256，增量构建也重新放入驱动，检查主程序内嵌脚本和便携包根目录。安装器在变更旧安装前拒绝缺失或空的驱动包。源码 ZIP 和资源清单已静态核对，未生成或运行成品。
- 测全新安装、覆盖升级和便携包完整解压。确认 `VBCABLE_Driver_Pack46.zip` 与主程序同目录。另在副本中移除或损坏 ZIP，验证打包检查拒绝异常产物，缺包时检查 `VB-CABLE` 日志。
- 在无驱动和已装驱动的 Windows 上分别试用麦克风转发，覆盖拒绝提权、允许安装和要求重启三条路径。被控端选虚拟麦克风实际录音回放，并确认原默认播放设备未被改掉。

---

## 6. Web 连接密码明文持久化、可在代码中读取

**现象**

- Web 端勾选记住密码后，会以明文写入浏览器 `localStorage` 的 `odesk.credentials`；
- 密码在 React state / DOM input 的 `value` 中可被获取。

**根因**

- 本地实现新增了记住密码逻辑，与上游“仅会话内存保留密码”的设计不一致。

**修复**

- 提交：`ab383cc fix(web): 不再在浏览器持久化连接密码`
- 改动：
  - 删除 `web/src/credentials.ts`；
  - 移除记住密码和 `localStorage` 持久化；
  - 连接页不再回填密码，最近设备仅保留设备 ID；
  - 退出/断开时清理会话密码；
  - 自动清理旧版遗留凭据键。

**说明**

- 连接过程中密码仍需存在于当前页面内存中完成信令认证，这是正常行为；已不再落盘或跨会话持久化。
- `localStorage` 中旧版 `odesk.credentials` 会自动清理。

---

## 7. Web 相对上游的功能缺口

**现象**

- 本地 Web 与上游 `crossdesk-web-client` 存在功能和协议差异。

**修复**

- 提交：`5695688 feat(web): 同步上游 TURN 与虚拟鼠标功能`
- 同步内容：
  - 上游 `d969865`：Web 仅使用 STUN，中继候选由被控桌面宿主统一收集；
  - 上游 `4007c1e`：虚拟鼠标中键点击、长按拖拽；
  - 上游 `8774458`：虚拟鼠标半透明圆角样式，对齐移动端；
  - 画质偏好改为自动平衡模式，移除失效的手动画质选项；
  - 补齐 `odeskWire.ts` 枚举和流名契约。

**验证**

- `npm run check:wire`、`npm run build` 通过。

---

## 8. Web 卡顿、2K 分辨率被降级

**现象**

- Web 端重新部署/升级后性能不如旧版本：
  - 2K 被降到低分辨率；
  - 画面卡顿，QoS 反馈短暂断档后画质骤降；
  - 截图出现 9fps 左右、标称目标仍为 30fps。

**根因**

1. Web 端连接后默认下发 `quality=1`（中档），`video_bitrate.cpp` 把最大像素硬限制为 `1920×1080`，2K 无法保持。
2. Web 通道创建 `ResolutionAdapter` 时未传入 HEVC 协商标志，无法走 H.265 屏幕内容高细节 Balanced 路径。
3. Web QoS 反馈断档 5 秒后会直接触发兜底，码率瞬间降到约 500kbps，导致分辨率骤降。
4. 运行中的 Windows 宿主客户端还是旧版本，不包含上述宿主侧修复；Web 前端更新不能单独解决宿主降档问题。

**修复**

- 提交：`9de4e0d fix(video): restore 2K Web quality and smooth QoS fallback`
- 改动：
  - `web/src/SessionView.tsx`：默认画质改为高 `quality=2`，移除连接后强制下发 `quality=1`；
  - `resolution_adapter.h`：增加 `SetHevc()`；
  - `datachannel_transport.cpp`：按协商结果传入 HEVC 标志，启用高细节 Balanced 路径；
  - `web_qos_controller.cpp`：反馈过期宽限从 5 秒延长到 15 秒，断档时平滑衰减码率，避免直接砸到 500kbps；
  - 更新 Wire 契约并通过 `npm run check:wire`、`npm run build`。
- 部署：
  - 已上传最新 `web/dist` 到服务器 `/opt/odesk/web`，旧版本备份；
  - 公网 `https://odesk.online` 已引用新资源 `assets/index-C-xdmkMk.js`；
  - Windows 宿主修复已包含在 `v0.2.0-20261218` 客户端包中。

**原 T04、T10 的 Web 2K 检查方法**

- 宿主包含 `9de4e0d` 后可从日志 `Web negotiated video settings: quality=2` 确认选择。带宽充足时核对 2K 实际尺寸。当前只在 §33、34 的弱网组观察降档、反馈中断后是否骤降到 500 kbps 以及恢复过程。

---

## 9. 旧 IP:8443 残留入口

**现象**

- 服务器上仍保留 `IP:8443` 的旧兼容入口，与正式域名入口并存。

**处理**

- 停用 `/etc/nginx/conf.d/odesk-web.conf`；
- 原配置备份为 `/root/odesk-web-8443.conf.bak-20261218-134315`；
- `nginx -t` 通过后执行 `nginx reload`；
- 确认 8443 不再监听，`https://odesk.online` / `https://www.odesk.online` 正常。

**结论**

- ✅ 统一走域名入口，旧 IP 直连入口已停用。

---

## 10. Windows 远程控制窗口顶栏闪白、全屏跳动

**现象**

- 本机控制远端窗口时，点击本机托盘/小窗再回到被控画面，顶部标题栏出现白条闪烁；
- 全屏后白条更明显，底部/顶部有跳动。

**根因**

- 旧实现使用 DWM 扩展标题栏 + `DWMWA_CAPTION_COLOR`，在窗口激活/失活时重绘原生 caption 区域导致闪白；
- 全屏时隐藏 Slint 标题栏，只剩 DWM 区域和 1px 裁剪处理，白条和跳动更明显。

**修复**

- 提交：`6a723de fix(windows): sync Slint session titlebar and work-area fit`
- 改动：
  - [stream_window.slint](../desktop/apps/desktop/src/gui/ui/stream_window.slint)：新增 `WindowsCaptionButton`，Slint 完整绘制 Windows 标题栏和最小化/最大化/关闭按钮；
  - [stream_titlebar.cpp](../desktop/apps/desktop/src/platform/windows/gui/stream_titlebar.cpp) / `.h`：移除 DWM 扩展 caption 与焦点重绘路径，保留 `WS_THICKFRAME` 缩放边框，处理 `WM_NCCALCSIZE` / 窗口最大化几何；
  - 新增 [window_work_area.h](../desktop/apps/desktop/src/gui/application/window_work_area.h) 并接入窗口定位/work area 适配；
  - 同步全屏/多屏/DPI 几何修正。

**发布状态**

- ✅ 已发布 `v0.2.0-20261218`：
  - tag / GitHub Release 正式化；
  - `latest` tag 与 Release 资产同步；
  - 网站下载资产和 `version.json` 更新；
  - 管理后台公告已发布。

**原 T09 的窗口回归场景（归档）**

- Windows 100% / 125% / 150% 缩放、多屏、全屏切换、托盘和小窗焦点切换。自动更新单独见 §17、28。

---

## 11. AMD R5 430 被控机卡住 + 360 报木马（未完全解决）

**现象**

- AMD R5 430 被控机使用最新打包（版本串 `v0.1.0-20261218`，实际包含最新代码）仍出现：
  - 远程画面卡住，显示帧率 1fps、分辨率 576×324；
  - 客户端统计：视频入站约 2.5Mbps，输出约 11kbps，丢包 0%；
  - 被控端编码器为 `OpenH264 (H.264)`；
  - 键鼠输入无效，看起来“输出、输入、网络信号都没有”；
  - 安装/使用过程中 360 报木马，告警为 `HEUR/QVM202.0.24C5.Malware.Gen`，路径位于 `odesk-win-x64-...zip\odesk-win-x64-...`。

### 11.1 卡住的证据与根因判断

来自诊断包 `Odesk-diagnostics-20261218-084335-win`（版本 `v0.1.0-20261217`，同一台 AMD R5 430）：

- 主机没有整体崩溃：
  - DXGI 捕获成功：`adapter='Radeon R5 430'`、`sampling desktop at 60 fps`；
  - Odesk 日志和 RTC 会话持续运行到诊断导出时刻。
- 键鼠注入从 `08:40:32` 起持续失败：
  - 用户桌面路径：`SendInput failed ... err=31`；
  - 服务会话助手路径：`send_input_failed`、`code=31`；
  - 输入排队 `queue_ms=11963` 后仍失败；
  - 会话状态为 unlocked、Default 桌面可接收输入，但 `SendInput` 仍返回 `ERROR_GEN_FAILURE(31)`，这条错误本身无法确定是否由安全软件或驱动引起。
- 画面 1fps / 576×324 / 低输出码率：
  - 键鼠输入进不去，桌面画面长期不变；
  - 发送端反复命中 `Freeze resolution for static content`，进入静态内容低帧率/低分辨率保持状态；
  - 网络丢包 0%，入站仍有视频流量，说明不是网络完全断开，更像输入失效 + 静态画面降档。
- 旧 AMD 硬件编码问题叠加：
  - `Media Foundation (H.264, HW)`、`AMD Media Foundation (H.264, D3D11)` 初始化失败；
  - 回退 `OpenH264` 软件编码；
  - host 日志持续 `Video admission blocked`，性能余量小。
- 注意：现有完整日志来自 `v0.1.0-20261217`；截图是 `v0.1.0-20261218`，若新版再次复现，需要导出新版诊断包确认是否仍是同样的 `error=31`。

### 11.2 360 报毒原因

- 告警 `HEUR/QVM202.0.24C5.Malware.Gen` 属于 360 QVM 启发式告警，不是明确命中某个已知病毒家族。
- 抽查 CI 发布包 `v0.2.0-20261218` 的 Authenticode 签名结果为 `NotSigned`；当前 Windows 正式 tag 发布流程不自动签名，只在手动触发勾选 `sign_windows_test` 时走 SignPath 测试签名。
- 包内包含高风险启发式特征组件：
  - `odesk_service.exe`；
  - `odesk_session_helper.exe`；
  - `odesk_privacy_cursor_helper.exe`；
  - `odesk_privacy_window.dll`；
  - `odesk_unlock.dll`；
  - `usbmmidd_v2` 虚拟显示器驱动；
  - `VBCABLE_Driver_Pack46.zip` 虚拟声卡驱动。
- 旧版安装告警和会话内输入失败分别留档。仅凭启发式告警、签名状态或错误 31 无法判定误报，也不能认定两者同因。

### 11.3 已尝试的处理

- 代码层已同步 `1048af4` 的输入完整性路由、自动视频适配和残留帧清理；
- 已发布 `v0.2.0-20261218`（包含 Web 2K 修复和 Windows 标题栏修复）；
- 旧诊断包与截图版本不同。T08 按现场条件跟进，现有材料无法确认新版签名包的结果。

### 11.4 T08 现场记录与发布跟进（编码器退避见 §31、§40）

**仅在原机复现或有对应版本记录时核对**

1. 保持原机防护开启。核对安装包版本、签名、告警对象、隔离记录和发生时间。记录安装阶段与会话阶段各自的结果。
2. 对齐同版本的 `SendInput`、会话助手和系统事件。检查同一时段有无防护拦截、驱动重置或系统异常。缺失对应事件时保留原因未定。
3. 输入恢复后若画面仍持续低帧率，按 T03、T06 查静态保持、采集和 `Video admission blocked`，共用同一份诊断包。

**中期发布修复**

1. **Windows 正式代码签名**
   - 给 CI tag 发布流程接入正式签名证书（SignPath 或自有 Authenticode 证书）；
   - 签名对象：`Odesk.exe`、`odesk_service.exe`、`odesk_session_helper.exe`、`odesk_privacy_cursor_helper.exe`、`odesk_privacy_window.dll`、`odesk_unlock.dll`、updater/uninstaller，以及 installer 本身；
   - 便携包需对所有 PE 签名后再压缩；
   - 发布校验增加 `Get-AuthenticodeSignature` 检查。
2. **提交 360 误报申诉**
   - 通过 360 误报反馈入口上传签名后的安装包/zip 和文件哈希；
   - 记录申诉编号和厂商对该版本的复核结果。
3. **降低启发式触发面**
   - 评估把 `VBCABLE_Driver_Pack46.zip`、`usbmmidd_v2` 从主安装包拆为“按需下载/明确授权安装”的可选驱动；
   - 保留版本信息、公司名、产品名，避免无签名/无元数据二进制；
   - 若仍有告警，按版本保留样本哈希和厂商回复。
4. **旧 AMD 软件编码优化**
   - 对 `OpenH264` 软件编码场景增加低配策略（如上限 30fps、根据 CPU/编码队列动态降级）；
   - 确认输入恢复后静态内容退出 hold，分辨率能从 576×324 恢复。

**验收标准**

- 原机防护开启时，远程鼠标、键盘、点击、拖拽均可用。
- 360 不再拦截/隔离 Odesk 组件；
- 新版安装包/便携包在 360 下不再报 `HEUR/QVM202.0.24C5.Malware.Gen`；
- 画面可从静态保持恢复到正常帧率和分辨率。

---

## 12. 多控制端连接模式说明（非故障）

**结论**

- 当前客户端是**多对一**，不是一对一独占；你控制某台电脑时，其他通过鉴权的控制端仍可同时接入。

**实现依据**

- 被控端按 `remote_id` 维护多个控制端会话、显示选择和输入状态；
- `other_controllers_connected` 用于通知控制端存在其他控制者；
- 自动隐私屏只在首个控制端接入时触发；
- 断开锁只在所有控制端都断开后执行；
- 服务端传输层同一宿主支持多个 guest 会话，第二控制端不会替换原始默认路由。

**边界**

- 新控制端仍需通过设备 ID/密码、可信设备等鉴权；
- 多个控制端选择同一显示器时输入会互相影响；
- 局域网连接管理器资源边界（架构文档）：最多 24 个通道、未认证最多 16 个、异步密码验证与 Peer 准备各最多 2 个任务、同时准入的准备中/已认证会话最多 8 个；
- 当前没有“仅允许单个控制端/独占控制”的开关。

**后续可选**

- 如果产品需要独占模式，需新增“仅允许一个控制端”策略和宿主端准入仲裁；目前未排期。

---

## 13. 本端消息推送记录全部看不到，被控端能看到公告（已定位并修复）

**根因（2026-12-18 定位）**

- Windows 安装版启用后台服务后，GUI 进入 `managed_host_frontend_` 模式；该模式不再直接连接信令，而是通过本地宿主通道接收 `status` 心跳。
- `local_host_application.cpp` 在处理 `status` 和 `detached` 时只更新了 `signal_connected_` / `device_presence_cache_`，**漏掉了 `announcements_.SetConnected(online)`**。
- `AnnouncementInbox::TakePendingRequest()` 要求 `connected_ == true` 才会生成 `announcements_list` 请求，因此托管前端模式下公告请求从未发出，消息中心永远为空；而独立/非托管运行（或旧版本/被控端独立界面）会走 `PeerEventHandler::OnSignalStatus`，其中调用了 `SetConnected`，所以能看到公告。
- 该问题与账号、服务端公告数据、缓存无关，是 Windows 托管前端的状态同步遗漏。

**修复**

- `AnnouncementInbox::SetConnected` 增加幂等保护（状态未变化不重复 `BeginCatalog()`），避免每次 250ms 状态心跳重置分页。
- `local_host_application.cpp`：
  - `op == "detached"` 时调用 `announcements_.SetConnected(false)`；
  - `op == "status"` 计算出 `online` 后调用 `announcements_.SetConnected(online)`，与 `signal_connected_` 保持一致。
- `5806ac5` 已进 0.3.0。现有代码保留两处连接同步。T01 不单独重排，以下保留重挂后再次出现异常时的排查依据。

**原排查记录（保留）**

**现象**

- 本端 Odesk Windows 客户端打开“消息”弹窗后列表为空白，没有显示任何历史消息或公告；
- 弹窗右上角仍显示“全部已读”和关闭按钮，界面没有报错提示；
- 同一时间家里被控端可以看到公告，说明服务端公告数据和发布流程本身是正常的；
- 截图：本地客户端主界面切到桌面墙，消息面板为空。

**修复前的排查假设（已由上述提交替代）**

- 以下是当时的备选方向。当前已有连接同步修复。
- 问题更像是**本端客户端/账号/网络链路**没有拉到或没有渲染公告，而不是服务端公告不存在：
  - 可能方向一：本端公告拉取接口请求失败、返回空，或当前登录账号/设备 ID 与公告可见范围不匹配；
  - 可能方向二：本端与家里的客户端版本不同，旧版本消息中心缺少公告拉取/展示逻辑，或本地缓存/已读状态把记录过滤掉；
  - 可能方向三：本端连接服务器地址/域名、登录态或 WebSocket 推送订阅异常，导致只显示空列表；
  - 可能方向四：本端或服务端返回的公告数据格式/时间/分页字段导致渲染过滤为空。

**原 T01 排查步骤**

1. 对比本端与家里被控端的客户端版本、登录账号/设备 ID、连接服务器地址（域名与端口）以及系统时间。
2. 在本端抓取消息中心打开时的公告接口/推送日志，确认请求是否发出、返回码、响应体是否为空。
3. 检查本地消息缓存、`localStorage`/配置文件、已读状态和筛选条件，确认不是被“全部已读”或缓存损坏误清空。
4. 核对服务端管理后台公告列表和可见范围配置，确认公告已发布且对本端账号/设备可见。
5. 若接口本身正常但界面仍为空，检查客户端消息列表的排序/过滤/渲染逻辑以及空态分支。
6. 修复后分别在本端和家里被控端回归：历史公告、新发布公告、已读/未读状态、重启后恢复均正常。

**验收标准**

- 本端消息中心能显示已发布公告；
- 新公告发布后本端能正常收到并展示；
- 与家里被控端的可见结果一致，且切换账号/重启客户端后不丢失。

---

## 14. 刚连接能维持 1920×1080，随后很快降到 1696×954（历史现象，见 §29、31、33）

**现象**

- 远端画面刚打开时能维持 `1920×1080` 一段时间，随后很快掉到 `1696×954`。
- 截图中的状态：
  - 控制端 `v0.2.0-20261218`（NVDEC H.264），被控端 `v0.1.0-20261218`（OpenH264 软件编码）；
  - 采集方式 `GDI`；
  - 分辨率 `1696×954`，显示帧率 `31fps`；
  - 视频入站约 `4.1Mbps`，输出约 `18kbps`，丢包率 `0%`；
  - 连接延迟约 `18ms`，连接模式 `中继(UDP)`，加密开启。

**代码侧关键事实**

- `1696×954` 正好是 `1920×1080` 经过 `ResolutionAdapter` 一次 0.88 线性降档后的结果：
  - `kDownscaleStep = 0.88`，`GetNextLowerResolution()` 会按源分辨率比例生成下一档；
  - 也就是说这不是随机花屏，而是自适应分辨率策略主动降了一档。
- Balanced 屏幕内容策略不是优先保分辨率：
  - 1080p@30 在 Balanced 屏幕运动预算下推荐码率约 `6.8Mbps`，起用门槛约为 `4.08Mbps`；
  - 720p@30 推荐约 `3.2Mbps`，起用门槛约 `1.92Mbps`；
  - 目标码率介于两档之间时，会按比例插值到中间分辨率（约 1696×954 附近）。
- `kBandwidthResolutionStartupGraceMs = 5000`、`kBandwidthMappingStabilityMs = 2000`：
  - 连接初期不会立刻按带宽估计降档，通常先维持/上探高分辨率；
  - 宽限期和稳定性确认结束后（大约数秒），才会执行带宽分辨率降档。
- 另一个降档入口是编码侧 `MaybeDegradeResolutionOnEncodeTime()`：
  - 当编码队列延迟、丢帧率、pacer 拒绝率或编码帧率持续不达标时，直接按 `0.88` 步长降一档，并打印 `Adaptive resolution downgrade`。

**原因分析（按可能性排序）**

1. **中继 UDP 路径的可用码率预算不足（最可能）**
   - 截图显示走 `中继(UDP)`，入站约 `4.1Mbps`、丢包 `0%`、延迟 `18ms`；
   - 网络本身没有丢包，但 1080p@30 Balanced 推荐约 `6.8Mbps`，且 4.1Mbps 是包含音频/FEC/协议开销的总入站码率，真正分给视频的 media budget 更低；
   - 启动宽限期结束后，策略按约 3~4Mbps 的视频预算映射出 `1696×954`，正好降一档。
   - 如果直连/P2P 或中继带宽足够，分辨率应能保持 1080p。
2. **被控端 GDI 采集 + OpenH264 软件编码顶不住 1080p@30（很可能叠加）**
   - 截图明确显示 `采集方式 GDI`、`被控端编码器 OpenH264 (H.264)`；
   - GDI 是 CPU 截图路径，老 AMD R5 430 又没有可用硬件 H.264 编码器，1080p 下容易触发编码队列延迟/丢帧和 `Video admission blocked`；
   - 一旦编码侧持续压力，`MaybeDegradeResolutionOnEncodeTime()` 会主动降一档到 1696×954 来保帧率。
   - 截图中帧率仍约 31fps，符合“牺牲一点分辨率换稳定帧率”的 Balanced 逻辑。
3. **启动阶段先上探原生分辨率，宽限期后回落**
   - 初期可能先维持/上探到 1920×1080，几秒后带宽/编码稳定性确认完成才开始降档，所以表现为“刚打开能撑一会，然后突然掉下来”。

**待确认的日志关键词**

需要复现时导出控制端和被控端最新诊断包，重点看被控端 `minirtc.log` 和 `odesk.log`：

- `Bandwidth resolution downgrade`：确认是否是中继带宽预算映射触发；
- `Adaptive resolution downgrade`：确认是否是 GDI/OpenH264 编码队列或帧健康压力触发；
- `Video admission blocked`：编码/发送准入是否持续拒绝；
- `Windows capturer: using GDI` 以及之前是否有 `DXGI init failed` / `WGC init failed`：确认为什么退化到 GDI；
- `Video settings` / `Web negotiated video settings`：确认当前画质、帧率和编码器协商；
- ICE 路由日志：确认为什么走中继 UDP 而不是直连/P2P。

**修复/优化方向（待排期）**

1. 先做 A/B：同一对机器同一网络下对比“中继 vs 直连”：
   - 如果直连能稳定 1920×1080 → 重点处理中继带宽/路由与 Balanced 1080p 门槛；
   - 如果直连也掉 → 重点处理 GDI 回退与 OpenH264 软编压力。
2. 修复或规避 GDI 回退：查明 DXGI/WGC 初始化失败原因，优先恢复 DXGI/WGC 采集；GDI 只作为兜底。
3. 对老 AMD/OpenH264 软件编码场景设置更低过载保护（如 30fps 上限、编码队列阈值/降档前先降帧率、避免一刀切先降分辨率）。
4. 评估 Balanced 屏幕内容的 1080p 门槛与中继场景策略，避免网络 0 丢包时仍因带宽预算不足快速降分辨率。
5. 如需严格保证 1080p，可提供“分辨率优先”策略，但需接受帧率下降或码率上升的代价。

**验收标准**

- 同网络直连下能稳定保持 1920×1080；
- 中继下如确实受带宽限制，应在日志中明确可解释的降档原因，且不出现短时间先 1080p 再突然掉的抖动体验；
- GDI 不再是默认采集路径，OpenH264 1080p 不持续触发 `Video admission blocked`。

### 14.1 18:08 诊断包复核（2026-12-18 18:08）

诊断包：`Odesk-diagnostics-20261218-180851`

**日志中的实测事实**

1. **被控端显示模式在 17:59:33 变为 1920×1080**
   - 白天此前所有会话都是 `Local display [1:DISPLAY1] 1600x900`；
   - 17:59:33 `Remembered attached display mode: 1920x1080`，此后捕获源为 1920×1080。
   - 这解释了“设置了一下”后分辨率上限变成 1920×1080，之前捕获源本身只有 1600×900。
2. **截图里的 1920×1080 30fps 是静态画面的短暂状态，不是真正稳定**
   - 截图统计：视频入站仅约 `69kbps`、输出约 `8kbps`、丢包 0%，说明当时桌面几乎完全静止；
   - host 日志 18:02:45 升级探针到 1920×1080 成功，18:02:47 进入 `Hold static-content bandwidth downgrades ... current=1920x1080`，静态内容保持逻辑阻止了降档；
   - 18:02:57 离开静态保持后马上出现：
     `Bandwidth resolution downgrade: bitrate=2345226 mapped=1536x864 1920x1080 -> 1696x954`
   - 后续继续下降：18:03:57 `1440x810`、18:04:39 `1358x764`、18:05:44 `712x400`、18:08:53 `672x378`。
   - 也就是说：**截图发生在静态保持的窗口内；同一份日志之后已经重新降档，并非真正稳定在 1080p30。**
3. **本地宽带不是瓶颈，瓶颈在端到端的中继路径**
   - 测速截图：下载 `58.14Mbps`、上传 `50.39Mbps`、ping `9/23/13ms`、抖动 `2.89ms`；
   - host 日志显示 ICE 选中 `relay/udp`：
     `Selected ICE path: local=relay/udp remote=srflx/udp`
     `Traversal using relay server`
     并且后台直连探测 30 秒未能切到直连；
   - BWE 实际估计码率只有约 `2.35Mbps`（触发降档时的 `bitrate=2345226`），远低于 1080p@30 Balanced 推荐约 `6.8Mbps`，因此一旦离开静态保持必然降档。
4. **DXGI 启动后约 4 秒退化到 GDI，WGC 也失败**
   - 18:00:13 `Windows capturer: started DXGI`；
   - 18:00:17.633 `DXGI: requesting cursor-free capture for monitor 0`；
   - 18:00:17.665 `Windows capturer: advancing from DXGI to the next capture backend (last progress 563 ms ago, reset pending=true)`；
   - 18:00:17.695 `WGC: initialize session 0 failed, ret=86`；
   - 18:00:17.698 `Windows capturer: started GDI`。
   - 18:02:31–18:02:34 的会话同样重复一次 `DXGI → WGC 失败 → GDI`。
   - 也就是说：**每次开始捕获约 3~4 秒后，DXGI 在切换到无光标捕获时停滞，WGC 初始化又失败，最终退回 GDI**。
5. **老 AMD 软件编码压力持续存在**
   - `Media Foundation (H.264, HW)` 与 `AMD Media Foundation (H.264, D3D11)` 初始化均失败，回退 `OpenH264 (H.264)`；
   - 日志持续出现 `Video admission blocked`（如 18:02:13 rejected=4）；
   - `Resolution upgrade probe failed ... reason=low_frame_rate fps=28/29 capture_fps=30 required_fps=30` 多次出现；升级探针长期失败，导致分辨率被压在低位；
   - 多次 `Keyframe budget retry`，关键帧预算不足时缩减尺寸，进一步压低实际分辨率。
6. **切换画质/设置会短暂把分辨率拉回 1080p**
   - 18:00:41 `Live video settings: quality=2, fps=30` 触发升级探针，短暂到 1920×1080；
   - 18:04:51 quality=1、18:05:04 再切回 quality=2，又触发一次重协商/升级；
   - 这解释了“只设置了一下，看起来又好了”，但本质只是重发 Video settings 触发重新上探，带宽和 GDI/软编瓶颈没变。
   - 另：设置面板截图显示选了 `60fps`，但 host 实际收到的 `Video settings` 仍是 `fps=30`（Balanced 有效上限 30fps），设置项与实际生效值存在不一致，待确认是否为 UI 残留选项或未应用。

**修正后的根因判断**

不是“随机又好了”，而是三个因素叠加造成了看起来矛盾的体验：

1. **端到端中继 UDP 带宽只有约 2.3~4Mbps**，不足以支撑 1080p@30 的动态屏幕内容；
2. **老 AMD R5 430 + DXGI 约 4 秒后退回 GDI + OpenH264 软件编码**，编码/采集链路持续吃紧，升级探针因 29fps<30fps 等低帧率失败；
3. **静态内容 hold 逻辑**在桌面静止时把分辨率锁在 1920×1080（实际视频码率仅 69kbps），一旦画面动起来或离开 hold 就按低带宽预算降到 1696×954 甚至 672×378；重新发送画质设置会短暂触发上探，制造“设置一下又好了”的假象。

**下一步处理**

1. 先隔离网络：同一网络下对比直连（LAN/公网直连）与中继：
   - 直连能稳 1080p → 重点优化中继线路/服务器带宽，或优先直连；
   - 直连也掉 → 重点修 GDI 回退和 OpenH264 软编。
2. 修复 DXGI 无光标捕获停滞：排查 `screen_capturer_dxgi.cpp:947` 附近 cursor-free 请求触发后无新帧的逻辑；同时修复 WGC `initialize session 0 failed, ret=86`（疑似 session 号/会话权限问题），避免每次会话退回 GDI。
3. 调优老 AMD 软件编码策略：
   - 允许低配机器 30fps 上限并降低 `Video admission blocked` 失败率；
   - 修正升级探针 29fps vs required 30fps 的判定抖动，避免反复失败锁死低分辨率；
   - 调整关键帧预算重试策略，避免 `Keyframe budget retry` 连续缩小尺寸。
4. 修正静态内容保持策略：低带宽下不要在静态时先锁 1080p、画面一动又骤降；应统一按可用带宽和动态内容平滑切换，避免视觉上“稳一会就掉”。
5. 确认设置面板“60fps”与实际下发 `fps=30` 的差异，让 UI 显示与实际生效策略一致。

---

## 15. AMD 被控机跨网直连不通，始终走中继（现场网络待区分，见 §32、38）

**现象**

- 该 AMD R5 430 被控机跨网络连接时一直走中继，无法直连；
- 用户自己的家用电脑和办公电脑处于不同网络时却可以直连（P2P）；
- 同局域网时（如控制端 192.168.3.70 ↔ 被控端 192.168.3.12）可以直连成功。

**日志证据**

来自 `Odesk-diagnostics-20261218-180851/host/minirtc.log`：

- 被控端网络：本地候选只有 `192.168.3.12`（IPv4，另有 1 个 IPv6 link-local 被排除）。
- 跨网控制端候选：
  - 私有 `172.18.68.86`（无法路由到 192.168.3.0/24）；
  - 公网映射 `srflx/udp 202.101.187.66`；
- 直连探测对：
  - `local=host/udp 192.168.3.12 -> remote=srflx/udp 202.101.187.66` 一直 `IN_PROGRESS`；
  - `local=host/tcp-act -> remote=srflx/tcp-pass 202.101.187.66` 未成功；
  - 30 秒 `background-direct` 探测未切换到直连；
- 唯一成功的是中继：
  - `local=relay/udp/[121.40.139.130] -> remote=relay/udp` 或 `remote=srflx/udp`；
  - 最终 `Selected ICE path: local=relay/udp remote=srflx/udp` / `Traversal using relay server`。
- 同局域网连接时（08:37、08:42、12:19）走 `host/udp` 或 `host/tcp-passive`，只确认这些局域网会话能直连。
- 每次连接 `ICE STUN sample` 只记录到 `samples=1 mapping=insufficient-samples port_pattern=unknown`，说明 NAT 映射样本不足，端口预测/打洞增强可能没有发挥作用。

**原因判断（按可能性）**

1. **被控端所在网络 NAT 严格 / 对称 NAT / CGNAT 或双层 NAT**
   - 本地 `192.168.3.12` 经 NAT 后的公网映射无法被对端稳定访问；
   - UDP 打洞和 TCP 打洞都失败，只有中继可用；
   - 该机测速为杭州华数宽带，运营商侧可能存在 CGNAT/对称 NAT，或光猫+路由器双层 NAT。
2. **该机/网络缺少可用公网 IPv6**
   - 日志只保留 1 个 IPv4 候选，IPv6 link-local 被排除，没有全局 IPv6 候选；
   - 用户家用/办公电脑可能有 IPv6 或其他更宽松的 NAT，能走直连。
3. **安全软件或防火墙影响候选路径的可能性**
   - 该机有安装告警。是否影响直连要看同一时间窗的网络事件，不能从 T08 的键鼠故障推断。
4. **控制端当前网络也有 NAT，但仅凭现象看被控端网络嫌疑最大**
   - 控制端自身也有私有地址 `172.18.68.86`，不过同一控制端能直连用户自己家/办公电脑，说明控制端侧不是唯一决定因素。

**T07 仅在原网络可用时补充记录**

1. 保留原网络配置，先看相同版本和时间窗的双方日志。家庭和单位网络分开记录，已有同环境结果可沿用。
2. 对照 WAN 地址、公网地址、路由拓扑、全局 IPv6、实际网卡和防火墙事件。地址不一致只能提示存在上游地址转换，不能单独确定运营商 NAT 类型。
3. 按 §32、35、38 区分首次选路和中继转直连，记录候选来源、可用 STUN 视点与独立复查结果。无第二视点时注明样本限制。

**验收标准**

- 被控端网络满足直连条件时，能够从 relay 切换到 P2P 直连（host/udp 或 host/tcp，或 IPv6）；
- 若网络确实为对称 NAT/CGNAT 无法打洞，应在界面和日志中明确提示原因，并走中继保障可用。

---

## 16. 文件传输“无法读取远端目录”（已恢复）

**现象**

- 远程控制本机时，打开文件传输提示“无法读取远端目录”，远端目录浏览、剪贴板等由宿主转发的会话数据无响应。

**根因**

- Windows 服务模式下 `odesk_service.exe`(SYSTEM) 启动的 `Odesk.exe --unattended-host` 持有信令与真实 MiniRTC peer；
- GUI `Odesk.exe` 是受管前端，通过本地命名管道镜像宿主会话；文件浏览/剪贴板/隐私覆盖由宿主 `ForwardUserSessionData` 转发回 GUI；
- 当 GUI 前端镜像链路（`WithController`/`SendBrowserFrame`）异常时，宿主转发返回 `-1`，表现为目录读取超时。

**现场处理**

- 完全退出 Odesk GUI（托盘退出）后重新打开，使其重新 attach 到 SYSTEM 宿主；用户确认文件传输恢复。
- 若仍异常，可重启 `OdeskService` 让宿主重新 attach（会中断当前远控连接）。

---

## 17. AMD R5 430 被控机自动更新失败（RestoreFilesFailed）

**现象**

- 用户自己的电脑自动更新正常；AMD R5 430 被控机更新到 `v0.3.0-20261218` 时，NSIS 安装器弹出：
  “未能恢复全部 Odesk 文件。请用完整安装包重新安装到原目录。 `C:\Program Files (x86)\Odesk`”。
- 安装器详细日志只到“创建文件夹: C:\Program Files (x86)\Odesk”。

**根因判断**

- 截图对应 NSIS `restore_failed` 分支（退出码 44），即 `odesk_install_files.exe` 在替换文件失败后回滚也失败。
- 该机存在 360 安全软件（见问题 11），可能在新文件写入/改名瞬间扫描锁定；原实现 Preflight 只重试 3 秒、`MoveFileW` 只重试 1 秒，且失败原因只写 stderr、不落盘，现场无法拿到具体锁定文件与 Win32 错误码。
- 同时 `Restore()` 中“依赖恢复失败时跳过恢复旧 GUI”的守卫条件写成了 `it + 1 == files.rend()`（逆序第一项），应为 `it == files.begin()`（逆序最后一项 GUI），会导致部分回滚场景提前跳过最后一个依赖文件的恢复。

**已入 0.3.1 的修复（`046196b`）**

- [install_files.cpp](../desktop/apps/desktop/src/platform/windows/installer/install_files.cpp)：
  - 失败日志落盘到 `C:\ProgramData\Odesk\logs\odesk-install.log`（写盘不可用时回退 `%TEMP%`），记录安装根目录、失败操作/文件/Win32 错误码、回滚与最终结果；
  - `Preflight` 重试窗口 3s→15s，普通移动 1s→5s，回滚移动 10s，覆盖杀毒软件瞬时扫描锁；
  - 修正 `Restore()` 跳过旧 GUI 的逆序判断条件。

**本轮修改与复测**

1. 暂存复制和移动遇到可重试错误时各等最多 5 秒，替换前检查最多 15 秒。预检失败时还没有移动原文件。替换失败先立即恢复能移动的依赖，再对剩余文件逐个重试最多 10 秒，最后恢复主程序。
2. 保持终端防护开启。用临时文件占用复测短锁、持续占用和恢复阶段失败。43 表示替换未开始或已经恢复，44 表示恢复不完整，保留 `.odesk-update-*` 并阻止更新器重启程序和服务。记录 `C:\ProgramData\Odesk\logs\odesk-install.log`、安装目录、错误码与文件版本。
3. 恢复异常时先保留现场，用可信的完整签名安装包在原目录修复，验证程序及服务版本后再处理备份。

---

## 18. Web 下载被关闭与密码显隐

**现象**

- 连接页顶部“下载 Odesk”按钮置灰，点击后所有平台显示“暂未提供”；
- 密码输入框无法确认已输入的字符是否正确。

**根因**

- 下载地址原本只在构建时由 `VITE_DOWNLOAD_*` 注入，最近一次部署 `web/dist` 未配置这些变量，bundle 中所有下载 `url` 为空；
- `version.odesk.online/version.json` 已有最新 `downloads` 清单，但响应缺少 CORS 头，Web 无法跨域读取。

**修复**

- 修改：[ConnectView.tsx](../web/src/ConnectView.tsx)、[icons.tsx](../web/src/icons.tsx)、[styles.css](../web/src/styles.css)
  - 运行时请求 `https://version.odesk.online/version.json`，用清单中的 `url`/`filename` 生成各平台下载地址；
  - 清单暂缺 `macos-arm64-portable`，按 `macos-arm64` 的版本号推导 `odesk-macos-arm64-portable-v<version>.zip`；
  - 构建时 `VITE_DOWNLOAD_*` 保留为清单不可用时的兜底；
  - 密码输入框右侧增加小眼睛按钮（`aria-label`/`aria-pressed`），可在明文/密文间切换。
- 服务端：`/etc/nginx/conf.d/odesk-updates.online.conf` 的 `location = /version.json` 增加 `Access-Control-Allow-Origin: *` 并重载 nginx（本地同步 `.runtime/deploy/odesk-updates.online.conf`）。
- 部署：重新构建并上传 `web/dist` 到 `/opt/odesk/web`（已备份旧目录）。

**验证**

- `npm run build`、`npm run check:wire` 通过；
- 线上浏览器验证：`下载 Odesk` 可点击，Windows/Linux/macOS 均显示有效下载链接（来自 `version.json`），`macOS 免安装版` URL 可达；密码框小眼睛可切换 `password`/`text`，无控制台错误。

---

## 19. 鼠标滚动明显掉帧（v1.7.13-2 对齐修复）

**现象**

- 被控端用鼠标滚轮/触控板滚动长页面、文件列表或聊天记录时明显掉帧、画面发涩；滚动停顿后清晰度/分辨率恢复慢。

**根因**

- 本地 MiniRTC 停留在 `ac9fc19`，缺少上游 `ac9fc19..08d6339` 的桌面滚动与编码节奏修复：滚动暂停后反复降分辨率（`c338afd`）、Balanced NVENC HEVC 滚动细节丢失（`e3a4f1d`）、突发丢包后带宽复查（`fb5e5c5`）、HEVC 质量压力后帧率恢复（`2069b80`）以及编码队列/RTX/pacing 背压等；
- 呈现侧桌面帧拷贝位于呈现锁内（`1be31a17`），采集未按活跃观看端需求降载（`112b8126`）。

**已入 0.3.1 的修复（`90dc69b`、`10fcb2c`）**

- MiniRTC 整体更新到 `08d6339`（56 提交，92 文件），保留 5 个本地补丁（Web QoS、pacing 零码率、ICE pacer 零配置、`MINIRTC_SHARED`、说明文档）；原 HEVC `SetHevc` 补丁由上游按协商 codec 构造 `ResolutionAdapter` 取代。详见 [UPSTREAM.md](../desktop/deps/submodules/minirtc/UPSTREAM.md)。
- 同步桌面端 `1be31a17`、`112b8126`、`cde93a27`、`3af9ec81`（DXGI 光标容错）、`a1fbc71d`（隐私屏光标交接不阻塞 GUI）、`da151dc4`（显示分辨率回读校验）等 v1.7.13-2 共 14 项修复；同步服务端 `e758ebb`（管理后台直连/中继统计）。
- 本节记载 12 月 19 日的移植。之后 `04439ec` 已再次更新 MiniRTC，原 T23 只随 §33 的动态画面记录降档与恢复。

---

## 20. Mac 控制 Windows 时半角字符无法正常输入

**现象**

- macOS 控制端切中文输入法远程操作 Windows：中文、英文都能上屏；
- 半角字符（尤其是 `, . ; : ? !` 这类半角标点）无法按 Mac 本机看到的字符输入，常被被控端输入法转成全角，或直接不出现。

**根因**

1. 基线漏同步：上游 `4bce4044`（2026-12-16，`refs #1079`，已在 v1.7.13-2 `a3e9a43d` 历史内）桌面端 4 处改动未合入：
   - [keyboard_layout_mode.h](../desktop/apps/desktop/src/device_controller/keyboard_layout_mode.h)：`Ime` 与 `ImeFallback` 顺序、`TranslatesLayoutKeys` 门槛仍是旧版（`>= ImeFallback`），可打印字符会走文本通道；
   - [peer_data_callbacks.cpp](../desktop/apps/desktop/src/gui/runtime/peer_data_callbacks.cpp)：Linux 控制端对 Windows 宿主仍设 `ImeFallback`，上游注释明确“把 ? 当文本发会绕过 Windows 输入法”；
   - [runtime_state.h](../desktop/apps/desktop/src/gui/runtime/runtime_state.h) / [peer_event_handler.cpp](../desktop/apps/desktop/src/gui/runtime/peer_event_handler.cpp)：缺 `NeedsLegacyImeHint()`，移动端提交文本被误关。
2. macOS 控制端专属：原生事件 tap 会吞掉所有按键，`SendKeyInput`（Slint 文本通道）在 tap 命中时直接返回，因此本机输入法即使处于半角模式也不会产生提交文本；无本地输入法时半角/全角完全由被控端 IME 决定。

**已入 0.4.0 的修复（`7d39a11`）和测试分支增量**

- 按上游 `4bce4044` 补齐上述 4 处桌面端改动（移动端不在本次范围）。
- [布局选择和窗口输入](../desktop/apps/desktop/src/gui/application/gui_application.cpp) 与 [原生事件捕获](../desktop/apps/desktop/src/platform/macos/input/keyboard/keyboard_capturer.cpp) 共同处理 Mac 单控支持文本的 Windows。无本地输入法时走 `Text`，本地输入法激活时把独立 ASCII 标点按本机布局作为文本提交。群控、游戏键盘、旧宿主仍走原路径。
- Mac 无法直接读取 Windows 候选窗。无快捷键修饰时，即使紧跟字母，ASCII 逗号、句点、分号也按本机布局提交。为保留拼音组词，字母后单引号、减号、等号、方括号和斜杠走物理键。空格、数字选词、回车、Tab、Esc 或退格删完后结束判断。自定义逗号和句点翻页的输入法需改用其他翻页键。
- T31 测试分支增量优先核对 `abc,`、候选翻页和选词后的逗号。若仍有异常，在两端中英文、全半角切换下测试 `,.;:?!<>[]{}`、斜杠、引号、反斜杠与不同键盘布局。分别测试空行、拼音候选中、选词后和退格删完，检查翻页、长按、Shift、Option、死键、游戏模式和群控。原生捕获和窗口回退各测一次。

---

## 21. 画面很糊 / 画质偏好被移除

**现象**

- Mac 控制 Windows 时画面明显发糊（截图读数：直连、0% 丢包、75 kbps、1 fps、608×342、551 ms 视频延迟、Quick Sync H.264），分辨率与码率长期停在低位；
- 1.7.13 系列曾把三档手动画质偏好（帧率优先 / 画质优先 / 平衡）统一改成“自动平衡”，用户无法按设备选择，且不记得上次选择。

**根因**

1. 视频码率地板偏高：`v0.3.1-20261219` 之前 MiniRTC 的静止桌面降分辨率门槛偏松，一次编码抖动就降到短边 342（< 540）；
2. 起始码率过低：本地仍沿用 `MiniRtcDefaultStartBitrateBps`（300 kbps），上游 v1.7.13-4 已改为直连 2.5 Mbps / 中继 1.5 Mbps；
3. 偏好在 1.7.13 系列被移除（本地 `bebde03` 跟随），协议里 `preference` 固定为 2，无法记忆用户选择。

**已入 0.4.0 的修复（`04439ec`）**

- MiniRTC 快照 `08d6339` → `c211982`（v1.7.13-4 固定版本）：静止桌面需反复队列延迟才降分辨率、空闲桌面细节精修（HEVC/硬件/软件编码）、AV1 启动期容忍单次延迟、按像素预算保持偶数尺寸、窄带保护桌面首帧等，详见 [UPSTREAM.md](../desktop/deps/submodules/minirtc/UPSTREAM.md)。
- 桌面端恢复手动画质偏好（对齐上游 `103f2500` 桌面部分）：
  - [preview_subscription.h](../desktop/libs/wire/include/preview_subscription.h) 重新携带 `preference`（0 帧率优先 / 1 画质优先 / 2 平衡），稀疏预览（fps 1/8）自动按画质优先；
  - [stream_window.slint](../desktop/apps/desktop/src/gui/ui/stream_window.slint) 画面菜单新增“画面偏好”一行；
  - [remote_display_settings_store.cpp](../desktop/apps/desktop/src/gui/features/settings/remote_display_settings_store.cpp) 按设备记忆选择；
  - 宿主按请求的偏好调用 `MiniRtcUpdateVideoSettings`，不再一律 Balanced；默认策略改为 `MaintainResolution`（保分辨率）；
- 起始码率默认值改为直连 2.5 Mbps / 中继 1.5 Mbps（[config_center.h](../desktop/apps/desktop/src/config_center/config_center.h)）。
- 移除上游已下线的 `MiniRtcGetVideoSourceFrameRateLimit` 采集帧率反压逻辑。

**原 T32 的对照场景**

- 三档偏好及重连记忆保留原记录。原 Mac → Windows、Quick Sync H.264 样本以短边 540 为对照。新弱网策略按 §33 的实际带宽、降档与恢复判断。

---

## 22. 直连会话中断后不恢复、异常断开时画面长时间停留（v1.7.13-4 连接健壮性）

**现象**

- 直连（P2P）会话运行中对方网络短时中断或 NAT 映射变化后，ICE consent 过期，会话直接结束且只能手动重连；
- 被控端进程假死/网络静默时，控制端会长时间显示最后一帧旧画面，鼠标键盘仍发往旧会话；
- Windows 被控端在 GPU 重置（驱动重启 / TDR）、独占全屏切换后，采集或编码卡住，画面黑屏且不自行恢复。

**根因**

1. MiniRTC 会把 ICE 失败原因通过 `MiniRtcSetIceFailureCallback` 单独上报，桌面端未注册该回调，`MiniRtcConnectionFailed` 只有笼统状态，无法区分“直连 consent 过期”与其它失败；
2. 会话只依赖 MiniRTC 的连接状态，没有“画面是否还在动”的独立判断：MiniRTC 即使静默也每秒上报一次零流量统计，因此旧画面会一直保留；
3. DXGI 采集在恢复期会为同一帧重复请求关键帧，GPU stall 时读回与切屏持锁等待驱动，导致采集线程卡死、后端无法切换。

**已入 0.4.0 的修复（`0750e67`，另有 `6d8985c` 调整）**

- 直连 ICE consent 过期后恢复会话（对齐 `2f5cbeed`+`b23448d2`）：
  - [peer_event_handler.cpp](../desktop/apps/desktop/src/gui/runtime/peer_event_handler.cpp) 注册 `OnIceFailure`，把失败原因随状态分发；仅在曾经连接成功且原路径为 P2P 时发布 `DirectRetry`（`ConsentExpired`/`Manual`）；
  - [remote_session.h](../desktop/apps/desktop/src/gui/runtime/remote_session.h) 新增 `recovery_from_`（原始前台 Join）与 `DirectRetry direct_retry_`，`connection_established_` 改为原子；
  - [gui_application.cpp](../desktop/apps/desktop/src/gui/application/gui_application.cpp) 新增 `BindStreamSession`/`BeginStreamRecovery`/`SyncStreamRecovery`：清理旧 peer 后按同一 Join 重建会话并继承窗口、显示器、音频与输入模式，恢复期间不显示旧画面、不接收输入；`失败`/`建链超时 45 秒`/`等待画面 15 秒` 分别给出重连按钮；
  - 自动重连仅在保存了固定密码、非临时密码、窗口可见且有注册连接时进行，同设备 60 秒冷却（`ODESK_DISABLE_AUTO_RECONNECT=1` 可关闭）；局域网与 DeskHub 预览不参与；
  - [stream_window.slint](../desktop/apps/desktop/src/gui/ui/stream_window.slint) 新增恢复遮罩（提示 + 关闭/重连按钮）。
- 陈旧帧隐藏与无响应超时（对齐 `7ba10f63`）：新增 [stream_liveness.h](../desktop/apps/desktop/src/gui/runtime/stream_liveness.h)，仅入站字节或有效 RTT（≤2000ms，含 0）算作响应；静默 5 秒隐藏旧画面并重新请求关键帧、提示“正在等待远端设备响应…”，15 秒判定超时并进入恢复流程；等待期间键盘鼠标不再作用于旧画面。
- DXGI 恢复期关键帧去重（对齐 `0b0686fe`）与 GPU stall 后恢复采集/编码（对齐 `85160a4a`）：读回改为 16ms 总预算（`timed_mutex` + `D3D11_MAP_FLAG_DO_NOT_WAIT`），切屏不再持锁调用驱动，DXGI 后端退休移交给清理线程并由 `CheckCaptureStall` 判断 `RefreshDxgi`/`SwitchBackend`。
- `64afd5ea`、`a7f3546d` 的慢网/低带宽黑屏修复已包含在 MiniRTC `c211982`（`4402a4aa`），本次未再改子模块。

**原 T33 场景（心跳增量见 §41，采集恢复见 §31）**

- 直连中断 15～20 秒恢复后自动重连并回到原显示器；假死 5 秒提示、15 秒超时；Windows GPU 重置后画面自动恢复且关键帧请求不刷屏。

---

## 23. macOS 窗口输入丢物理键/死键、滚轮单次步进过大、麦克风共享不记忆（v1.7.13-4 桌面输入与共享记忆）

**现象**

- macOS 控制端在原生采集不可用时回落到窗口事件，Option 组合键、死键（`´`、`¨`、`^`）与外部输入工具产生的字符会丢失或发成错误的物理键位；
- 单次远程滚轮动作可携带任意步进，Linux/X11 被控端会按步进成对发出按键，极端值造成事件风暴与卡顿；
- 麦克风“共享中”状态不按设备记忆，每次重连都要手动打开；局域网被控端只记录证书指纹用于已认证会话，导致基于指纹的设备标识不稳定。

**已入 0.4.0 的修复（`e0105d4`）**

- macOS 窗口输入（对齐 `e32da96c`）：
  - [keyboard_controller.*](../desktop/apps/desktop/src/gui/features/input/keyboard_controller.cpp) 把 `MacWindowOptionKey` 改为 `MacWindowTypingKey`，新增 `ForwardWindowKey` 供死键监听复用；
  - [mac_window_keyboard.mm](../desktop/apps/desktop/src/platform/macos/gui/runtime/mac_window_keyboard.mm) 新增 `MonitorMacDeadKeys`：Slint 丢弃空文本的死键事件时，按物理键转发给被控端，由被控端 IME 组合；同时排除自身注入事件与外部输入工具的伪按键；
  - [gui_application.cpp](../desktop/apps/desktop/src/gui/application/gui_application.cpp) 在 `InitializeUi` 注册该监听，仅在受控会话、可接收输入且布局模式需要翻译物理键时启用。
- 滚轮步进上限（对齐 `8dc4eb7d`）：[remote_action.h](../desktop/libs/wire/include/remote_action.h) 新增 `kMaxWheelSteps`（1200）与 `ValidWheelSteps`，在 JSON 序列化/反序列化、控制器 `Pointer`、Windows/Linux 输入分发入口统一校验，超限动作直接丢弃。
- 麦克风共享按设备记忆（对齐 `c01e4173` 桌面部分）：[remote_display_settings_store.*](../desktop/apps/desktop/src/gui/features/settings/remote_display_settings_store.h) 的 `ToolbarPreferences` 增加 `microphone` 并持久化；`ResetRemoteServiceStatus` 在交互式会话按设备恢复待恢复标记，[gui_application.cpp](../desktop/apps/desktop/src/gui/application/gui_application.cpp) 在窗口可见且麦克风可用时自动重开，`ToggleMicrophone`/`TickMicrophone` 在真正开始/停止发送时写回偏好，只读模式清除待恢复；
  - [lan_transport.cpp](../desktop/apps/desktop/src/network/lan/lan_transport.cpp) 在证书校验通过后即记录对端指纹，使局域网设备标识（麦克风偏好键）稳定。

**原 T34 场景（只随 T31 回归改动过的输入路径）**

- macOS 分别用 ABC 与中文输入法输入 `´`+`e`、Option 组合与外部输入工具文本；Windows 被控端单次滚轮快速滚动不卡顿；重新连接后麦克风自动恢复共享，只读/预览会话不自动开启。

---

## 24. 管理后台无法按控制端类型查看连接质量（server `e803f84`）

**现象**

- 后台“运行概览”里的直连率、中继转直连率只给出所有控制端混合的汇总，无法判断 PC、移动端、Web 各自的表现；
- 无法定位“是某一类客户端直连差，还是整体网络差”，也没有单独的分类采集起点与历史数据。

**仓库已实现（`4925eab`、`f1bb2a9`，服务端独立部署）**

- 统计存储按控制端分类（`server/src/device_db_manager/session_routes.*`）：每日计数由单一 `Counts` 改为 `map<kind, Counts>`，新增 `CountsByKind`、`Day::Increment`（同时累计 `all` 与 `pc`/`mobile`/`web`）；`History` 增加 `by_kind_started_at`。
- 采集与落盘（`daily_controller_activity.cpp`）：加入会话时通过 `RETURNING kind` 取回控制端分类（重复加入也能拿到），新增 `daily_connection_stats_by_kind` 表与同样的 90 天保留策略，写入/恢复/清理按分类处理；旧汇总表保留为 `all`。
- 分类口径：`web-*` 归 Web；原生客户端按设备 ID（去 `C-` 前缀）识别，iOS/Android 归移动端，其余归 PC；平台未上报时沿用日活记录中的最近分类，无记录归 PC；CLI 与升级前历史只计入“全部”，分类统计自升级后开始采集。
- 接口与页面：`GetConnectionStats()` 在 `stats.connection_stats` 中保留汇总并新增 `by_kind.pc/mobile/web`（各自带 `started_at`）；新增 `/admin/connection-quality` 页面（`index.html`/`admin.js`/`admin.css`/`admin-theme.css`），支持「全部 / PC / 移动端 / Web」切换与今日/昨日/近 7 天；`admin_controller.cpp` 注册该页面路径；`docs/ADMIN.md`、`docs/ADMIN_EN.md`、两份 README 的页面表同步更新。

**原 T35 统计口径（归档）**

- `f1bb2a9` 为各控制端类型单独记录采集起点。[统计接口](../server/src/device_db_manager/daily_controller_activity.cpp) 的 `stats.connection_stats.by_kind` 分别返回 PC、移动端、Web 的时间序列。用同一时段内三类新增会话之和核对总增量。重启后分类数据应保留。历史未分类数据只进总量，跨采集起点的累计值可能不同。

---

## 25. 上游 v1.7.13-4 其余桌面端修复（更新恢复、日志阻塞、隐私屏/UAC、Linux X11 登录界面）

**背景**：批次 1～4 之外的桌面端上游提交，按「合并全部桌面端剩余项」一次性对齐。

**已入 0.4.0 的移植（`c47f2c8`，含后续构建适配）**

- `3b998a73`：[rd_log.cpp](../desktop/apps/desktop/src/log/rd_log.cpp) Windows 改用 `msvc_sink`，控制台暂停时不再持有 spdlog 全局锁阻塞 GUI 与连接回调。
- `a30566df`：并发接收文件传输上限（`file_transfer_core.h` 新增 `kIncomingLimitFailure` 与 `kFileIncomingLimitAck=0x03`，超限时以专用 ACK 拒绝而不是静默失败），`file_transfer_manager`/`file_browser_window`/通知 UI 与 `gui_application` 增加“接收端已达并发上限”提示；新增中英等 12 语言条目。
- `16ca077e`：更新下载中断后保留已下载进度并进入“等待自动重试”，新增“正在校验更新…/正在下载更新…”状态（`package_download.cpp`/`update_controller.*`/`update_core.h`/`main_window.slint`/`ui_localization.h`），`updater_core` 增加 `private_file` 依赖。
- Windows 隐私屏与输入（`a9f77a01`、`39a7e294`、`465fd68c`、`96c3a79d`）：UAC 切换后保持显示隔离并恢复采集映射；隐私模式保留原生触控右键；全屏退出后继续隔离虚拟屏；解锁后缩短隐私屏切换延迟（`privacy_display_off.*`、`privacy_backend_win.cpp`、`privacy_input_guard.cpp`、`touch_mouse_promotion.h`、`screen_capturer_win.*`）。
- 触控与鼠标（`d1e65949`、`a63a3b9d`）：单指拖动标题栏时把后续帧标记为 `interrupted_caption`，显式鼠标命令接管按键；显示名变化时刷新 Windows 鼠标映射。
- `a203893c`：Linux X11 登录界面远程控制。新增 `x11_greeter.{h,cpp}`、`gui/x11_login_application.cpp`，`autostart.cpp` 增加 `InstalledLoginAutostart`/`SupportsX11LoginAutostart`/`SetX11LoginAutostart`，新增 `--x11-login`、`--x11-login-eligible`、`--x11-login-profile` 入口与 systemd `odesk-x11-login@`/`odesk-x11-profile@`、`odesk-x11-autostart`/`odesk-x11-login` 脚本、`prerm` 清理；受控端在登录界面阶段改为 X11 采集与固定分辨率。
- `cfdacd9e`：Slint 1.19.1 新增 `1.19.1-x11-window-state.patch`（winit X11 `_NET_WM_STATE` 变化通知），XWayland 窗口恢复后恢复视频渲染；`xmake.lua` 增加 `x11_window_state` 配置。

**说明**：上游 `USER_GUIDE`/`USER_GUIDE_EN` 的 X11 登录界面章节因本地文档结构不同未整段合并，仅同步 `HEADLESS` 的指引；移动端提交（`cd51e2e9`、`e925c9c3`、`85e2dd38`）按约定未移植。

**原 T36 场景（仅续传和并发传输并入当前回归）**

- Linux 受控端开启/关闭 X11 登录界面远控并验证登录后重连；Windows 受控端 UAC、隐私屏、全屏退出与解锁流程；更新下载中断后能续传并显示重试进度；多端并发发送文件时接收端给出上限提示。

---

## 26. 升级 0.4.0 后一直显示“未连接服务器”（TLS 证书 IP 校验冲突，v0.4.1 修复）

**现象**

- 安装 `v0.4.0-20261221` 后客户端一直显示“未连接服务器”，后台服务反复重连失败；把服务器地址从 `121.40.139.130` 改成 `odesk.online` 就恢复正常。

**根因**

- 服务端证书为 Let's Encrypt 签发（CN=`www.odesk.online`，2026-12-15 签发），SAN 只有域名 `odesk.online` / `www.odesk.online`，**没有 IP SAN**。
- 0.4.0 随 MiniRTC v1.7.13-4 引入了对 IP 目标的证书身份固定校验：`X509_VERIFY_PARAM_set1_ip_asc()`，而客户端默认用 IP 直连，于是握手报 `IP_ADDRESS_MISMATCH`（OpenSSL `err=64`），信令连接始终建立不起来。

**修复**

- 提交：`ee092fd fix(signaling): keep chain-only TLS verification for IP targets`
- 修改：[ws_client.cpp](../desktop/deps/submodules/minirtc/src/ws/ws_client.cpp) `ConfigureServerIdentity`
  - DNS 目标：保留固定主机名的严格校验，证书必须匹配域名；
  - IP 目标：只做证书链校验，不再要求证书包含 IP SAN，恢复 0.3.x 的兼容行为。

**验证**

- `v0.4.1-20261221` 四端（Windows x64 / macOS arm64 / Linux amd64 / Linux arm64）构建通过并已发布；IP 直连与域名连接两种方式均可正常上线。

**临时绕过（0.4.0 用户）**

- 将客户端服务器地址改为 `odesk.online`（端口仍为 9099），可临时恢复连接；升级到 0.4.1 后 IP 方式恢复可用。

---

## 27. 0.4.0 界面文案大面积空白（本地化表被截断，v0.4.1 修复）

**现象**

- 设置页“主题”整行、最近连接页“主控/被控”切换、关于页诊断按钮等位置只有白底没有文字；临时密码、自动解锁、游戏模式等对话框提示缺失。

**根因**

- `04439ec` 用一份被截断的 catalog 重新生成了 `localization_data.h`：Slint 文案数组条目从 293 条缩水到 242 条，而 UI 引用的下标最高到 291；查表越界/缺失时返回空字符串，于是对应控件只剩白底。
- 同时 catalog 里 89 条界面文案与 18 个命名项被整段删除。

**修复**

- 提交：`24be81d fix(i18n): restore desktop strings and Slint literal tail`
- 从 `04439ec^` 将被删条目合并回 [catalog.json](../desktop/localization/catalog.json)，再用 [generate.py](../desktop/localization/generate.py) 重新生成 `localization_data.h`，当前 293 条。
- 校验：所有 Slint 下标、命名项与代码中 `Literal()` 使用到的键都能查到文案，`generate.py --check` 通过。

**后续注意**

- 以后重新生成本地化表前，先确认 catalog 是完整的（`generate.py --check` 通过），不要用被截断/合并冲突的 catalog 直接生成；增量编译时也要清理旧目标目录，避免链接到旧翻译表副本（见问题记录中的历史经验）。

---

## 28. Windows 自动升级卡满 45 秒后报 `(code 1)`（诊断已补，残留宿主待验证）

**现象**

- 本机 0.4.0 自动升级到 0.4.1 时，弹窗提示“更新未完成，可重试或手动安装。Installation failed or authorization was cancelled (code 1)”，并附带任务目录 `C:\ProgramData\Odesk-update-<id>`。
- 重试多次均在约 45 秒后失败，但下载、签名校验都正常。

**关键证据（2026-12-21）**

| 任务目录 | `commit` | `result.json` | 耗时 |
|---|---|---|---|
| `1badc990…` | 18:55:26 | 18:56:12，`code 1` | 46 s |
| `b993abaf…` | 18:57:43 | 18:58:29，`code 1` | 46 s |
| `a354a41d…` | 18:59:53 | 19:00:39，`code 1` | 46 s |
| `f5e64fd2…` | 19:07:05 | 19:07:51，`code 1` | 46 s |
| `63e8ad9d…`（成功） | 15:34:14 | 15:34:21，`success: true` | 7 s |

- 46 秒正好等于 `WaitForApplicationExit` 的 45 秒上限；历史成功升级（0.2.0/0.3.0/0.3.1/0.4.0）都在 7~9 秒完成。
- `C:\ProgramData\Odesk\logs\odesk-install.log` 中没有 0.4.1 记录，说明 NSIS 安装器根本没执行到复制文件；`D:\Program Files\Odesk` 下文件时间戳也未变化，安装包 sha256 与签名清单一致。
- 失败时机器上存在一个 **16:01:10 启动、父进程已消失、没有任何窗口**的 `Odesk.exe`（pid 27780），以及服务托管的后台宿主 `Odesk.exe`。

**失败链路**

1. GUI 下载、验签、写 `request.json`/`ready`，随后写 `commit` 并退出；
2. 提权安装进程进入 [main.cpp](../desktop/apps/desktop/src/updater/main.cpp) 的 `Install()`，先 `CopyPackage`，再 `WaitForApplicationExit`；
3. [update_platform.cpp](../desktop/apps/desktop/src/platform/windows/updater/update_platform.cpp) 的 `WaitForApplicationExit` 会先停 `OdeskService`（服务停止时会结束它启动的宿主），然后枚举**所有**镜像路径为 `D:\Program Files\Odesk\Odesk.exe` 的进程，要求全部退出，最多等 45 秒；
4. 那个无窗口的孤儿 `Odesk.exe` 不属于服务、也不受单实例租约管理，没人结束它，45 秒到点抛异常；
5. `Install()` 的通用 `catch` 只把结果置为退出码 1，Coordinator 再包装成 `Installation failed or authorization was cancelled (code 1)`；提权进程的 stderr 被丢弃，所以看不到真实异常；
6. Coordinator 重启应用，界面读取 `result.json` 后展示这句提示。

**为什么以前能成功**：此前几次自动升级时只有一个发起升级的 GUI 进程，退出后就没有 `Odesk.exe` 了，7~9 秒即可完成。

**本轮处理与复测**

- 应用提交更新后先停止自身的 Windows 守护程序。提权后等待服务度过启动状态，停服最多等 30 秒，之后最多等 45 秒确认程序退出。同目录仍在运行时报告已核实的 PID 和安装路径。无法核实的活进程仍会阻止替换。保留其他目录同名实例，不强制终止未知进程。
- 分别复测取消 UAC、同路径残留、其他目录同名实例、服务正在启动、更新途中服务重启失败。查任务目录 `result.json`、安装日志及 Windows 服务状态。升级前运行中的服务在安全结果下恢复并核对运行状态，最多等 20 秒。原错误与恢复失败可以同时报告。
- 42 表示文件已装而服务注册或启动失败。检查卸载项 `DisplayVersion` 与可执行文件版本，按提示在管理员命令行运行 `"<安装目录>\Odesk.exe" --service-repair`。43 / 44 见 §17。45～49 分别对应准备或校验、停服、进程枚举、启动安装器、无法确认安装结果。44 / 49 不自动启动可能不完整的安装。历史孤儿进程的启动来源仍需现场核实。
- 现场曾记录约 95 KB/s 和分片超时。新版从单连接、1 MiB 分片起步，2 秒采样达到 512 KiB/s 才探测并发。活动会话期间后台下载每客户端合计目标 12 KiB/s，手动安装不受客户端后台限速。两种方式都受下载站配置影响。时限取 30 分钟和按 8 KiB/s 传完再加 5 分钟的较大值。1 MiB 分片仍为 30 分钟。用限速、断网续传、服务器忽略 Range 和取消下载复测。界面显示在途字节，断点仅登记完整分片，安装前仍需整包验证。

---

## 29. 清晰度稳不住（采集回退已部分处理，现场待验）

**本轮**　DXGI 因光标排除请求 WGC，WGC 初始化失败或随后停滞时，GDI 继承本次回退原因。已交付有效帧、旧 DXGI 线程可回收、光标条件连续安全 2 秒后，每次采集会话最多重试一次 DXGI。合盖优先 GDI、隐私桌面、虚拟显示或重置中禁止重试。保留正常停滞看门狗。

**现象**

- 客户反馈：远程画面“一会儿清一会儿糊”，文字时清时糊，分辨率明显稳不住；同一台机器用 ToDesk 连接则比较稳定。
- 样本：客户机导出的诊断包（被控端，`v0.4.1-20261221`，Windows + Intel UHD 770，单显示器 1920x1080，覆盖 2026-12-19 19:54 ～ 12-21 19:18）。

**证据一：全程 TURN 中继，可用带宽只有 1–2 Mbps**

- 每段会话都是 `Selected ICE path: local=relay/udp remote=relay/udp` + `Traversal using relay server`，`Keep relay active while checking direct paths for up to 30000 ms` 之后再没有直连成功。
- 被控端内网 `192.168.16.51`；控制端（Mac）在家里是直连（`remote=prflx/udp`），**搬到单位后**只上报一个 host 候选 `172.26.25.45`（`candidates=1`，单位内网地址）并全部打洞失败，只能走中继。即“家里直连、单位中继”是单位网络策略/对称 NAT 导致，不是虚拟网卡问题。
- 对照：12-19 19:53、12-20 15:40、12-21 07:23/07:34 的会话是 `Selected ICE path: local=host/udp remote=prflx/udp`（打洞成功、走直连），那时静态保持目标能达到 `1920x1080`；07:58（到单位后）切到中继，静态保持目标掉到 `494x278`～`960x540`。
- 中继出口为单台阿里云 ECS（约 3.5 Mbps 共享，见第 28 节带宽实测），实际目标码率在 1.0–4.7 Mbps 之间摆，19:16:49 甚至出现 `target=10000000 bps`，1 秒后崩回 1.99 Mbps。

**证据二：静态内容保持逻辑每 6 秒抖动一次**

19:16–19:18 三分钟内：`Freeze resolution for static content` 7 次，`Leave static-content resolution hold` 96 次，其中 `alr_exit_hysteresis` 41 次、`network_conditions` 55 次，周期约 6 秒；期间编码帧率在 `15 -> 20 -> 30 -> 15 -> 24 -> 15` 反复切换，1080p 在 1.13 Mbps 时被 `Quality frame rate` 压到 15 fps。用户看到的就是“清晰 → 变糊 → 再清晰”的循环。

**证据三：cursor-free 需求把采集强制切到 WGC，WGC 不可用时落到 GDI 且不回升**

- `19:15:41.369 DXGI: requesting cursor-free capture for monitor 0` → 32 ms 后 `advancing from DXGI to the next capture backend` → WGC 初始化失败 `hr=0x80070424`（`ERROR_SERVICE_DOES_NOT_EXIST`）→ `started GDI`，该会话剩余时间一直是 GDI。
- 精确机制（不是超时误判）：[screen_capturer_dxgi.cpp](../desktop/apps/desktop/src/platform/windows/screen_capturer/screen_capturer_dxgi.cpp) 的 `request_wgc_fallback(cursor=true)` 直接把 `requested_fallback_` 设为 `Wgc`，[screen_capturer_win.cpp](../desktop/apps/desktop/src/platform/windows/screen_capturer/screen_capturer_win.cpp) 里 `fallback_requested` 分支会**立即切换**，不经过 1 s / 2 s / 3 s 的停滞判定；WGC 失败后由 `ApplyDxgiFallback` 顺序退到 GDI，之后没有回到 DXGI 的路径。
- 同样模式在 08:38、10:00、12:39、15:34 每次复现。
- GDI 采集 1080p 帧预算更差，探针里出现 `capture_fps=10/19/24`，直接造成 `low_frame_rate` 探针失败：19:15:31 `fps=19 < required 23`、19:16:01 `fps=28 < required 30`。

**证据四：每次会话都从 480x270 起步**

- 24 次 `Desktop startup queued` 全是 `480x270`（一次 `320x180`），`BWE Setting start bitrate to: 300 kbps`；之后按 1.2 倍逐级探针（480x270 → 544x306 → 608x342 → 704x396 → 800x450 → 992x558 → 1024x576），每步约 2 秒，失败回退 6 秒，中继 QoS 的 `failed_probe_backoff_ms=15000`。
- 探针失败分布：`encode_backlog 3`、`network_pressure 2`、`pacer_rejection 2`、`low_frame_rate 2`、`rate_control 1`、`insufficient_bitrate 1`。
- 控制端请求 `fps=60`，但采集只有 30 fps、中继也吃不下 60 fps，探针 `required_fps=30` 实测 28 → 必然失败。

**证据五：中继与下载站共用同一台 ECS 的 3.5 Mbps 出口**

- 日志里所有中继端口都在 `121.40.139.130`（`:50001`～`:50027` 等）；`download.odesk.online`、`version.odesk.online` 解析到同一 IP（2026-12-22 核对）。
- 也就是说安装包下载/版本检查与视频中继抢同一条出网：用户更新、批量下载时中继带宽会被直接挤占，画面同步变糊。之前实测下载只有约 95 KB/s，说明这条出口远没有 3.5 Mbps 的余量。
- 该出口对 1080p 桌面（静止 0.5–1 Mbps、滚动/视频 2–4 Mbps）基本只能勉强供一路，两路 720p 就会打满。

**为什么中继容量决定“稳不稳”（以及能分/不能分什么）**

- 容量买到的是：就近接入（短链路、低抖动）、带宽余量（BWE 不必反复进退）、负载分摊（单节点不被打满）、故障切换（节点劣化可换路）。
- 能分流：视频/控制/文件分通道（控制几十 kbps 不该和视频抢）、视频走中继而控制与文件走 443 TCP 兜底、按地域与运营商分节点、会话级配额（如每会话 4 Mbps）。
- 不能分：单条会话的画质上限永远由端到端最小带宽决定；用户侧接入只有 1 Mbps 时，中继再大也只能稳定在 720p。

**修复清单（按性价比排序）**

1. 采集侧：WGC 初始化失败时把 `requested_fallback_` 复位为 `Auto`，保留 DXGI 内嵌光标而不是钉在 GDI；GDI 运行后定期尝试回到 DXGI；单独排查 WGC `0x80070424`（该机型 WGC 完全不可用）。
2. 静态保持：加长 `alr_exit_hysteresis` 与 `network_conditions` 的退出判定，freeze/leave 每分钟超过 1 次视为异常；目标码率与帧率的调整加反向抑制（例如 2 s 内不反向变更）。
3. 起步策略：按上一次会话链路类型与稳定码率给起始层，中继链路不要固定 300 kbps + 480x270；中继上拒绝 60 fps 请求，直接钳到 30 fps。
4. 连接侧：针对企业网络（对称 NAT、只放行 443、拦截入站 UDP）增加 TCP/443 与 QUIC 兜底、多 STUN 与 NAT 类型探测，打洞失败时尽早结束 30 s 直连等待直接进中继；长期靠多地域 relay 扩容就近接入。
5. 体验侧：客户端展示“当前直连/中继、实时码率、分辨率”，让用户能自查，减少“莫名变糊”的投诉。
6. 部署侧（运维，优先级高于扩容）：把中继与下载站拆到不同 ECS/带宽，下载改走对象存储或 CDN；再加华东第二中继节点，观察中继用户画质变化。

**上游 CrossDesk 对照（2026-12-21 核对 `kunkundi/crossdesk` 与 `kunkundi/minirtc`）**

- 已包含在 0.4.1 的上游修复（核对方式：本地文件与上游 `dev` 逐行 diff，仅 `namespace crossdesk` → `odesk`）：
  - `85160a4a`（12-20）GPU stall 后恢复 Windows 采集与编码 → 本地 `capture_backend_policy.h` 一致；
  - `0b0686fe`（12-20）DXGI 恢复时避免多余关键帧 → 本地 `AccessLossWindow` 一致；
  - `3af9ec81`（12-18）容忍 DXGI 光标瞬时变化再切 WGC；
  - `2343c042` / `126b7e8c`（12-19/20）桌面视频最短边 540px、分辨率与质量下限 → 本地 `desktop_startup.h` 一致；
  - MiniRTC `c2119825`（12-20）已含 `22b9e114`→`09cbb319`/`579f5fc5`（编码器延迟不再触发下采样、安静桌面需重复队列延迟才降）、`405b759b`/`18172503`（静止桌面细节精修）、`595c62c0`（弱网启动）、`64afd5ea`/`a7f3546d`（低带宽黑屏恢复）、`7d0a301c`（WMF 编码器恢复）等。
- 未包含：MiniRTC `2dc9de40`（12-21，提高 ICE / 视频 RTCP 线程优先级）与 `ec1effbc`（12-21，虚拟显示器缩放对齐物理显示器）；都与清晰度抖动无关。
- 上游**尚未修复**、需要我们自己改的三点：
  1. 起步分辨率：`desktop_startup.h` 用 `bps < 400k → 480x270`，而 BWE 固定 300 kbps 起步，必然从最差档开始；
  2. 静态保持迟滞：`video_adaptation_policy.h` 的进入 1000 ms / 退出 3000 ms，且 `loss > 2%` 或 `RTT > 150 ms` 立即失去静态候选，中继链路上形成 6 秒一轮的冻结/解除；
  3. cursor-free → WGC → GDI：WGC 不可用（`0x80070424`）时没有"保留 DXGI 内嵌光标"的回退分支，也没有回到 DXGI 的路径。
- 结论：不能靠"再同步一次上游"解决，需要本地实现上述三点，并考虑回馈上游 PR（第 2、3 点是通用问题）。

**与 ToDesk 这类成熟产品的差距（基于同一台客户机的表现）**

| 维度 | 成熟产品（ToDesk 等） | 当前 Odesk | 影响 |
|---|---|---|---|
| 连接打通 | 多 STUN、UPnP/NAT-PMP、TCP/QUIC 443 兜底，尽量直连；自建多地域 relay 就近接入 | 单一 relay（阿里云杭州，约 3.5 Mbps 共享），该客户直连全部失败 | 带宽天花板 1–2 Mbps，1080p 无法维持 |
| 码率控制 | 保守阶梯 + 长迟滞，宁可降帧保清晰，避免来回跳 | 300 kbps 起步、1.2 倍探针、6 s 回退、目标码率瞬间 10 Mbps | 画面清晰/模糊周期性切换 |
| 静态画面 | 静止时稳分辨率、稳定帧率，不反复冻结/解除 | freeze/leave 每 6 秒一轮 | 主观“稳不住”的主要来源 |
| 采集管线 | DXGI/WGC 成熟，切换不打断采集 | cursor-free 切换 300 ms 空窗即掉 GDI 且不回升 | 帧率与编码预算下降，探针连续失败 |
| 编码策略 | 内容感知（文字场景保清晰、动态优先帧率），QP 与码率联动更平滑 | 1080p 在 1.1 Mbps 时被压到 15 fps，帧率与分辨率同时抖动 | 文字场景拖影、糊 |
| 可观测性 | 客户端显示连接质量/线路，支持切换节点 | 仅日志可见 relay/direct，用户无感知 | 问题难自查，投诉集中在“清晰度” |

结论：客户机器上“清晰度稳不住”不是单一 bug，而是**中继带宽受限**叠加**自适应策略振荡**与**采集退化**；其中第 1、2 条（WGC 不可用时的强制回退、静态保持迟滞过短）是我们自己的实现问题，修完能把主观稳定性拉到接近成熟产品，但 1080p 的硬上限仍取决于直连率与中继带宽。

---

## 30. 下载站曾迁 OSS + CDN（2026-12-22，12-24 已回退）

> `21a614d` 记录下载已恢复至 ECS，详见 §44。下文保留当时的速度、配置及证书记录。旧清理建议已撤销。

**背景**：第 29 节证据五确认 `download.odesk.online`、`version.odesk.online` 与视频中继共用 `121.40.139.130` 同一条约 3.5 Mbps 出口，下载和更新会直接挤占中继带宽。

**变更内容**

- OSS：`odesk-downloads-2026`（华东1 杭州，标准存储，**公共读**，已关闭“阻止公共访问”），存放 8 个 `v0.4.1-20261221` 安装包。
- CDN：`download.odesk.online`，下载加速 / 仅中国内地 / 源站 OSS 域名，状态 `online`，CNAME `download.odesk.online.w.kunlunea.com`。
- HTTPS：上传现有 Let's Encrypt 证书到 CDN（`odesk-le-20261217`）并开启 https_option。
- 云解析：`download` 由 A `121.40.139.130` 改为 CNAME 指向 CDN；`version`、`@`、`www` 保持指向 ECS。
- `version.json` 未改动，客户端下载 URL 与签名不受影响（更新链路只认 `download.odesk.online`，底层改由 CDN 承载）。

**验证结果**

- 8 个资产经 CDN 全部 `HTTP 200`，`Content-Length` 与 `version.json` 一致；`X-Cache` 已出现 `HIT`。
- 实测 `odesk-win-x64-v0.4.1-20261221.exe`：5.8 MB/s（迁移前约 95 KB/s），sha256 `18b713e8…6a04de` 与 `version.json` 完全一致。
- Range 请求返回 `206`（客户端分片续传可用）；CDN 回源 OSS 正常。
- 迁移后 ECS 出网只剩中继与 `version.json`，两者不再互相抢占。

**证书**

- ECS 证书已用 `certbot certonly --webroot -d version.odesk.online --cert-name version.odesk.online --force-renewal` 重建为**单域名**（原 SAN 含 `download`，DNS 切走后 webroot 续期必然失败），新证书 2027-03-22 到期。
- 此处记录的手工证书属于当时的 CDN，恢复该方案前需重新确认域名和证书。ECS 的后续处置见 §43、44。

**回滚**：把 `download` 的 CNAME 改回 A `121.40.139.130` 即可，ECS 上 `/var/www/html/downloads` 的 1.1 GB 旧包暂时保留。

**迁移当日的遗留项（历史）**

- CDN 缓存规则目前用默认值；若要 `exe/deb/pkg/zip` 30 天缓存，需在 CDN 控制台「缓存配置」手动添加（批处理 API 不支持 `set_cache_expired`/`filetype_based_ttl_set`）。
- ECS 已重新承担下载，保留现行清单引用的包、站点配置和回退所需版本。
- 本运维使用的 RAM 用户 AK 在完成后已废弃，不要复用。

---

## 31. 12-22 上午两份诊断包：1080p 是直连、硬编失败、采集退 GDI

诊断包：`.work/logs/Odesk-diagnostics-20261222-093527`（被控机 Radeon R5 430）、`.work/logs/Odesk-diagnostics-20261222-100735`（同一台，B 站视频播放）。

| 结论 | 证据 |
|---|---|
| “中继能稳 1080p”其实是直连 | 09:25:51 先 relay，**09:26:38 切成 `local=host/udp remote=host/udp`**，09:26:43 起 `quality=2`、`target=1920x1080`；真正的纯中继会话 09:32:39 起步 960x540，到 09:35:28 结束都没升上去 |
| 硬件编码器完全不可用 | `Encoder [Media Foundation (H.264, HW)] initialization failed`、`Encoder [AMD Media Foundation (H.264, D3D11)] initialization failed`、`Capture-adapter MFT unavailable` → 退 `OpenH264` 软编 |
| 采集 2 秒内掉 GDI | `DXGI: requesting cursor-free capture` → `advancing from DXGI` → `WGC failed (ret=86)` → `started GDI`，每段会话复现且不回 DXGI |
| 视频被 admission 拒帧 | 108 秒 18 次 `Video admission blocked`，`rejected=1~3`/5 秒，`expected_queue_max_ms` 14–300、`oldest_wait_max_ms` 166–211 |
| B 站视频明显掉帧 | 10:02/10:05 两段均为 relay；MF HW 每 10 秒左右重复初始化失败（10:06:06/15/17），每次打断编码管线 |

**本轮改动，待统一测试**

- [WMF](../desktop/deps/submodules/minirtc/src/media/video/encode/wmf/wmf_video_encoder.cpp) 记录枚举结果、输入路径、尺寸、帧率、失败阶段与 HRESULT。仅 AMD 桌面 H.264 在高于 30 fps 且输入或输出类型遭拒时，再试一次 30 fps，保留原分辨率和码率约束。日志中的历史失败没有 HRESULT，尚不能认定由帧率引起。
- [Windows 编码选择](../desktop/deps/submodules/minirtc/src/media/video/encode/wmf/windows_capture_encoder.cpp) 在 AMD H.264 采集适配器失败后继续走默认编码链，可退 OpenH264。收到 DXGI 原生纹理时按 15、30、60、120、240、300 秒间隔后台复查 WMF。时间是下限。GDI 持续提供 CPU 帧时不探测 D3D11。相同适配器重建 D3D11 设备保留退避，过期或尺寸、帧率、设备不符的结果作废。试编码必须产出匹配的关键帧，回切时重新请求 IDR。支持实时控速的 OpenH264 仅改帧率上限时保留编码实例。
- [采集切换](../desktop/apps/desktop/src/platform/windows/screen_capturer/screen_capturer_win.cpp) 在光标排除引起的回退后，满足条件连续 2 秒可复查 DXGI 一次。若 WGC 不可用且已在 GDI，支持光标标记的桌面路径可接收硬件指针层明确隐藏、系统光标仍可见的物理屏帧，沿用内嵌标记。未知指针状态、隐私输出和 usbmmidd 不启用该兼容处理。普通 GDI 回退另按 15、60、180 秒间隔最多复查三次。复查时保留现有采集，DXGI 启动后等首张有效帧最多 650 ms，未就绪则放弃候选。
- WGC 对 `0x80070424` 单独返回 1060 并跳过当次重复重建。其他 `ret=86` 保留重建逻辑。所有后端均失败时清掉已停止的实例，约 3 秒后再恢复。WGC 插件需与主程序一起更新。

**真机验收**　R5 430 分别用 60 和 30 fps，强制中继与正常连接各持续 10 分钟，交替静止、滚动、视频、切屏、切帧率上限，并在一次后台复查期间切换显示器。核对 `WMF`、`background probe`、`Using capture-adapter`、`probing DXGI` 与 `Video admission blocked` 的时间线，确认无连续重启、过期回切或持续黑屏。无可用硬编时按软编连续性验收。再做原生和 Web 同看、显示器热插拔、锁屏解锁、隐私开关，检查无双光标、无残留旧屏和非预期画面。输入错误和安全软件事件另按 §11 记录。

## 32. 直连为什么总是失败：对称 NAT + 候选污染 + 无全局 IPv6

| 证据 | 说明 |
|---|---|
| 对端 srflx 同一公网 IP 四个端口 | `202.101.187.66:52343 / :54110 / :61021 / :64261` → 每个 STUN 目标换一个映射，典型对称 NAT |
| 对端 host 候选是虚拟网卡 | `172.18.68.86`（WSL/Docker 网段），公网侧不可达 |
| 直连对始终不成立 | `background-direct={state=IN_PROGRESS valid=0 nominated=0 retransmit=1 local=host/udp/[192.168.3.12]:50624 remote=srflx/udp/[202.101.187.66]:52343}` |
| 唯一直连成功是同局域网 | 12-22 09:26 `host↔host`；12-21 单位网络对端只报 `172.26.25.45`，连 srflx 都没有 |
| 本机无全局 IPv6 | `excluded 1 IPv6 link-local addresses; retained 1 addresses` |

结论：直连失败主要取决于对端 NAT 类型，不是打洞实现本身；对称 NAT 下只能靠 IPv6、UPnP/端口映射或 443/TCP 兜底。提升直连率比升带宽更划算（直连不占 ECS 出口）。

**本轮 coturn 调整（2026-12-22，已完成）**

- `max-bps` `2400000` → `3000000`，`max-port` `50100` → `60000`（`min-port` 保持 50000），备份为 `/etc/turnserver.conf.bak-20261222`
- **单位更正（2026-12-23）**：coturn 的 `max-bps` 是**字节/秒**，不是 bit/s。`3000000` ≈ 24 Mbps/会话，本来就不是瓶颈；真正的天花板是本机 ECS 约 3.5 Mbps 的公网出口。
- `ufw allow 50000:60000/udp`（含 v6），阿里云安全组由运维同步放行。
- 验证：TURN 分配成功，实际 relay 端口 `51183 / 52377 / 52499 / 53596 / 54078` 均落在新范围；960 万字节 0 丢包。
- 客户端无额外中继硬限速（`congestion_control.cpp` 只调整起始码率与探测节奏），限制来自服务端配置。

**提升直连率的参考改法（2026-12-23 补，对照 RustDesk / Sunshine）**

RustDesk 有一套显式方案可对照：v4 优先、v6 兜底（[rendezvous_mediator.rs:170-L171](https://github.com/rustdesk/rustdesk/blob/a43ac78/src/rendezvous_mediator.rs#L170-L171)）、NAT 类型检测（[:316](https://github.com/rustdesk/rustdesk/blob/a43ac78/src/rendezvous_mediator.rs#L316) `test_nat_type`）、UDP punch 与 TCP punch 双路并存（[:139](https://github.com/rustdesk/rustdesk/blob/a43ac78/src/rendezvous_mediator.rs#L139)、[:591](https://github.com/rustdesk/rustdesk/blob/a43ac78/src/rendezvous_mediator.rs#L591) `handle_punch_hole`）、`FetchLocalAddr` 取对端局域网地址做同网直连。

我们的差距与改法（按性价比排序）：

| # | 改法 | 现状证据 | 预期效果 |
|---|---|---|---|
| 1 | 确认并强制开启 UPnP，并打印映射结果（外部端口 / IGD 型号） | libnice 属性已接：[ice_agent.cpp:427-L432](../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp#L427-L432)，`upnp-timeout=3000ms`，但日志无映射结果 | 家庭宽带只要路由器支持 UPnP，**对称 NAT 也能直连** |
| 2 | 候选过滤：跳过虚拟网卡 / VPN / Teredo | host 候选出现 `2.0.0.1`、`172.18.68.x`（已确认 `172.18.68.86` 是 ZeroTier 虚拟网卡） | 减少无效 check 与提名耗时，直连更快 |
| 3 | 全局 IPv6 候选 | `excluded 1 IPv6 link-local; retained 1`，无全局 v6 | 家宽 v6 场景完全绕过 NAT |
| 4 | 打开 ICE-TCP 候选 | [ice_agent.cpp:373](../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp#L373) 把 `ice-tcp` 设为 FALSE | 只放 TCP 的企业网不必直接落到中继 |
| 5 | **relay → direct 升级** | 日志 `background_direct` 恒为 `valid=0` | 先中继起画面，后台打洞，通了就切直连，**立省中继带宽** |
| 6 | NAT 类型检测 + UI 提示 | 无 | 对称 NAT 时直接告诉用户"建议开 UPnP 或用 IPv6"，不再白等 |

补充：上游服务端提交 `e758ebb track direct connections and relay upgrades in the admin dashboard` 说明"中继升级为直连"这个方向已有统计口径，客户端侧缺的是真正生效的后台打洞。

**不推荐**：端口预测（现代 CGNAT 基本无效）、暴力重试（浪费 CPU 与信令）。

**补充证据（2026-12-23，控制端实测）**

| 观测 | 结果 | 含义 |
|---|---|---|
| `172.18.68.86` 来源 | 控制端已安装 **ZeroTier One**（适配器 `ZeroTier One [2873fd00f29848c4]`），该地址即其虚拟网卡；`172.26.80.127` 同类 | 候选过滤对象明确：ZeroTier / VPN / WSL 类接口 |
| 控制端 IPv6 | `Get-NetIPAddress -AddressFamily IPv6` 全部为 `fe80::` 链路本地 + `::1`，**无任何全局 IPv6** | 需要运营商与路由器同时开启，当前环境 IPv6 直连不成立 |
| ToDesk 延迟 | 同一控制端连同一被控机，窗口顶栏稳定 **14–16 ms** | 远低于跨省中继的典型值 |
| ToDesk 连接 | TCP 仅连自家节点：`27.155.119.32:443/8081/22362`、`175.27.148.17:443`；**无一条 TCP 连到对端公网 IP**；UDP 本地端点仅 `10.27.1.1:61201`、`172.18.68.86:61200` | 其稳定不依赖 TCP 中转，媒体走 UDP（直连或同城节点）；Windows 侧看不到 UDP 对端，需被控端确认 |

## 33. 低带宽下“死保 1080p”导致一糊到底（12:44 包）

诊断包：`.work/logs/Odesk-diagnostics-20261222-124428`（Intel Quick Sync 机器）。

| 会话 | 路径 | 实测可用带宽 | 1080p 目标码率 |
|---|---|---|---|
| 11:24 | 直连 `host↔prflx` | — | 562 kbps |
| 12:16 | `prflx↔relay` | `Estimated available bandwidth 240 kbps`（低于最小 300） | 128 kbps |
| 12:35 | `relay↔relay` | start 300 kbps | 171 → 395 kbps |

- 编码器正常（`Quick Sync H.264`），但仍被压：`frame rate: 60 -> 15 fps (target=171667 bps)`、`quality frame rate: 15 fps for 1920x1080 at 179545 bps`。
- 策略死保分辨率：`Static-content resolution: target=1920x1080 native=1920x1080`，并持续 `Freeze/Leave static-content resolution hold`（`alr_exit_hysteresis` 抖动）。
- **不是中继被打满**：同期 ECS `sar -n DEV` 的 eth0 出网 12:10–12:20 平均仅 **4.25 KB/s**、12:20–12:30 **1.74 KB/s**，12:50–13:00 才升到 **165 KB/s**。
- 用户对照：同一网络下 ToDesk 可正常使用 → 端到端至少 1–3 Mbps，说明 240 kbps 更像**我们估算偏低**，而非链路极限。
- 疑点：每个会话都打 `Pacer queues will not be drained, pushback experiment must be enabled`（`drain_large_queues_` 关闭）；队列不排空会让 delay 分量虚高，delay-based BWE 容易被压到极低。

§37 已接入带宽估算日志。桌面启用中继预算后，屏幕共享的保分辨率模式按每路视频分配码率判定。连续 1.5 秒低于 1.2 Mbps 时限制到 1280×720 的像素量，低于 600 kbps 时限制到 960×540。原生受限中继的带宽估算下限降至 300 kbps，后续仍按会话份额分配。临时像素限制保留长宽比和更低的用户画质上限。

从 540p 升至 720p 需至少 750 kbps，解除 720p 上限需至少 1.45 Mbps，每档要连续健康 5 秒。丢包高于 2% 或排队达到 20 ms 并持续 250 ms 时中断恢复计时。短暂排队只推迟升档。零分配或采样中断超过 2.5 秒时重新计时。`MINIRTC_LOW_BANDWIDTH_PIXELS=0` 关闭，设为 1 时直连也启用，直连降档阈值为 800 / 400 kbps，恢复阈值为 500 / 950 kbps。

## 34. 文件传输只有几十 KB/s：BulkPacer 的“给视频让路”策略

- [BulkPacer](../desktop/deps/submodules/minirtc/src/transport/channel/bulk_data_channel.h) 原有最小速率 `8192 B/s` 等于 8 KiB/s 或 65,536 bit/s。队列低于 20 ms 时可借用视频剩余预算，空闲探测原先允许继续爬升。
- 视频占用越高文件越慢：中继 1.5 Mbps 且视频吃满时，文件只能吃地板值，正好对上“只有几十 KB/s”。
- 同一进程按正在发送的中继连接分摊预算，单连接内再按视频流分配。控制、音频、文件预留和修复流量会减少视频可用码率。跨宿主见上方 C 组。接收并发限制已在 `file_transfer_core.h` 中实现。
- 原生文件和剪贴板文件共享令牌。健康时有需求才预留，目标为连接预算的 1/8，受优先流量余量、8 KiB/s 起步和 32 KiB/s 上限约束。空闲可借用视频余量，接收对端画面时限制反向上传。队列达到 20 ms 收紧至 8 KiB/s，达到 50 ms 时暂停新增数据，低于 20 ms 再恢复。达到 100 ms 或检测到拥塞时，保留修复通道，最后一次触发后至少等 200 ms 再恢复。
- Web 通过 SCTP 传输。被控端给文件合计最多留出当前网络目标的 1/8，健康时上限 32 KiB/s，压力下上限 8 KiB/s。双向活跃时平分。下载按小分块重试，上传共用一个发送队列，单文件未确认窗口降到 64 KiB，进度按远端 ACK 计算。64 kbps 预算下双向各 4000 bit/s。上传额度与视频统计分别更新。中继报告过期时上传保守限速，路径变化清掉旧额度。双方都更新后才有完整的双向协调。
- 验收以文件校验和、有效速度和输入响应为准。持续拖动、静止、取消其中一路、掉线后重传分别记录。限速目标不等同于保证吞吐。

**编码能力现状**

- 支持 H.264（WMF/OpenH264）、H.265（WMF/VideoToolbox/NVENC/AMF，无软编）、AV1（SVT-AV1 软编 + WMF/NVENC 硬编）；UI 选项 `["H.264","H.265","AV1"]`，配置默认 `H265`。
- 日志实际为 `Quick Sync H.264`：H.265 需双方硬件支持，Windows 的 MF HEVC 编码依赖系统「HEVC 视频扩展」，缺失即探测失败并回落 H.264。
- ToDesk 日志为加密 `.xlog`（`strings` 无明文），无法解析；判断其路径只能看客户端界面提示或官方导出工具。

---

## 35. 直连验证靶机与观测口径（2026-12-23）

**背景**：开发机（本地自用电脑）直连一直正常，说明 ICE 实现本身没有普遍性缺陷；**问题集中在两台远程客户机上**，且这两台都是**被控端**、都不在身边。

**靶机清单**

| 编号 | 机器 | 已知特征 | 对应问题 |
|---|---|---|---|
| A | AMD R5 430 被控机 | §31 样本中 1080p 为直连，纯中继仅到 960×540。硬编失败退 OpenH264。曾有 360 告警和 `SendInput` 失败，关联待核。对端 srflx 呈同一公网 IP 四端口映射（对称 NAT 特征）+ host 候选只有虚拟网卡 | 11、15、26、27 |
| B | Intel Quick Sync 被控机 | 单位网络；中继可用带宽被估到 240 kbps（低于 min 300）；12-22 多份诊断包均走中继 | 28、33 |
| 对照 | 开发机（本地） | 直连正常 | — |

**T07 适用范围**　A、B 两种环境分别记录可用候选和实际路径。已有同版同环境的结果可复用。本地自连只覆盖本地网络，不能推断两处现场的直连率。

**观测口径（阶段 0 新增日志）**

| 日志 | 判定 |
|---|---|
| `gathering candidate ...` | 记录 srflx、虚拟网卡与全局 IPv6。多端口样本须先确认来自同一套接字，判定限制见 §38 |
| `Selected local TURN transport: n/a (direct path)` | 直连成功 |
| `Selected local TURN transport: UDP/TCP/TLS` | 走中继，并给出中继传输类型 |
| `ICE READY: punch_advertise=… punch_remote_supported=… relay_ready_ms=…` | 打洞是否具备条件、是否为对端不支持 |

**T07 现场对照**

1. 复用原有诊断包，记录双方版本、网络和时间。0.4.1 样本仅作历史对照。
2. 有对应环境时按 §36 确认单宿主在线，再按 §38 比较同一对端的选路和复查。出现防护告警时单列 T08。
3. 分别记录首次直连、中继转直连和维持中继。证据不足时登记未确定的环节，保留中继可用性结果。

**首轮判读（2026-12-23，基于 12-22 三份诊断包）**

| 证据 | 数据 | 含义 |
|---|---|---|
| srflx 映射（09:35 包） | `202.101.187.66` 同时映射到 `54110 / 49958 / 61810 / 64940` 等多个端口 | **对称 NAT（NAT4）**：同一公网 IP、每个流一个端口 |
| 出口 IP 不唯一 | 同机同时出现 `202.101.187.66`、`124.160.88.100`、`58.100.59.52` | 多出口 / CGNAT 池，STUN 学到的端口与实际媒体端口不一致，打洞必失 |
| host 候选 | `172.18.68.86`、`172.26.80.127`、`2.0.0.1` 等 | 虚拟网卡持续混入候选 |
| 12:16 出现过 `local=prflx` | `prflx/udp ↔ relay/udp` | 包偶尔能到达对端，说明**打洞窗口偏短**，拉长窗口+多候选重试仍有收益 |
| 09:26 `host ↔ host` | 双方均在 `192.168.3.x` | 同局域网直连正常，符合预期 |

结论：两台客户机都是**对称 NAT + 多出口**，纯打洞在物理上不可解；唯一能改变结论的变量是**客户机侧路由器是否支持 UPnP、或是否有 IPv6**。这两项都不是纯软件能绕过的。

**被控端 IPv6 实测（2026-12-23，被控机 PowerShell）**

```
fdfe:dcba:9876::1                ← ULA 私有地址（fd00::/8），公网不可达
fe80::bcbc:aace:e1f5:7ac4%12     ← 链路本地，不可用
```

→ 被控端**没有全局 IPv6**，IPv6 直连在当前环境不成立（需向运营商开通 v6 且路由器放行）。同时存在 `fdfe:dcba:9876::` 这类 ULA 地址，说明被控端也装了虚拟组网 / VPN 类软件（与控制端 ZeroTier 情况一致）。

→ 剩余可行路径只有两条：**UPnP 端口映射** 或 **中继**。

**被控端网卡实测（2026-12-23）：发现零信任 VPN 在工作**

| 网卡名 | InterfaceDescription | 状态 | IPv6 |
|---|---|---|---|
| `aTrustVNIC` | aTrust Tunnel（深信服） | Disconnected | `fd53:414e:4746:4f52:...`（ULA，字节解码为 `S`+`ANGFOR`） |
| `以太网` | Intel(R) Ethernet Connection (22) I219-LM | **Up** | 仅 `fe80::` 链路本地 |
| `本地连接` | Sangfor aTrust VNIC | Disabled | — |
| `wmsxwda` | **Meta Tunnel** | **Up** | `fdfe:dcba:9876::1`（ULA） |

**结论修正**：对端不是普通家宽/办公网，而是**装了深信服 aTrust 零信任客户端、且 Meta Tunnel 处于 Up 状态**的企业终端。这类客户端会接管路由与 DNS、把出站流量导入隧道，直接导致：

- STUN 看到的出口在多个公网 IP 间跳变（对应 `202.101.187.66` / `124.160.88.100` / `58.100.59.52`）；
- 映射表现为对称 NAT；
- UDP 打洞被隧道拦截，host 候选不可达。

**这比"对称 NAT"更根本**：即使路由器支持 UPnP，aTrust 也会绕过；只有 VPN 侧放行或改走 443/TCP 才可能通。

**与 ToDesk 的对比**：ToDesk 控制端 TCP 连接为 `27.155.119.32:443 / 8081 / 22362` 与 `175.27.148.17:443`——**全部走 443/8081**，这正是穿透企业零信任网关的典型设计（其广告也说支持"复杂网络环境"）。我们把 443/TCP 兜底当作"可选项"，在这类客户机上就是"不可用"。

---

## 36. 同机双实例产生两个设备号（2026-12-23）

**现象**：客户机 `CHINAMI-NFPJ1GD` 同时存在两个设备号——`980182133`（安装版，H.264）与 `44862887`（便携版，H.265），两者都能被连接，近期连接列表出现两条同名记录。

**边界**

[启动入口](../desktop/apps/desktop/src/app/main.cpp) 的启动器和 GUI 已有用户级单实例保护。服务以 SYSTEM 身份单独运行，服务宿主与便携版仍可能分别注册设备。不同设备号同时在线不能直接证明服务端替换了连接，信令时间线见 §41。

**本轮改动**

- 先查服务实际状态，停止中最多等 5 秒。服务不存在或已停止时正常启动。同目录、未启用无人值守且没有共享 GUI 的辅助服务可继续使用。查询失败或停止超时则取消本次启动，交互启动会说明原因。
- 发现活动服务时默认选「取消」。选「是」会中断该服务的会话。取得服务命令锁、复核进程 ID 后才请求停止，并再次检查结果。选「否」仅允许本次共存。只有 `ODESK_ALLOW_MULTI_HOST=1` 跳过服务冲突检查，用户级单实例保护仍然有效。自动启动和旧版子进程遇到冲突时直接退出。
- 对已注册且配置了机器身份的服务，管理员启动便携版且未选择共存时，在停服后持有 [identity-owner.lock](../desktop/apps/desktop/src/platform/windows/service/shared_identity.cpp)，退出时自动释放。新版服务监视器检测到占用后等待，不反复拉起宿主。便携版不导入机器身份，服务启动类型保持原值，退出便携版也不会主动重启服务。
- 未持有机器独占锁且未选择共存时，便携前端每 10 秒在后台查询一次本机服务的 `host-presence`。包括启动时无服务、仅有同目录辅助服务、后装或重新上线的服务。两端同时在线时提示一次，保留进行中的连接。旧服务不支持查询时仍需手动核对。
- 其他目录注册或归属未确认的服务不再自动弹出“修复”窗口。确需迁移时可从设置手动选择，操作会更新服务路径并重启服务。

**统一验收**

先确认机器上真实在线的宿主和设备号，历史列表保留旧设备并不代表它在线。分测无服务、同目录辅助服务、已停、停止中、运行中、无查询权限。运行中分别测取消、管理员接管和显式共存。检查 `0` 不跳过、`1` 跳过，自动启动无弹窗、无停服。接管期间手动启动新版服务，确认未新增第二个宿主，退出便携版后确认运行中的监视器能恢复宿主。普通权限另测重新上线提示。

**附带结论（12-23 13:10 诊断包）**

- 阶段 0 日志已生效：候选包含 `tcp-active` / `tcp-passive` / `prflx`，`Global IPv6: no`。
- 当时的候选出现多个映射地址和端口。不同候选可能来自不同套接字，不能单凭这一组端口认定 NAT 类型，参见 §38。
- `punch_advertise=true punch_remote_supported=true` 仅证明双方宣告能力，最终路径为中继。是否真正启动需结合 §38 的采样和状态日志。
- **H.265 硬编生效**：`Media Foundation hardware H.265 encoder: Intel® Hardware H265 Encoder MFT`，参考帧 3，目标 1080p30 @4.33 Mbps；实测中继下 H.265 明显优于 H.264 → 中继会话应默认优先 H.265，H.264 仅兜底。
- `relay_ready_ms` 的绝对时钟问题已改为 `ready_elapsed_ms`，见 [ICE READY 日志](../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp)。

---

## 37. 中继画质 R2：R1 下限其实被覆盖 + BWE 分量日志 + 中继帧率上限（2026-12-23）

**关键发现：R1 的 1.2 Mbps 中继下限并未真正生效。**`SetRelayPath()` 里只调了一次 `SendSideBandwidthEstimation::SetMinMaxBitrate()`，但
`CongestionControl::ResetConstraints()` 会用 `min_data_rate_`（仍是 300 kbps）再次调用
`SetBitrates()` → `SetMinMaxBitrate()`，把下限写回 300 kbps；路由切换分支里那次调用又包在
`if (initial_constraints_)` 里，等于从未执行。结果：中继下码率依旧可以掉到 300 kbps。

**本轮改动**（均在 `desktop/deps/submodules/minirtc`）：

1. 下限改为写进约束集：`SetRelayPath()` 先设 `min_target_rate_` 再 `ClampConstraints()`，让
   `ResetConstraints()` 统一把 1.2 Mbps（中继）/ 300 kbps（直连）下发给带宽估计、延迟模型与探测控制器；
   启动阶段同步 `initial_constraints_->min_data_rate`，避免首个 process tick 又覆盖回去。
   日志新增 `min_bps`，可直接确认下限是否生效。
2. BWE 周期日志从「只有 target/ack」补齐为
   `target_bps / delay_bps / ack_bps / pushback_bps / min_bps / delay_state / fraction_loss /
   rtt_ms / limited_cause / enc_ratio`，用来区分「估计掉到下限」「延迟检测 overusing」与「编码器跟不上」。
3. `drain_large_queues` 增加 A/B 开关 `MINIRTC_PACER_DRAIN=1`：桌面端默认仍不排空（由帧准入丢帧），
   打开后 pacer 会为了守住 100 ms 队列上限而超过带宽估计发送，用于验证中继高 RTT 下的栈内排队。
   启动时打印 `Pacer queues: drain_large_queues=...`。
4. 中继帧率上限默认 30（`MINIRTC_RELAY_MAX_FPS` 可覆盖，`0` = 不限制）：中继出口通常 1–4 Mbps，
   60 fps 会把每帧码率摊薄并放大抖动。仅钳制捕获准入帧率，编码器与自适应降档逻辑不变。

**仍待真机验证**：中继下限 1.2 Mbps 在真实可用带宽 <1.2 Mbps 时会过发，需看诊断包里的
`fraction_loss / rtt_ms / pacing_bps` 再决定是否降到 1.0 Mbps。

---

## 38. 单 STUN 样本下的打洞条件与独立直连复查（2026-12-23）

**证据（`Odesk-diagnostics-20261223-131000`）**：整场会话只有一条
`ICE STUN sample: sequence=1 samples=1 mapping=insufficient-samples`，
但日志同时宣告 `punch_advertise=true punch_remote_supported=true`，之后再无任何打洞事件。

**机制**：`MaybeStartPunch()` 的入门条件是 `punch_mapping_updated_`，而它只在
`OnStunMappingStatic()` 里 `analysis.samples >= 2` 时才置位；`AnalyzeNatMappings()`
按 STUN 服务器 `ip:port` 去重，所以**必须有两个不同出口的 STUN 服务器**才可能满足。
服务端默认只签发一个 `stun:<endpoint>`（`server/src/admin/runtime_settings.cpp`），
于是映射分析永远停在 `insufficient-samples`，打洞代码从未启动。

**结论**　该日志的单样本不足以武装旧打洞流程。能否直连还取决于网络和候选，不能仅据这份记录确定 NAT 类型或预测成功率。独立复查已有候选是另一条路径。

**前一轮诊断**（`desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp`）：

- `LogNatVerdict()` 最初比较候选列表中首个 srflx 与 prflx 端口。多网卡时这两项可能分属不同套接字。本轮改用同一流、组件、本地地址和端口的 STUN 样本，对照 prflx 的地址与端口。`observed-same`、`observed-different` 只描述本次观察，无匹配时为 `unknown`。
- `MaybeStartPunch()` 在因映射样本不足而无法武装时补一条一次性
  `event=not-armed reason=mapping-samples`，不再静默。

**为什么不照搬 RustDesk 的「对称 NAT 1 秒回退」**：RustDesk 是先拨直连、超时再回退，
所以 `connect_timeout` 取 `MIN=1000 ms`（`src/client.rs:1434` 附近）能直接省时间。
我们走 libnice，relay 候选与直连候选是并行检查的，relay 会先 READY——13:10 实测
`gather 13:08:36.15 → ICE READY 13:08:36.537`，共约 380 ms，没有"先等直连"的路径可缩短。

**本轮改动，待统一测试**

1. [MiniRTC](../desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp) 支持单独协商 `a=x-minirtc-direct-recheck:1`。两端新版桌面、自动 UDP/TCP、单组件且协商 SRTP 时，首选中继后约 35～40 秒复查原有直连 UDP 候选。此前收到有效直连响应才可在 90～95 秒再查。保留 DTLS 验证、双方同意、进程预算及初始 30 秒升级窗口。旧版按双方已有能力保留 60～65、180～185 秒的复查或跳过。代理、强制中继、定向直连不参与。
   - Odesk 桌面构建默认开启独立协商，单独构建 MiniRTC 时设 `MINIRTC_ICE_DIRECT_RECHECK=1` 开启。对照组设 `MINIRTC_ICE_DIRECT_RECHECK=0` 恢复旧协商，设 `MINIRTC_ICE_LATE_CHECKS=0` 关闭全部延后复查。修改后重启相应进程，核对 `ICE READY` 日志的 `direct_recheck` 和 `late_check`。
2. 单台 3 Mbps 服务器先用默认配置。仅在有受信任的独立公网 STUN 时，按 [部署文档](../server/docs/DEPLOYMENT.md) 设置 `ODESK_EXTRA_STUN_URLS` 并重建信令服务容器。额外地址只做 STUN，不增加 TURN 分配。完整列表 `ODESK_ICE_SERVERS` 和管理端 ICE 覆盖优先。多 STUN 版本并行收集，旧库单端点模式按进程内连接顺序轮换。未预置第三方地址。
3. 记录 `ICE gathering done` 中的 `host_tcp`、`host_v6_unscoped`、`srflx_udp`。非链路本地 IPv6 包括 ULA，仍须检查是否有公网地址。`max_stun_ips_per_socket` 表示单套接字观测到的最多 STUN IP 数。同一 IP 的多个别名或端口不等于独立视点。

**对照验收**　按同网、家庭跨网、单位跨网、可用公网 IPv6 各串行连接 20 次，同一对设备做新旧版本对照。每次至少保持 110 秒，旧延后复查组至少 195 秒。记录总次数、失败、首次直连、首次中继后转直连、最终中继、首帧耗时和服务器出网。首次直连率按首次直连数除以总次数，升级率按成功升级数除以首次中继数。核对 `ICE late check`、`ICE relay upgraded to P2P` 和各路中继份额，转直连后应释放份额。另测关闭复查、混合版本、代理和强制中继。无第二视点或 IPv6 的组标明缺项。对端网络不允许直连时，仍以中继连续可用为验收条件。

---

## 39. ToDesk 对照实测：它不打洞，静态 5 fps 走 443 中转（2026-12-23）

**对照数据（同一对机器：i5-9300H+GTX1650 主控 → i7-14700 被控 473994062）**

- ToDesk 5.5 连接详情：`帧率 5fps`、`网络延时 4ms`、`丢包 0%`、`画面质量 高清`、
  `编码模式 H.264（硬编 Intel / 硬解 Nvidia）`、`采集 DXGINative`、1080p100%。
- 被控机 `netstat -ano`（会话进行中，ToDesk PID 25324，内网 192.168.16.51）：
  - `TCP 192.168.16.51:63502 → 123.156.165.48:443`（浙江电信/杭州，就近节点）
  - `TCP 192.168.16.51:57441 → 42.194.191.45:443`（腾讯云广州段，信令/账号）
  - `UDP 0.0.0.0:59548` 只有本地 socket，**没有任何 UDP 对端**
  - `TCP 0.0.0.0:25000 LISTENING`（局域网直连入口，仅同网段用）

**结论**：ToDesk 这次**没有打洞**，媒体走 TCP 443 到就近节点中转。4 ms 是到杭州节点的
RTT，不是 P2P 延时。它「稳」来自三点：① 443 穿透深信服/企业防火墙；② 静态桌面只有
5 fps、码率接近 0，TCP 队头阻塞暴露不出来；③ 节点在同省电信。所以「对称 NAT 也能连」
不是它突破了口子，而是它根本不需要 NAT 映射。

**R4 改动（`desktop/deps/submodules/minirtc/src/transport/ice_transport_controller.cpp`）**

- 平衡模式的自适应帧率地板是 30 fps（`video_adaptation_policy.h:56`），画面完全静止
  也按 30 fps 空转，把中继出口占满。现在**中继 + 已确认静止**时把准入帧率压到
  `kRelayDefaultStaticFrameRate = 10`（间隔 100 ms，鼠标一动基本无迟滞）。
- 复用现有静态判定 `StreamContext::static_content_candidate`（`static_alr || idle_detail`，
  在带宽自适应里按秒更新），不新增检测器；直连与运动场景不进入该分支。
- `MINIRTC_RELAY_STATIC_FPS` 可调（5 对齐 ToDesk 实测，`0` 关闭），便于真机 A/B。

**对后续路线的判断**：要打平 ToDesk 的体感，优先级应是「静态降帧（已做）→ 就近节点 +
自有 443 媒体隧道 → 多 STUN 出口/端口预测」。对称 NAT 打洞只对锥形 NAT 用户有价值，
对 CGNAT + 深信服这类现场是死路。

---

## 40. 中继画质研究进度（2026-12-23）

本轮（R1–R4 + 服务器侧实测 + 后续方案设计）的完整记录已单独成文：
[`ODESK-RELAY-QUALITY-RESEARCH.md`](ODESK-RELAY-QUALITY-RESEARCH.md)。

12 月 23 日的低速样本、24 日临时 10 Mbps 对照和回退 3 Mbps 后的版本必须分开比较。`29c2b21` 记录关闭 R4 后帧率恢复，双门槛方案没有奏效。`6082707` 记录恢复 3 Mbps 配置，`21a614d` 记录下载与中继重新共用出口。当前版本和工作区参数见研究文档 §10、11。临时 CI 限制已由 `fc974ec` 回滚。

## 发布记录：v0.4.1-20261221

- 内容：`ee092fd`（IP 直连 TLS 证书校验修复）+ `24be81d`（本地化文案恢复）+ `f1bd973`（版本号与发布说明）。
- 构建：tag `v0.4.1-20261221` 触发的四端签名构建全部成功；产物为 Windows x64（安装版/便携版）、macOS arm64（pkg/zip）、Linux amd64/arm64 deb、虚拟桌面 xfce deb。
- 渠道：GitHub Release `v0.4.1-20261221`（prerelease）、`latest` tag 与 `latest` Release 已同步到 `f1bd973`；安装包与 `version.json` 已上传下载站，`https://version.odesk.online/version.json` 的 `tagName` 为 `v0.4.1-20261221`；管理后台已发布公告“v0.4.1-20261221 更新公告”（ID 6）。
- 校验：下载站 8 个 `odesk-*` 文件均返回 200/206，本地下载的资产 sha256 与 GitHub 清单一致。

---

## 上游最新代码能力评估（2026-12-18 晚核对）

核对基线：

- 桌面端上游 `origin/dev`：`395be82c`（2026-12-18 17:33，v1.7.13-1 之后共 9 个新提交），MiniRTC 指向 `ac9fc19`；
- 服务端上游 `origin/cli`：`a7e8cef`（2026-12-17，无新增）；
- Web 上游 `origin/main`：`8774458`（2026-12-15，已通过 `5695688` 同步）；
- Odesk 当前 MiniRTC 不包含上游最新 `0d03d8a`、`70460d8`、`bf0ce93` 等 Balanced 画质改动。

| 问题 | 上游最新是否能解 | 说明 |
|---|---|---|
| 问题 14：1080p 很快掉档 / 29fps 升级探针失败 / 静态犯错觉 | 部分能 | 上游 `793de2bf` / `b8496a0d` / `75027e3e` 引入 MiniRTC `0d03d8a`、`70460d8`：Balanced 在码率不足时先降帧率（30→24/20/15）再降分辨率、移除 `low_frame_rate required_fps` 卡死逻辑、重构关键帧预算和静态保持；`a3e70bfe` 还修 NVDEC 分辨率变化缓冲。限制：无法突破中继 ~2.3Mbps 带宽，不会让 1080p30 动态画面成立；也没有修 DXGI→GDI 回退和 WGC ret=86（上游这批提交未改 Windows 采集代码）。 |
| 问题 15：AMD 被控机跨网只能中继 | 基本不能 | 上游最新 MiniRTC 新提交集中在视频分层/码率/画质，没有新增 NAT/CGNAT/对称 NAT 打洞方案；已有 direct-path probing 改动在当前基线中已存在。根因需现场处理 CGNAT/双层 NAT、360/Windows 防火墙入站和 IPv6，或另行做 ICE/NAT 增强。 |
| 问题 11：AMD 卡住 + 360 报木马 | 基本不能 | 当时比较的上游改动未覆盖 Windows 输入和会话助手。`395be82c` 处理更新时的桌面快捷方式。T08 的安装告警、输入失败及签名状态按 §11 分别核对。|
| 问题 13：本端消息中心空白 | 上游有相关重构，但本地可小修 | 根因已定位为 Windows 托管宿主前端漏调 `announcements_.SetConnected(online)`；上游最新通过 `d0915184` 的注册消息路由重构覆盖了这条路径，但整体重构很大，本次本地已做最小修复，无需整包引入。 |
| 问题 8：Web 2K/卡顿 | 已有本地修复，上游无替代 | 上游 Web 仍停在 `8774458`（已同步）；本地 `9de4e0d` 已修复 Web 默认画质、HEVC 标记、QoS 宽限。后续可选择性合并新版 MiniRTC 画质改进，但不能覆盖本地修复。 |
| 新发现（非已列问题） | 可选同步 | 上游 `395be82c`：Windows 更新时避免重复重建桌面快捷方式（refs #1150），可后续同步。 |

**结论**：上游最新代码真正有价值的是问题 14 的 **Balanced 自适应画质重构**（优先保分辨率、降帧率，而不是快速掉分辨率，且修掉 29fps 探针失败），值得优先移植 `793de2bf` 之后的 MiniRTC 改动；问题 11、13、15 仍需本地/现场解决，不能指望上游最新提交直接修好。

---

## 后续行动清单

见文首[当前排期与验收](#当前排期与验收)。旧版清单已合并，历史诊断保留在对应章节。

## 参考与排查材料

- 私有计划 `ODESK-PLAN.md` 由 `.gitignore` 排除，公开仓库以本页排期为准。
- 近日诊断包：`.work/logs/Odesk-diagnostics-20261218-084335-win/`
- Windows 发布工作流：[desktop-build.yml](../.github/workflows/desktop-build.yml)
- Windows 安装脚本：[nsis_script.nsi](../desktop/apps/desktop/scripts/windows/nsis_script.nsi)
- Windows 输入注入：[windows_input_injector.cpp](../desktop/apps/desktop/src/platform/windows/input/windows_input_injector.cpp)
- 会话助手注入：[session_helper_main.cpp](../desktop/apps/desktop/src/platform/windows/service/session_helper_main.cpp)
- 静态画面保持策略：[ice_transport_controller.cpp](../desktop/deps/submodules/minirtc/src/transport/ice_transport_controller.cpp)
- 自动更新主流程：[main.cpp](../desktop/apps/desktop/src/updater/main.cpp)
- Windows 更新平台层（进程退出等待/服务停止/安装器调用）：[update_platform.cpp](../desktop/apps/desktop/src/platform/windows/updater/update_platform.cpp)
- 信令 TLS 校验：[ws_client.cpp](../desktop/deps/submodules/minirtc/src/ws/ws_client.cpp)
- Windows 采集与回退看门狗：[screen_capturer_win.cpp](../desktop/apps/desktop/src/platform/windows/screen_capturer/screen_capturer_win.cpp)
- 中继 QoS 与码率探测：[congestion_control.cpp](../desktop/deps/submodules/minirtc/src/qos/congestion_control.cpp)
- 下载/更新站点 nginx 配置：ECS `/etc/nginx/conf.d/odesk-updates.online.conf`（`version.odesk.online` 仍指向 ECS）
- 下载资源：OSS `odesk-downloads-2026`（华东1 杭州，公共读）+ CDN `download.odesk.online`（CNAME `download.odesk.online.w.kunlunea.com`）
- CDN 证书：`odesk-le-20261217`（2027-03-17 到期，需提前更新）
- 12-22 诊断包：`.work/logs/Odesk-diagnostics-20261222-093527/`、`-100735/`、`-124428/`
- 文件传输 bulk 限速：[bulk_data_channel.h](../desktop/deps/submodules/minirtc/src/transport/channel/bulk_data_channel.h)
- 编码器工厂：[video_encoder_factory.cpp](../desktop/deps/submodules/minirtc/src/media/video/encode/video_encoder_factory.cpp)
- 编解码协商（H.265 条件）：[minirtc_connection.cpp](../desktop/deps/submodules/minirtc/src/pc/minirtc_connection.cpp)
- 中继服务配置：ECS `/etc/turnserver.conf`（`max-bps` / `min-port` / `max-port`，备份 `turnserver.conf.bak-20261222`）
- 服务器出网核查：`sar -n DEV -s 11:20:00 -e 13:00:00`（ECS）
- 开源项目技术对比（RustDesk / Sunshine / GoDesk / BilldDesk / CrossDesk）：[ODESK-OSS-COMPARISON.md](./ODESK-OSS-COMPARISON.md)
- 开源能力逐条对照（现状 / 判断 / 落点）：[ODESK-OSS-PARITY.md](./ODESK-OSS-PARITY.md)

---

## 41. 画面每 2.5–3 分钟周期性变糊与信令断连（2026-12-24）

**现象**

中继画质修复（R1–R4、编码器退避、带宽 10 Mbps）之后，1080p30 / 4.3–4.9 Mbps 已经能稳定跑到，但画面每 2.5–3 分钟会短暂掉到 15 fps / 1 Mbps / 960×540，几秒后自行爬回。

**证据链**

被控端日志（12-24 12:09–12:15）：

```
12:09:45.632  Traversal using relay server
12:12:16.025  Using per-connection ICE configuration, endpoints [3]
12:12:16.266  Remote user joined transmission      ← 对端重新加入
12:12:16.266  Nice agent init ...                  ← ICE agent 整场重建
12:12:16.298  Sending offer
12:12:16.304  ICE state change: gathering
12:12:42.185  Ice closed / Retire peer connection  ← 旧连接 26 秒后才关
12:15:07.512  （同样的流程再来一次）
```

主控端日志：WebSocket 每 60–80 秒 `Reconnecting WebSocket...`，且始终停在 `attempt=6 base_seconds=60`。

服务端日志（`journalctl -u odesk-server`）：

```
12:19:52  connection [337|C-472102709] closed code=1006 error=[stream truncated]
12:20:00  connection [338|C-472102709] closed code=1006 error=[stream truncated]   ← 只活 6 秒
12:20:50  Bind host  [C-472102709] to transmission [C-472102709]
12:21:16  Bind guest [C-472102709] to transmission [694492911]
```

历史日志中有 `C-913893987` 与 `C-472102709` 的会话释放记录，另有累计值 `preopen_failures_total=99`。这几段日志的时间窗不同，不能据此定位同一次断开。

**源码复核**

- [桌面控制端](../desktop/apps/desktop/src/gui/runtime/connection_runtime.cpp) 用 `C-` 加本机设备号建立控制连接。[信令登录](../server/src/signal_negotiation.cpp) 按身份绑定会话，[连接管理](../server/src/transmission_manager.cpp) 还会为同一个 `C-` 身份保留其他连接。两条不同的 `C-` 记录不能证明被控机上的两个宿主在争用同一条连接。
- `1006 / stream truncated` 说明连接异常结束。历史记录能确认部分时刻发生重新加入及 ICE 初始化。仍需用同一次连接的日志区分空闲路由失效、网络切换、服务重启、重复加入和媒体链路降档。
- 历史画质数据来自 10 Mbps 出网。3 Mbps 服务器按实际限制对照，不能用 4.9 Mbps 作为通过线。

**本轮改动**

- [心跳策略](../desktop/deps/submodules/minirtc/src/ws/heartbeat_policy.h) 在登录成功并协商心跳后开始计时。满 20 秒后，当前连接收到信令消息、服务端 Ping 或匹配的 Pong 才清零重试计数，每次连接仅清零一次。仅 TCP 建连、短时反复掉线不会触发。未协商心跳的旧服务端仍需满 60 秒且有心跳。
- 协商 60 秒的健康连接继续等待服务端探测，客户端空闲 72 秒才主动探测。若异常关闭或探测失败时已空闲至少 15 秒，同一客户端后续的 60 秒协商改在空闲 20 秒时主动探测。协商 20 秒的连接仍保留 12 秒余量。保留 15 秒 Pong 超时、服务重启错峰和服务端指定的重试下限。
- [WsClient](../desktop/deps/submodules/minirtc/src/ws/ws_client.cpp) 输出 `Signaling heartbeat`、`Signaling transport closed` 和重新调度日志，记录心跳间隔、连接存活时间、最后活动距今时长、待确认探测、上次往返耗时和退避次数。没有改变服务端身份规则或媒体会话准入。

**统一验收**

1. 先只开一个宿主。直连和中继各跑 15 分钟，分段静止、滚动和视频播放。单台 3 Mbps 服务器先测单路，保持中继预算开关一致。
2. 记录两端同一时间段的 `uptime_ms`、`idle_ms`、`heartbeat_s`、`pending_ping`、`last_rtt_ms`、`attempt` 和服务端关闭时间，再对照 `Remote user joined`、`ICE READY`、编码尺寸、帧率、发送队列。仅画质下降时转查 §29、§40。
3. 在测试网络做一次短断网后恢复，单独验证短连接连续失败仍退避，稳定连接收到有效活动后下一次自动重试从第 1 档开始。如果已触发空闲回退，核对下一次协商日志中的 `idle_probe_s=20`。另测正常服务重启保留错峰。重连应恢复原设备，不能产生重复远控窗口。
4. 只有需要对照时才按 §36 显式允许共存，分别记下连接所用设备号。复测前保持视频参数与网络路径不变。

---

## 42. 远程剪贴板复制与 Ctrl+V（2026-12-24 新反馈，区别于 12-15 已验的 Q6）

**现象**

远程会话中复制内容到对端不成功（用户新增反馈）。

**已知相关信息**

- §16 曾出现目录浏览与剪贴板一起失效，重开托盘 GUI 后恢复。Windows 服务保留 RTC 连接，用户 GUI 持有剪贴板状态。重新挂接 GUI 后，浏览器数据通道可能仍在线，原 GUI 的握手与分片状态已经消失。
- 便携版和安装版分开记录，避免把不同设备号的日志混在一起。

**本轮修复范围**

- Web 按 `RTCPeerConnection.sctp.maxMessageSize` 为文本、文件头和 UTF-8 文件名留空间。同步发送失败时不留下未结算的 ACK 定时器。写入超时后，先通过同一通道重发 HELLO，收到 READY 后再按原重试次数补发。通道被替换时终止旧写入。
- [Windows 用户前端](../desktop/apps/desktop/src/platform/windows/gui/application/local_host_application.cpp) 等到 GUI 的 `hello` 后再开放转发。未成功入队每 500 ms 重试，15 秒未收到状态则重新挂接。[本地管道](../desktop/apps/desktop/src/platform/windows/service/local_host_channel.cpp) 按连接代次检查排队、取消息和重连。已授权会话只保留 Web HELLO 标记，重挂时恢复协议状态，禁止重放旧文本、请求或半包。断开时随原会话清除标记。
- [原生剪贴板](../desktop/apps/desktop/src/gui/features/clipboard/clipboard_controller.cpp) 的短延迟重试绑定原窗口和连接。超出 4 MiB 的新文本标记发送失败，避免下一次粘贴带出旧内容。等待回执时按大小为 128 KiB 以内的传输留出最多 1 秒额外时间，超过 128 KiB 仍为 5 秒上限。Windows 本地写入重试窗口维持 750 ms，超时不自动补按粘贴键。
- [Web 快捷键和面板](../web/src/SessionView.tsx) 等待远端确认写入才发送粘贴键或显示成功。读取权限被拒、空文本、写入失败、切换会话或窗口失焦时不补按 Ctrl+V。只需粘贴远端原有内容时，可在剪贴板面板手动选择。自动同步避免轮询重叠，后一次复制会取消旧请求的重试。切换自动同步开关不会再次写入之前的远端事件。
- 排查时查 `Clipboard IPC`、`Frontend hello`、`Clipboard paste cancelled` 和 `Clipboard text not sent`。转发诊断只记录状态、流标签、字节数和结果，不打印文本。SYSTEM 不读写用户剪贴板。
- [Mac 修饰键映射](../desktop/apps/desktop/src/gui/features/input/macos_modifier_swap.h) 在启用 Ctrl/Cmd 互换时暂缓发出物理 Ctrl 对应的 Win，心跳也不提前按下 Win。Mac 到 Windows 的 Ctrl+C/X/V 使用 Ctrl，等待剪贴板回执时保留原顺序。连续快捷键若已下发 Win，在发 V 前先切回 Ctrl。Web 在 Apple 键盘上把 Command 映射为 Ctrl，回执到达时若仍按有其他键则取消补按，Ctrl 发送失败时不发 V。

**统一验收**

1. 分测桌面到桌面和 Web 到安装版，两个方向各复制 20 次，覆盖中文、表情、多行、重复文本和快速连续复制。跨分片测试用约 20 KiB 文本，另测 Web 超过 128 KiB、原生超过 4 MiB。
2. 先给远端剪贴板放入易识别的旧值，再拒绝浏览器权限、关闭同步、模拟占用或超限。验证失败不会自动粘贴旧值、面板不会提前报成功。显式“粘贴远端已有内容”应仍可用。切换只读、失焦和更换会话后，迟到确认不能触发按键。
3. 在服务继续托管当前 RTC 的前提下断开再挂接 GUI。恢复后第一笔先从被控端复制到 Web，再反向测试。确认目录浏览正常，半包和旧回执不会跨会话生效。若整个宿主也退出，单列为完整重连测试。
4. Mac 原生与 Web 分别用左右 Ctrl+V、Cmd+V 各粘贴 20 次。按住 Ctrl 连用 C、X、V，另测 Ctrl+D 后不松 Ctrl 再按 V。覆盖关闭同步、回执前松键、丢焦点、超时、回执前按 Win、AltGr。确认没有误弹历史、重复输入或卡键。原生关闭互换后单测映射出的 Win+V，Windows 主控特意按 Win+V 时应保留原行为。
5. 在 3 Mbps、2 GiB、2 核测试机上沿用共享中继预算 2.2 Mbps。单会话和两会话各观察 10 分钟，记录粘贴耗时、画面停顿、语音连续性与中继总出口。此批不新增服务端轮询、转码或常驻任务。


## 43. v0.4.2-20261224 发版与下载链路验证（2026-12-24）

**版本与产物**

- tag `v0.4.2-20261224`，commit `2bf7199`；桌面版本 0.4.2。
- CI run `51535006411`：Windows x64、Linux amd64/arm64、macOS arm64 全绿，`Publish Release` 成功，GitHub Release 14 个资产。
- 8 个安装包（Win 安装/便携、macOS pkg/便携、Linux amd64/arm64、两个 XFCE 虚拟桌面包）已同步到 ECS `/var/www/html/downloads`、OSS 桶 `odesk-downloads-2026`，并刷新 CDN；逐个回验 `https://download.odesk.online/...` 返回 200 且长度与清单一致。

**带宽与 QoS 配置（本次发版口径）**

- 发版当时出口带宽为临时 10 Mbps，中继目标码率上限 6.5 Mbps（`ice_transport_controller.cpp` 的 `RelayTargetBitrateCap()`），pacer 中继系数 1.2，coturn `max-bps=0` 放开。
- 12-24 晚出口回退 3 Mbps：中继上限默认改回 **2.6 Mbps**（`bitrate_limits.h` 的 `kRelayDefaultTargetBitrateBps`，10 Mbps 部署可用 `MINIRTC_RELAY_MAX_BPS=6500000` 覆盖），下限 1.2 Mbps、起步 1.5 Mbps、pacer 1.2 倍不变；同时新增重连保留中继带宽估计（按对端缓存上次目标码率，TTL 45 分钟；中继→中继选路重建沿用当前估计）与中继路径采集帧率钳制到 30 fps，详见 `docs/ODESK-RELAY-QUALITY-RESEARCH.md` §11。

**发版过程暴露的两个环境问题**

1. `download.odesk.online` 的证书此前只覆盖 `version.odesk.online`，HTTPS 下载必然主机名不匹配（问题 33），已修复。
2. `download.odesk.online` 走阿里云 CDN，源站是 OSS 而不是 ECS；只把包放到服务器目录不会生效，必须上传 OSS 并刷新 CDN（`RefreshTaskId 34104214363`）。

**清单与公告**

- `version.json` 已用 `.runtime/update` 的 Ed25519 私钥签名并上传 `version.odesk.online`，`latest_version = 0.4.2-20261224`，旧版备份为 `version.json.bak-20261224`。
- 管理后台公告已发布（id 7，`v0.4.2-20261224 更新公告`）。
- GitHub `latest` tag 已移动到 `2bf7199`，`latest` Release 只保留说明并指向 `download.odesk.online`，旧 0.4.1 资产已从 latest 清掉以免误下（版本化 Release 仍保留）。

## 44. v0.4.3-20261224 发版与下载站回退 ECS（2026-12-24）

**版本与产物**

- tag `v0.4.3-20261224`，commit `f03f0b8`（3 Mbps 中继 QoS：上限 2.6 Mbps、重连保留 BWE、中继采集钳 30 fps）；CI run `51599938178` 四端构建与 Publish Release 全绿。
- GitHub Release `v0.4.3-20261224`（prerelease，14 个资产）已生成，全部资产带 sha256 digest。
- `version.json` 已用 Ed25519 私钥重新生成并上传 ECS，`latest_version = 0.4.3-20261224`；旧版备份为 `/var/www/html/version/version.json.bak-20261224-2248`。
- 管理后台公告已发布（id 8，`v0.4.3-20261224 更新公告`）。
- GitHub `latest` tag 已移动到 `f03f0b8`，`latest` Release 更新为 0.4.3 说明且不挂资产（仅作备份通道）。

**OSS / CDN 欠费与回退**

- OSS 桶 `odesk-downloads-2026` 访问返回 `403 UserDisable`，CDN 域名 `download.odesk.online` 状态 `offline` 且 DNS 已指向 `offline.specialcdnstatus.com`，自动更新链路中断。
- 已把云解析 `download` 记录从 CNAME（`download.odesk.online.w.kunlunea.com`）改回 **A `121.40.139.130`**（TTL 600），回退到 ECS 直连；ECS nginx `odesk-updates.online.conf` 与证书（SAN 含 `download`、`version`，2027-03-24 到期）均保留，无需改客户端。
- 8 个安装包已在 ECS `/var/www/html/downloads` 就位并经 sha256 校验（`FAILURES=0`），`version.json` 中 7 个下载 URL 逐个返回 `206`。ECS 出口与中继共享带宽，后续需要评估是否迁到免费/低价对象存储或清理历史包。
