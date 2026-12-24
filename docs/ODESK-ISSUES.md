# Odesk 问题记录与处理跟踪

> 最后更新：2026-12-24  
> 基准：`main` 分支，最新发布 `v0.4.1-20261221`  
> 状态说明：✅ 已修复　🟡 已修复待验证 / 部分解决　🔴 未修复

## 问题总览

| ID | 时间 | 问题 | 状态 | 处理/对应提交 |
|---|---|---|---|---|
| 1 | 2026-12-18 | Windows 便携版被控记录突然消失、没有数据 | ✅ | `8bbf974` |
| 2 | 2026-12-18 | 移除自动画质偏好后 CLI/桌面端编译失败 | ✅ | `bebde03` |
| 3 | 2026-12-18 | Mac 退出报异常 | 🟡 | `59fd0b0`，待 Mac 真机回归 |
| 4 | 2026-12-18 | Windows 被控端输入卡死、画面闪烁 | 🟡 | `1048af4`，AMD 主机仍有 360 场景，见问题 10 |
| 5 | 2026-12-18 | Windows 打包缺失 VB-CABLE 虚拟麦克风 | 🟡 | `0454e9a`，待安装包/麦克风回归 |
| 6 | 2026-12-18 | Web 连接密码明文持久化/可被读取 | ✅ | `ab383cc` |
| 7 | 2026-12-18 | Web 相对上游的功能缺口 | ✅ | `5695688` |
| 8 | 2026-12-18 | Web 卡顿、2K 分辨率被降级 | 🟡 | `9de4e0d` + Web 已上线；需用新版宿主回归 |
| 9 | 2026-12-18 | 旧 IP:8443 残留入口与域名入口不一致 | ✅ | 运维停用旧配置，统一 `https://odesk.online` |
| 10 | 2026-12-18 | Windows 控制窗口顶栏闪白、全屏跳动 | ✅ | `6a723de`，已发布 `v0.2.0-20261218` |
| 11 | 2026-12-18 | AMD R5 430 被控机卡住 + 360 报木马 | 🔴 | 待现场验证 360 拦截；待代码签名与误报申诉 |
| 12 | — | 多控制端连接模式能力说明 | 说明 | 当前多对一，无独占开关 |
| 13 | 2026-12-18 | 本端消息中心全部看不到消息，但家里被控端能看到公告 | 🟢 已定位并修复 | 托管宿主前端（Windows 服务模式）未把公告连接状态同步给 `AnnouncementInbox`，导致永远不发起公告拉取；已补 `SetConnected` 同步（待 CI/真机验证） |
| 14 | 2026-12-18 | 刚连接能维持 1920×1080，随后很快降到 1696×954；偶发又“稳定”在 1080p30 | 🟡 部分修复 | 已定位：中继带宽受限 + DXGI→GDI 回退 + 静态内容保持造成假稳定。已同步上游最新 MiniRTC ac9fc19（Balanced 改为保分辨率降帧率、修 29fps 探针、NVDEC 尺寸重建等，待 CI/真机验证）；DXGI→GDI/WGC ret=86 仍需本地修 |
| 15 | 2026-12-18 | 该 AMD 被控机跨网始终直连不通、只能走中继 | 🔴 | 待排查：该机 NAT/CGNAT/双层 NAT、防火墙/360 或 IPv6 缺失 |
| 16 | 2026-12-19 | 被控机文件传输提示“无法读取远端目录”，浏览器/剪贴板转发失败 | ✅ | 非代码缺陷：Windows 服务模式下 GUI 前端镜像链路异常；完全退出 GUI 托盘并重开后重新 attach 到 SYSTEM 宿主即恢复 |
| 17 | 2026-12-19 | AMD R5 430 机自动更新失败：安装器报“未能恢复全部 Odesk 文件” | 🟡 | 安装器 `odesk_install_files.exe` 返回 44（RestoreFailed）。本地已加失败日志与更长重试/修复回滚判断，待下次发版验证；该机当前用 `v0.3.0-20261218` 完整安装包覆盖修复安装并给 360 加白名单 |
| 18 | 2026-12-19 | Web 端“下载 Odesk”被置灰无法下载；密码输入框无法查看已输入内容 | ✅ | Web 改为运行时读取 `version.odesk.online/version.json` 生成下载地址（含 `macos-arm64-portable` 推导），保留构建环境变量兜底；`version.json` 补 CORS；密码框新增小眼睛显隐按钮。已构建并部署到 `https://odesk.online` |
| 19 | 2026-12-19 | 被控端鼠标滚动页面/列表时明显掉帧 | 🟡 | 已本地对齐上游 v1.7.13-2：MiniRTC `ac9fc19→08d6339`（滚动/桌面编码节奏、队列背压、RTP/RTX/pacing 等 56 提交）+ 桌面帧拷贝移出呈现锁、采集按观看端降载等 14 项修复；待 CI 与真机 T23 回归 |
| 20 | 2026-12-21 | Mac 控制 Windows 时输入法中文/英文正常，但半角字符（尤其半角标点）无法按本机显示输入 | 🟡 | 根因：v1.7.13-2 对齐时漏了上游 `4bce4044`（#1079）桌面端 4 处 IME 路由改动，本地仍是旧 `ImeFallback` 顺序；且 macOS 控制端在无本地输入法时仍走物理按键，半角由被控端 IME 决定。已补齐 4bce4044，并对 macOS→Windows 无输入法场景改用文本通道 |
| 21 | 2026-12-21 | 画面持续很糊（608×342、1fps、75kbps），且手动画质偏好被移除 | 🟡 | MiniRTC 同步到 v1.7.13-4 固定版本 `c211982`（静止桌面降分辨率门限、空闲细节精修、关键帧恢复等）；恢复三档画面偏好与按设备记忆；起始码率改为直连 2.5 Mbps / 中继 1.5 Mbps；默认降级策略改 `MaintainResolution` |
| 22 | 2026-12-21 | 升级到 0.4.0 后一直显示“未连接服务器”，后台反复重连失败 | ✅ | 根因：服务端 Let's Encrypt 证书只有 DNS SAN，0.4.0 新增的 IP 目标证书校验触发 `err=64`。修复 `ee092fd`，随 `v0.4.1-20261221` 发布 |
| 23 | 2026-12-21 | 0.4.0 界面大量文案空白（设置页“主题”、最近连接主控/被控、关于页诊断按钮等） | ✅ | 根因：本地化 catalog 被截断，`localization_data.h` 文案数组 293→242 而 UI 引用到 291。修复 `24be81d`，随 `v0.4.1-20261221` 发布 |
| 24 | 2026-12-21 | Windows 自动升级每次卡满 45 秒，随后提示 `Installation failed or authorization was cancelled (code 1)` | 🔴 | 根因：`WaitForApplicationExit` 等不到无窗口孤儿宿主 `Odesk.exe` 退出；提权安装进程 stderr 被丢弃，只剩退出码。已定位，待修复（见第 28 节） |
| 25 | 2026-12-21 | 用户反馈清晰度稳不住：画面周期性变糊再变清，文字时清时糊 | 🟡 | 客户机全程 TURN 中继（1–2 Mbps）+ 静态保持每 6 秒抖动 + cursor-free 切换触发 DXGI 看门狗退化为 GDI + 每次从 480x270 起步。详见第 29 节 |
| 26 | 2026-12-22 | 用户称“中继能稳 1080p30，一动就掉帧”，同时文件传输只有几十 KB/s | 🟡 | 09:35 包：1080p 那段实际是 09:26 的**直连**，纯中继会话只到 960x540；硬编 MF/AMD MF 全失败退 OpenH264；cursor-free 再次掉 GDI；文件传输被 BulkPacer 压到 8 KB/s 量级。详见第 31、34 节 |
| 27 | 2026-12-22 | 该用户单位网络下始终中继（家里可直连） | 🔴 | 对端 srflx 同一公网 IP 四个端口映射（对称 NAT）+ host 候选只有虚拟网卡 `172.18.68.x` + 本机无全局 IPv6；唯一直连成功是同一局域网。详见第 32 节 |
| 28 | 2026-12-22 | 静止 1080p30，鼠标一动就掉帧；分辨率仍是 1080p 但画面很糊 | 🔴 | 12:44 包：可用带宽被估到 240 kbps（低于最小 300），同期 ECS eth0 仅 4 KB/s → 中继未被占满；直连也只有 562 kbps，而 ToDesk 同网可正常用 → 怀疑 BWE 低估 + 死保 1080p 策略。详见第 33 节 |
| 29 | 2026-12-22 | 文件传输吞吐只有几十 KB/s | 🟡 | BulkPacer 把文件当从属流量，视频活跃时只剩 `kMinRate=8192`；与上游 dev 哈希一致，上游没有“文件优先”设计。详见第 34 节 |
| 30 | 2026-12-23 | 同一台机器出现两个设备号（安装版 + 便携版同时运行） | 🟡 | 单实例互斥未跨安装/便携生效，两个宿主各自注册信令；实测 `980182133`（H.264）与 `44862887`（H.265）均可连接。便携版启动改为按运行状态三选处置（停安装版服务 / 双实例 / 退出，见第 41 节），待 CI 与真机验证 |
| 31 | 2026-12-24 | 中继画质修好后，画面每 2.5–3 分钟周期性糊一下再恢复 | 🟡 | 根因与问题 30 同源：安装版服务与便携版宿主并存，两个 device_id 抢同一 transmission，服务端顶掉旧连接（`code=1006 stream truncated`），ICE/DTLS 整场重建、BWE 从 1 Mbps 重爬。便携版启动改为按运行状态三选处置（停服务 / 双实例 / 退出），待 CI 与真机验证。详见第 41 节 |
| 32 | 2026-12-24 | 远程剪贴板复制不成功 | 🟡 | 新增反馈，尚未复现定位。与问题 16（服务模式 GUI 镜像链路异常）可能同源，需先确认宿主是否由 SYSTEM 服务托管。详见第 42 节 |
| 33 | 2026-12-24 | `download.odesk.online` HTTPS 报证书主机名不匹配 | ✅ | 该域 nginx 复用了只含 `version.odesk.online` 的 Let's Encrypt 证书；已 `certbot --expand` 加入 `download.odesk.online` 并 reload，两个域名 SAN 均生效 |
| 34 | 2026-12-24 | CI 四平台编译失败：libnice 归档校验值不匹配 | ✅ | GitLab archive 接口同一 URL 会返回不同字节（两轮报错互为反向）。改用官方发布包 `nice.freedesktop.org/releases/libnice-0.1.24.tar.gz` 固定 sha256，20 个补丁按 xmake 实际调用方式验证全过。见 `2bf7199` |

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

- 🟡 代码已修复并推送，待 Mac 真机回归确认。
- macOS 端连接后正常退出、断线退出、关闭主窗口三种路径各测一次，确认不再生成崩溃报告。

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
- 但 AMD R5 430 那台机器用 `v0.1.0-20261218` 验证时仍复现卡住，最新排查指向 **360 拦截 `SendInput`（error=31）**，不是原来的重试队列逻辑本身，见问题 11。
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

- 🟡 打包代码已修复并推送，待安装包/冒烟验证。
- 确认安装目录/便携包内存在 `VBCABLE_Driver_Pack46.zip`。
- 在被控端音频设置中确认虚拟麦克风设备可用。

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

**后续验证 / 未完成项**

- 🟡 需要把 Windows 被控端升级并重启到包含 `9de4e0d` 的宿主版本（如 `v0.2.0-20261218`），再验证：
  - 宿主日志出现 `Web negotiated video settings: quality=2`；
  - 2K 分辨率保持；
  - 反馈断档时码率平滑恢复，不再骤降到 500kbps。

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

**后续验证**

- Windows 本机 100% / 125% / 150% 缩放、多屏、全屏切换、从托盘/小窗切换焦点各回归一次。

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
  - 会话状态为 unlocked、Default 桌面可接收输入，但 `SendInput` 仍返回 `ERROR_GEN_FAILURE(31)`，符合外部安全软件/驱动拦截模拟输入的特征。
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
- 结论：**大概率是未签名 + 远控高权限/驱动组件导致的误报**，但不能只靠口头解释，需要正式签名与向 360 提交误报申诉。

### 11.3 已尝试的处理

- 代码层已同步 `1048af4` 的输入完整性路由、自动视频适配和残留帧清理；
- 已发布 `v0.2.0-20261218`（包含 Web 2K 修复和 Windows 标题栏修复）；
- 尚未对 AMD 机器完成“关闭 360 核晶/驱动防护”的 A/B 验证，也尚未做 Windows 正式代码签名。

### 11.4 未修复，后续处理方案

**短期现场验证（优先）**

1. 在 AMD 被控机上检查 360 隔离区，若 `odesk_session_helper.exe`、`odesk_service.exe` 或相关 dll 被隔离，先恢复。
2. 把 Odesk 安装目录/便携包目录加入 360 信任白名单。
3. 临时关闭 360“核晶防护/驱动防护”（或退出 360）后重连测试键鼠：
   - 如果输入恢复 → 确认是 360 拦截模拟输入，保留日志和 360 告警截图作为证据；
   - 如果输入仍失败 → 重新导出最新版诊断包，并查看 Windows 事件查看器的系统日志（WHEA、AMD 显卡 TDR、Kernel-Power 41 等），排除系统/驱动卡死。
4. 若画面恢复但仍只有低分辨率/低帧率，再检查 host 日志中是否仍停留在静态内容 hold，以及 `Video admission blocked` 是否持续。

**中期发布修复**

1. **Windows 正式代码签名**
   - 给 CI tag 发布流程接入正式签名证书（SignPath 或自有 Authenticode 证书）；
   - 签名对象：`Odesk.exe`、`odesk_service.exe`、`odesk_session_helper.exe`、`odesk_privacy_cursor_helper.exe`、`odesk_privacy_window.dll`、`odesk_unlock.dll`、updater/uninstaller，以及 installer 本身；
   - 便携包需对所有 PE 签名后再压缩；
   - 发布校验增加 `Get-AuthenticodeSignature` 检查。
2. **提交 360 误报申诉**
   - 通过 360 误报反馈入口上传签名后的安装包/zip 和文件哈希；
   - 记录申诉编号，发布公告中补充 360 白名单指引。
3. **降低启发式触发面**
   - 评估把 `VBCABLE_Driver_Pack46.zip`、`usbmmidd_v2` 从主安装包拆为“按需下载/明确授权安装”的可选驱动；
   - 保留版本信息、公司名、产品名，避免无签名/无元数据二进制；
   - 如果仍误报，增加安装包的版本化白名单说明与用户引导。
4. **旧 AMD 软件编码优化**
   - 对 `OpenH264` 软件编码场景增加低配策略（如上限 30fps、根据 CPU/编码队列动态降级）；
   - 确认输入恢复后静态内容退出 hold，分辨率能从 576×324 恢复。

**验收标准**

- AMD 被控机上打开 Odesk 信任后，远程鼠标、键盘、点击、拖拽均可用；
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
- 待 CI 构建后在本端 Windows 服务模式客户端回归：消息列表加载、公告详情、已读/未读、新公告推送、重启恢复。

**原排查记录（保留）**

**现象**

- 本端 Odesk Windows 客户端打开“消息”弹窗后列表为空白，没有显示任何历史消息或公告；
- 弹窗右上角仍显示“全部已读”和关闭按钮，界面没有报错提示；
- 同一时间家里被控端可以看到公告，说明服务端公告数据和发布流程本身是正常的；
- 截图：本地客户端主界面切到桌面墙，消息面板为空。

**当前判断**

- 🔴 尚未定位根因，未修复。
- 问题更像是**本端客户端/账号/网络链路**没有拉到或没有渲染公告，而不是服务端公告不存在：
  - 可能方向一：本端公告拉取接口请求失败、返回空，或当前登录账号/设备 ID 与公告可见范围不匹配；
  - 可能方向二：本端与家里的客户端版本不同，旧版本消息中心缺少公告拉取/展示逻辑，或本地缓存/已读状态把记录过滤掉；
  - 可能方向三：本端连接服务器地址/域名、登录态或 WebSocket 推送订阅异常，导致只显示空列表；
  - 可能方向四：本端或服务端返回的公告数据格式/时间/分页字段导致渲染过滤为空。

**后续排查步骤**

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

## 14. 刚连接能维持 1920×1080，随后很快降到 1696×954（待排查）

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

## 15. AMD 被控机跨网直连不通，始终走中继（待排查）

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
- 同局域网连接时（08:37、08:42、12:19）走 `host/udp` 或 `host/tcp-passive`，确认软件直连能力本身没有问题。
- 每次连接 `ICE STUN sample` 只记录到 `samples=1 mapping=insufficient-samples port_pattern=unknown`，说明 NAT 映射样本不足，端口预测/打洞增强可能没有发挥作用。

**原因判断（按可能性）**

1. **被控端所在网络 NAT 严格 / 对称 NAT / CGNAT 或双层 NAT**
   - 本地 `192.168.3.12` 经 NAT 后的公网映射无法被对端稳定访问；
   - UDP 打洞和 TCP 打洞都失败，只有中继可用；
   - 该机测速为杭州华数宽带，运营商侧可能存在 CGNAT/对称 NAT，或光猫+路由器双层 NAT。
2. **该机/网络缺少可用公网 IPv6**
   - 日志只保留 1 个 IPv4 候选，IPv6 link-local 被排除，没有全局 IPv6 候选；
   - 用户家用/办公电脑可能有 IPv6 或其他更宽松的 NAT，能走直连。
3. **360 / Windows 防火墙拦截入站 P2P 探测**
   - 这台机器安装了 360 且之前有拦截行为；
   - 中继是主动出站到 TURN 服务器，容易通过；直连需要接收对端地址的入站 UDP/TCP 打洞包，可能被 360 流量防火墙/Windows 防火墙拦截。
4. **控制端当前网络也有 NAT，但仅凭现象看被控端网络嫌疑最大**
   - 控制端自身也有私有地址 `172.18.68.86`，不过同一控制端能直连用户自己家/办公电脑，说明控制端侧不是唯一决定因素。

**后续排查步骤**

1. 在 AMD 被控机上查公网 IP 与路由器 WAN IP 是否一致：
   - 不一致 → 运营商 CGNAT；联系宽带开通公网 IPv4，或尝试 IPv6。
2. 检查光猫/路由器拓扑：
   - 若光猫拨号 + 路由器再次拨号 → 双层 NAT；
   - 改为光猫桥接 + 路由器 PPPoE，或开启路由器 UPnP / 为被控机设置 DMZ 后重测。
3. 检查路由器 NAT 类型 / 对称 NAT；尝试开启 UPnP、DMZ 主机，确认是否能直连。
4. 在 AMD 被控机上暂时把 Odesk 加入 360 信任/放行网络访问，并在 Windows Defender 防火墙允许 Odesk 专用/公用网络入站，再测直连。
5. 检查路由器/系统是否禁用 IPv6；如运营商支持 IPv6，开启后测试是否能建立 IPv6 直连。
6. 若现场无法改网络，软件侧可改进：
   - 增加多 STUN 服务器样本采集与 NAT 类型判定（当前 `samples=1`，打洞增强未生效）；
   - 记录并展示直连失败的具体阶段（NAT 映射、UDP 检查超时、TCP 失败），方便用户定位；
   - 评估端口预测/中继带宽优化，降低中继回退对画质的影响。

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

**修复（本地待发版）**

- [install_files.cpp](../desktop/apps/desktop/src/platform/windows/installer/install_files.cpp)：
  - 失败日志落盘到 `C:\ProgramData\Odesk\logs\odesk-install.log`（写盘不可用时回退 `%TEMP%`），记录安装根目录、失败操作/文件/Win32 错误码、回滚与最终结果；
  - `Preflight` 重试窗口 3s→15s，普通移动 1s→5s，回滚移动 10s，覆盖杀毒软件瞬时扫描锁；
  - 修正 `Restore()` 跳过旧 GUI 的逆序判断条件。

**现场处理（AMD 机当前版本）**

1. 临时退出 360（或关闭其文件防护/核晶），将 `C:\Program Files (x86)\Odesk` 与安装包加入信任白名单；
2. 下载并运行完整安装包 `odesk-win-x64-v0.3.0-20261218.exe`，保持安装目录 `C:\Program Files (x86)\Odesk` 覆盖修复安装；
3. 如安装目录残留 `.odesk-update-*` 临时目录，安装成功后确认已清理；
4. 下次自动更新若仍失败，查看 `C:\ProgramData\Odesk\logs\odesk-install.log` 定位具体文件与 Win32 错误码。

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

**修复（2026-12-19 本地批次，待 CI/真机验证）**

- MiniRTC 整体更新到 `08d6339`（56 提交，92 文件），保留 5 个本地补丁（Web QoS、pacing 零码率、ICE pacer 零配置、`MINIRTC_SHARED`、说明文档）；原 HEVC `SetHevc` 补丁由上游按协商 codec 构造 `ResolutionAdapter` 取代。详见 [UPSTREAM.md](../desktop/deps/submodules/minirtc/UPSTREAM.md)。
- 同步桌面端 `1be31a17`、`112b8126`、`cde93a27`、`3af9ec81`（DXGI 光标容错）、`a1fbc71d`（隐私屏光标交接不阻塞 GUI）、`da151dc4`（显示分辨率回读校验）等 v1.7.13-2 共 14 项修复；同步服务端 `e758ebb`（管理后台直连/中继统计）。
- 完整清单与真机回归项见 [ODESK-PLAN.md](./ODESK-PLAN.md) 1.5 节与 T23~T28。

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

**修复（2026-12-21 本地批次，待 CI 与真机 T31 验证）**

- 按上游 `4bce4044` 补齐上述 4 处桌面端改动（移动端不在本次范围）。
- [gui_application.cpp](../desktop/apps/desktop/src/gui/application/gui_application.cpp) `CurrentKeyboardLayoutMode()`：macOS 控制端在**本地无输入法**且宿主为 Windows 时改用 `Text` 模式，让布局解析出的字符（含半角标点）按原样提交，不再被被控端 IME 改写；本地输入法激活时仍走物理按键，保证远端 IME 组词。
- 半角仍受被控端 IME 标点模式影响：中文组词过程中 `, . ;` 等是候选翻页/音节分隔键，必须保持按键，需在被控端切换半角/全角。

---

## 21. 画面很糊 / 画质偏好被移除

**现象**

- Mac 控制 Windows 时画面明显发糊（截图读数：直连、0% 丢包、75 kbps、1 fps、608×342、551 ms 视频延迟、Quick Sync H.264），分辨率与码率长期停在低位；
- 1.7.13 系列曾把三档手动画质偏好（帧率优先 / 画质优先 / 平衡）统一改成“自动平衡”，用户无法按设备选择，且不记得上次选择。

**根因**

1. 视频码率地板偏高：`v0.3.1-20261219` 之前 MiniRTC 的静止桌面降分辨率门槛偏松，一次编码抖动就降到短边 342（< 540）；
2. 起始码率过低：本地仍沿用 `MiniRtcDefaultStartBitrateBps`（300 kbps），上游 v1.7.13-4 已改为直连 2.5 Mbps / 中继 1.5 Mbps；
3. 偏好在 1.7.13 系列被移除（本地 `bebde03` 跟随），协议里 `preference` 固定为 2，无法记忆用户选择。

**修复（2026-12-21 本地批次，待 CI 与真机验证）**

- MiniRTC 快照 `08d6339` → `c211982`（v1.7.13-4 固定版本）：静止桌面需反复队列延迟才降分辨率、空闲桌面细节精修（HEVC/硬件/软件编码）、AV1 启动期容忍单次延迟、按像素预算保持偶数尺寸、窄带保护桌面首帧等，详见 [UPSTREAM.md](../desktop/deps/submodules/minirtc/UPSTREAM.md)。
- 桌面端恢复手动画质偏好（对齐上游 `103f2500` 桌面部分）：
  - [preview_subscription.h](../desktop/libs/wire/include/preview_subscription.h) 重新携带 `preference`（0 帧率优先 / 1 画质优先 / 2 平衡），稀疏预览（fps 1/8）自动按画质优先；
  - [stream_window.slint](../desktop/apps/desktop/src/gui/ui/stream_window.slint) 画面菜单新增“画面偏好”一行；
  - [remote_display_settings_store.cpp](../desktop/apps/desktop/src/gui/features/settings/remote_display_settings_store.cpp) 按设备记忆选择；
  - 宿主按请求的偏好调用 `MiniRtcUpdateVideoSettings`，不再一律 Balanced；默认策略改为 `MaintainResolution`（保分辨率）；
- 起始码率默认值改为直连 2.5 Mbps / 中继 1.5 Mbps（[config_center.h](../desktop/apps/desktop/src/config_center/config_center.h)）。
- 移除上游已下线的 `MiniRtcGetVideoSourceFrameRateLimit` 采集帧率反压逻辑。

**后续验证**

- 被控端/控制端均为新版本时，画面菜单可选择三档偏好并重连后保留；
- 复现原截图场景（Mac → Windows，Quick Sync H.264）确认短边不再掉到 540 以下、码率随内容恢复。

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

**修复（2026-12-21 本地批次 2，待 CI 与真机验证）**

- 直连 ICE consent 过期后恢复会话（对齐 `2f5cbeed`+`b23448d2`）：
  - [peer_event_handler.cpp](../desktop/apps/desktop/src/gui/runtime/peer_event_handler.cpp) 注册 `OnIceFailure`，把失败原因随状态分发；仅在曾经连接成功且原路径为 P2P 时发布 `DirectRetry`（`ConsentExpired`/`Manual`）；
  - [remote_session.h](../desktop/apps/desktop/src/gui/runtime/remote_session.h) 新增 `recovery_from_`（原始前台 Join）与 `DirectRetry direct_retry_`，`connection_established_` 改为原子；
  - [gui_application.cpp](../desktop/apps/desktop/src/gui/application/gui_application.cpp) 新增 `BindStreamSession`/`BeginStreamRecovery`/`SyncStreamRecovery`：清理旧 peer 后按同一 Join 重建会话并继承窗口、显示器、音频与输入模式，恢复期间不显示旧画面、不接收输入；`失败`/`建链超时 45 秒`/`等待画面 15 秒` 分别给出重连按钮；
  - 自动重连仅在保存了固定密码、非临时密码、窗口可见且有注册连接时进行，同设备 60 秒冷却（`ODESK_DISABLE_AUTO_RECONNECT=1` 可关闭）；局域网与 DeskHub 预览不参与；
  - [stream_window.slint](../desktop/apps/desktop/src/gui/ui/stream_window.slint) 新增恢复遮罩（提示 + 关闭/重连按钮）。
- 陈旧帧隐藏与无响应超时（对齐 `7ba10f63`）：新增 [stream_liveness.h](../desktop/apps/desktop/src/gui/runtime/stream_liveness.h)，仅入站字节或有效 RTT（≤2000ms，含 0）算作响应；静默 5 秒隐藏旧画面并重新请求关键帧、提示“正在等待远端设备响应…”，15 秒判定超时并进入恢复流程；等待期间键盘鼠标不再作用于旧画面。
- DXGI 恢复期关键帧去重（对齐 `0b0686fe`）与 GPU stall 后恢复采集/编码（对齐 `85160a4a`）：读回改为 16ms 总预算（`timed_mutex` + `D3D11_MAP_FLAG_DO_NOT_WAIT`），切屏不再持锁调用驱动，DXGI 后端退休移交给清理线程并由 `CheckCaptureStall` 判断 `RefreshDxgi`/`SwitchBackend`。
- `64afd5ea`、`a7f3546d` 的慢网/低带宽黑屏修复已包含在 MiniRTC `c211982`（`4402a4aa`），本次未再改子模块。

**后续验证**

- 真机 T33：直连中断 15～20 秒恢复后自动重连并回到原显示器；假死 5 秒提示、15 秒超时；Windows GPU 重置后画面自动恢复且关键帧请求不刷屏。

---

## 23. macOS 窗口输入丢物理键/死键、滚轮单次步进过大、麦克风共享不记忆（v1.7.13-4 桌面输入与共享记忆）

**现象**

- macOS 控制端在原生采集不可用时回落到窗口事件，Option 组合键、死键（`´`、`¨`、`^`）与外部输入工具产生的字符会丢失或发成错误的物理键位；
- 单次远程滚轮动作可携带任意步进，Linux/X11 被控端会按步进成对发出按键，极端值造成事件风暴与卡顿；
- 麦克风“共享中”状态不按设备记忆，每次重连都要手动打开；局域网被控端只记录证书指纹用于已认证会话，导致基于指纹的设备标识不稳定。

**修复（2026-12-21 本地批次 3，待 CI 与真机验证）**

- macOS 窗口输入（对齐 `e32da96c`）：
  - [keyboard_controller.*](../desktop/apps/desktop/src/gui/features/input/keyboard_controller.cpp) 把 `MacWindowOptionKey` 改为 `MacWindowTypingKey`，新增 `ForwardWindowKey` 供死键监听复用；
  - [mac_window_keyboard.mm](../desktop/apps/desktop/src/platform/macos/gui/runtime/mac_window_keyboard.mm) 新增 `MonitorMacDeadKeys`：Slint 丢弃空文本的死键事件时，按物理键转发给被控端，由被控端 IME 组合；同时排除自身注入事件与外部输入工具的伪按键；
  - [gui_application.cpp](../desktop/apps/desktop/src/gui/application/gui_application.cpp) 在 `InitializeUi` 注册该监听，仅在受控会话、可接收输入且布局模式需要翻译物理键时启用。
- 滚轮步进上限（对齐 `8dc4eb7d`）：[remote_action.h](../desktop/libs/wire/include/remote_action.h) 新增 `kMaxWheelSteps`（1200）与 `ValidWheelSteps`，在 JSON 序列化/反序列化、控制器 `Pointer`、Windows/Linux 输入分发入口统一校验，超限动作直接丢弃。
- 麦克风共享按设备记忆（对齐 `c01e4173` 桌面部分）：[remote_display_settings_store.*](../desktop/apps/desktop/src/gui/features/settings/remote_display_settings_store.h) 的 `ToolbarPreferences` 增加 `microphone` 并持久化；`ResetRemoteServiceStatus` 在交互式会话按设备恢复待恢复标记，[gui_application.cpp](../desktop/apps/desktop/src/gui/application/gui_application.cpp) 在窗口可见且麦克风可用时自动重开，`ToggleMicrophone`/`TickMicrophone` 在真正开始/停止发送时写回偏好，只读模式清除待恢复；
  - [lan_transport.cpp](../desktop/apps/desktop/src/network/lan/lan_transport.cpp) 在证书校验通过后即记录对端指纹，使局域网设备标识（麦克风偏好键）稳定。

**后续验证**

- 真机 T34：macOS 分别用 ABC 与中文输入法输入 `´`+`e`、Option 组合与外部输入工具文本；Windows 被控端单次滚轮快速滚动不卡顿；重新连接后麦克风自动恢复共享，只读/预览会话不自动开启。

---

## 24. 管理后台无法按控制端类型查看连接质量（server `e803f84`）

**现象**

- 后台“运行概览”里的直连率、中继转直连率只给出所有控制端混合的汇总，无法判断 PC、移动端、Web 各自的表现；
- 无法定位“是某一类客户端直连差，还是整体网络差”，也没有单独的分类采集起点与历史数据。

**修复（2026-12-21 本地批次 4，待 CI 与线上验证）**

- 统计存储按控制端分类（`server/src/device_db_manager/session_routes.*`）：每日计数由单一 `Counts` 改为 `map<kind, Counts>`，新增 `CountsByKind`、`Day::Increment`（同时累计 `all` 与 `pc`/`mobile`/`web`）；`History` 增加 `by_kind_started_at`。
- 采集与落盘（`daily_controller_activity.cpp`）：加入会话时通过 `RETURNING kind` 取回控制端分类（重复加入也能拿到），新增 `daily_connection_stats_by_kind` 表与同样的 90 天保留策略，写入/恢复/清理按分类处理；旧汇总表保留为 `all`。
- 分类口径：`web-*` 归 Web；原生客户端按设备 ID（去 `C-` 前缀）识别，iOS/Android 归移动端，其余归 PC；平台未上报时沿用日活记录中的最近分类，无记录归 PC；CLI 与升级前历史只计入“全部”，分类统计自升级后开始采集。
- 接口与页面：`GetConnectionStats()` 在 `stats.connection_stats` 中保留汇总并新增 `by_kind.pc/mobile/web`（各自带 `started_at`）；新增 `/admin/connection-quality` 页面（`index.html`/`admin.js`/`admin.css`/`admin-theme.css`），支持「全部 / PC / 移动端 / Web」切换与今日/昨日/近 7 天；`admin_controller.cpp` 注册该页面路径；`docs/ADMIN.md`、`docs/ADMIN_EN.md`、两份 README 的页面表同步更新。

**后续验证**

- 线上用 PC、移动端与 Web 各加入一次远控，确认 `/admin/connection-quality` 三类数据分别增长且 `all` 等于三者之和；重启服务后分类数据仍可恢复；API `stats.connection_stats.by_kind` 字段完整。

---

## 25. 上游 v1.7.13-4 其余桌面端修复（更新恢复、日志阻塞、隐私屏/UAC、Linux X11 登录界面）

**背景**：批次 1～4 之外的桌面端上游提交，按「合并全部桌面端剩余项」一次性对齐。

**移植内容（待 CI 三端构建验证）**

- `3b998a73`：[rd_log.cpp](../desktop/apps/desktop/src/log/rd_log.cpp) Windows 改用 `msvc_sink`，控制台暂停时不再持有 spdlog 全局锁阻塞 GUI 与连接回调。
- `a30566df`：并发接收文件传输上限（`file_transfer_core.h` 新增 `kIncomingLimitFailure` 与 `kFileIncomingLimitAck=0x03`，超限时以专用 ACK 拒绝而不是静默失败），`file_transfer_manager`/`file_browser_window`/通知 UI 与 `gui_application` 增加“接收端已达并发上限”提示；新增中英等 12 语言条目。
- `16ca077e`：更新下载中断后保留已下载进度并进入“等待自动重试”，新增“正在校验更新…/正在下载更新…”状态（`package_download.cpp`/`update_controller.*`/`update_core.h`/`main_window.slint`/`ui_localization.h`），`updater_core` 增加 `private_file` 依赖。
- Windows 隐私屏与输入（`a9f77a01`、`39a7e294`、`465fd68c`、`96c3a79d`）：UAC 切换后保持显示隔离并恢复采集映射；隐私模式保留原生触控右键；全屏退出后继续隔离虚拟屏；解锁后缩短隐私屏切换延迟（`privacy_display_off.*`、`privacy_backend_win.cpp`、`privacy_input_guard.cpp`、`touch_mouse_promotion.h`、`screen_capturer_win.*`）。
- 触控与鼠标（`d1e65949`、`a63a3b9d`）：单指拖动标题栏时把后续帧标记为 `interrupted_caption`，显式鼠标命令接管按键；显示名变化时刷新 Windows 鼠标映射。
- `a203893c`：Linux X11 登录界面远程控制。新增 `x11_greeter.{h,cpp}`、`gui/x11_login_application.cpp`，`autostart.cpp` 增加 `InstalledLoginAutostart`/`SupportsX11LoginAutostart`/`SetX11LoginAutostart`，新增 `--x11-login`、`--x11-login-eligible`、`--x11-login-profile` 入口与 systemd `odesk-x11-login@`/`odesk-x11-profile@`、`odesk-x11-autostart`/`odesk-x11-login` 脚本、`prerm` 清理；受控端在登录界面阶段改为 X11 采集与固定分辨率。
- `cfdacd9e`：Slint 1.19.1 新增 `1.19.1-x11-window-state.patch`（winit X11 `_NET_WM_STATE` 变化通知），XWayland 窗口恢复后恢复视频渲染；`xmake.lua` 增加 `x11_window_state` 配置。

**说明**：上游 `USER_GUIDE`/`USER_GUIDE_EN` 的 X11 登录界面章节因本地文档结构不同未整段合并，仅同步 `HEADLESS` 的指引；移动端提交（`cd51e2e9`、`e925c9c3`、`85e2dd38`）按约定未移植。

**后续验证**

- 真机 T36：Linux 受控端开启/关闭 X11 登录界面远控并验证登录后重连；Windows 受控端 UAC、隐私屏、全屏退出与解锁流程；更新下载中断后能续传并显示重试进度；多端并发发送文件时接收端给出上限提示。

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

## 28. Windows 自动升级卡满 45 秒后报 `(code 1)`（孤儿宿主进程，待修复）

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

**临时处理**

- 结束那个无窗口的残留 `Odesk.exe` 后再点“重试更新”；若它正在为远端会话做宿主，会中断该会话。
- 或直接运行完整安装包手动升级（本机已用 `odesk-win-x64-v0.4.1-20261221.exe` 手动完成，注册表 `DisplayVersion` 已为 `v0.4.1-20261221`）；建议随后重启一次，清掉仍在运行的旧映像进程。

**彻底修复方案（待实施）**

1. `WaitForApplicationExit` 超时时返回可区分的结果（不要走通用 catch），并把阻塞进程的 pid、路径写入 job 目录，由 Coordinator 透传到界面，替代笼统的 `code 1`；
2. 对父进程已消失且无窗口的 `Odesk.exe`（宿主残留），在服务已停止后按 pid 定向结束，再执行安装；服务会在安装结束后由 `RestoreServices()` 重新拉起并重建宿主；
3. `RunElevated` 目前丢弃提权进程的 stderr，改为捕获并写入 `result.json`，保证以后任何安装失败都能看到真实原因；
4. 安装阶段仍必须保证没有同路径 `Odesk.exe` 在跑（Windows 无法替换正在运行的 exe），所以修复方向是“诊断 + 定向清理”，不是放宽检查。

**附带发现：下载带宽**

- 从本机访问 `https://download.odesk.online` 实测约 95 KB/s，24 MB 安装包需要数分钟；`odesk.log` 中有多条 `update_controller.cpp:37 Update transfer failed … curl=28 (Timeout was reached)` 的 1 MB 分片超时重试。
- 服务器负载与 nginx 均无限速配置，瓶颈在阿里云 ECS 出网带宽（与此前记录的约 3.5 Mbps 出口上限一致），需要升级带宽或改用对象存储/CDN。

---

## 29. 清晰度稳不住：中继链路 + 静态保持抖动 + 采集退化（客户机日志分析，待修复）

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

## 30. 下载站迁 OSS + CDN：中继与下载彻底分离（2026-12-22 完成）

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
- **CDN 上的证书是手工上传的，2027-03-17 到期，需要在此之前更换**（建议改用阿里云免费证书，或把 certbot 续期结果自动同步到 CDN），否则下载域名会证书告警。

**回滚**：把 `download` 的 CNAME 改回 A `121.40.139.130` 即可，ECS 上 `/var/www/html/downloads` 的 1.1 GB 旧包暂时保留。

**遗留项**

- CDN 缓存规则目前用默认值；若要 `exe/deb/pkg/zip` 30 天缓存，需在 CDN 控制台「缓存配置」手动添加（批处理 API 不支持 `set_cache_expired`/`filetype_based_ttl_set`）。
- ECS 上 1.1 GB 旧安装包确认稳定后可删除，`download.odesk.online` 的 nginx server 块保留作回滚。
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

待修：cursor-free 失败时保留 DXGI（或延迟停滞看门狗）；MF 硬编失败打印 HRESULT 并退避；中继下按档降分辨率。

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

RustDesk 有一套显式方案可对照：v4 优先、v6 兜底（[rendezvous_mediator.rs:170-L171](../.work/oss/rustdesk/src/rendezvous_mediator.rs#L170-L171)）、NAT 类型检测（[:316](../.work/oss/rustdesk/src/rendezvous_mediator.rs#L316) `test_nat_type`）、UDP punch 与 TCP punch 双路并存（[:139](../.work/oss/rustdesk/src/rendezvous_mediator.rs#L139)、[:591](../.work/oss/rustdesk/src/rendezvous_mediator.rs#L591) `handle_punch_hole`）、`FetchLocalAddr` 取对端局域网地址做同网直连。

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

待做：BWE 分量（delay/loss/acked/队列/RTT）周期日志；低带宽主动降档（<800 kbps → 720p，<400 kbps → 540p）。

## 34. 文件传输只有几十 KB/s：BulkPacer 的“给视频让路”策略

- 机制（[bulk_data_channel.h](../desktop/deps/submodules/minirtc/src/transport/channel/bulk_data_channel.h)）：`rate = spare / (queue_ms>=20 ? 16 : 8)`，`floor = min(available, kMinRate*8 = 64 KB/s)`，`kMinRate = 8192`；`allow_probe` 需 `idle && queue_ms == 0`，视频活跃时永不成立 → 文件只拿到 8 KB/s 量级。
- 视频占用越高文件越慢：中继 1.5 Mbps 且视频吃满时，文件只能吃地板值，正好对上“只有几十 KB/s”。
- **与上游对齐**：本地 `bulk_data_channel.h` 与 `kunkundi/minirtc dev` 哈希一致（`ba30a6cfd274`），上游 12-09→12-20 的 6 个提交（含 12-14 `42714ba9` 慢链路保护视频、12-20 `fff60cbf` GCC headroom、`89f60f2b` idle 探测）均已包含；上游**没有**“文件优先”设计，所以对齐最新提交不会让文件变快。
- app 层落后：`file_transfer_core.h` 缺上游 `a30566df`（并发接收上限/拒绝提示）与 `d2a974ba`（文件请求引导），与吞吐无关。
- 建议：抬高地板到 512 KB/s–1 MB/s、文件计入 `priority_bps` 且视频同步降档、补每秒吞吐日志；可回馈上游。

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
| A | AMD R5 430 被控机 | 否 1080p 靠中继；硬件编码 MF/AMD MF 全失败退 OpenH264；360 曾拦截 `SendInput`；对端 srflx 呈同一公网 IP 四端口映射（对称 NAT 特征）+ host 候选只有虚拟网卡 | 11、15、26、27 |
| B | Intel Quick Sync 被控机 | 单位网络；中继可用带宽被估到 240 kbps（低于 min 300）；12-22 多份诊断包均走中继 | 28、33 |
| 对照 | 开发机（本地） | 直连正常 | — |

**结论**：需要改的是"被控端所在网络 + 候选质量"，不是 ICE 框架本身。所有验证都要在这两台机器上做，本地自连不能作为通过标准。

**观测口径（阶段 0 新增日志）**

| 日志 | 判定 |
|---|---|
| `gathering candidate ...` | 有无 srflx；多个 srflx 是否同一公网 IP 不同端口（对称 NAT）；host 是否只有虚拟网卡；是否有全局 IPv6 |
| `Selected local TURN transport: n/a (direct path)` | 直连成功 |
| `Selected local TURN transport: UDP/TCP/TLS` | 走中继，并给出中继传输类型 |
| `ICE READY: punch_advertise=… punch_remote_supported=… relay_ready_ms=…` | 打洞是否具备条件、是否为对端不支持 |

**验证方式（不动生产安装）**

1. 先用当前 `v0.4.1` 在 A、B 各导一份诊断包，作为**基线**；
2. 新构建走"影子包"：portable 包放 `download.odesk.online/labs/`，在 A、B 上另起一份运行，现有安装不动；
3. 同一对端、同一时段采集，按上表逐条比对；
4. A 机需注意 360 可能拦截影子包，必要时临时加白名单。

**验收**：A/B 至少一台能出现 `Selected local TURN transport: n/a (direct path)`，或能明确解释"为什么不可能直连"（对称 NAT / 无 UPnP / 无 IPv6）。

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

**根因**：单实例互斥只在同一安装上下文内生效；安装版宿主服务与便携版 exe 各自启动宿主、各自注册信令，于是产生两个设备号、两份被控记录。

**影响**：用户困惑；同一机器双份占用信令与中继；排障时容易看错对象。

**建议**：① 用全局命名互斥体（`Global\Odesk.Host`）禁止同机双宿主；② 便携版启动时检测已安装实例并提示；③ 信令侧按机器指纹（主机名 + 网卡 MAC 哈希）去重，保留最后在线者。

**本轮修复（2026-12-23，按建议 ② 落地）**

- 便携版启动时用 SCM 查询 `OdeskService` 是否已注册（`desktop/apps/desktop/src/app/main.cpp` 的
  `InstalledHostServicePresent()`）；检测到就弹一次说明框：点「确定」继续用便携版（会出现第二个
  设备号），点「取消」退出并改用安装版。`ODESK_ALLOW_MULTI_HOST=1` 可跳过提示，供同机双实例对比测试。
- 查询不到 SCM 时按「未安装」处理，不用权限问题挡住启动，保持原有可用性。
- **没有采用「两端共用同一个设备号」**：服务端 `devices.device_id` 唯一、`device_presence` 以
  `device_id` 为主键，同号双连接会互相挤掉登录态，比两个设备号更糟；要彻底合并得走建议 ③ 的服务端
  指纹去重（需要客户端上报机器指纹，涉及协议与隐私，本轮不做）。

**附带结论（12-23 13:10 诊断包）**

- 阶段 0 日志已生效：候选包含 `tcp-active` / `tcp-passive` / `prflx`，`Global IPv6: no`。
- **对称 NAT 铁证**：同一本地端口 `65152` 被分别映射为 `58.100.59.52:3996` 与 `100.82.102.129:65152`（`100.82.x` 属 CGNAT 段），且 `prflx` 出现 `3996/3998/3999` 三个不同端口。
- `ICE READY: punch_advertise=true punch_remote_supported=true` → 打洞已宣告、对端也支持，最终仍是 `relay↔relay`：失败点在网络映射，不在协议实现。
- **H.265 硬编生效**：`Media Foundation hardware H.265 encoder: Intel® Hardware H265 Encoder MFT`，参考帧 3，目标 1080p30 @4.33 Mbps；实测中继下 H.265 明显优于 H.264 → 中继会话应默认优先 H.265，H.264 仅兜底。
- 日志缺陷：`relay_ready_ms=194057340` 为系统绝对时间而非相对耗时，需修正。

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

## 38. 直连率为 0 的第二个原因：打洞从未武装（2026-12-23）

**证据（`Odesk-diagnostics-20261223-131000`）**：整场会话只有一条
`ICE STUN sample: sequence=1 samples=1 mapping=insufficient-samples`，
但日志同时宣告 `punch_advertise=true punch_remote_supported=true`，之后再无任何打洞事件。

**机制**：`MaybeStartPunch()` 的入门条件是 `punch_mapping_updated_`，而它只在
`OnStunMappingStatic()` 里 `analysis.samples >= 2` 时才置位；`AnalyzeNatMappings()`
按 STUN 服务器 `ip:port` 去重，所以**必须有两个不同出口的 STUN 服务器**才可能满足。
服务端默认只签发一个 `stun:<endpoint>`（`server/src/admin/runtime_settings.cpp`），
于是映射分析永远停在 `insufficient-samples`，打洞代码从未启动。

**结论**：`0 次直连` 是两个原因叠加——① 对称 NAT / CGNAT 让打洞不可行（第 32 节）；
② 单 STUN 出口让打洞根本不会尝试（本节）。只修 ② 不会让对称 NAT 变直连，但能恢复
对锥形 NAT 用户的打洞能力，并让日志不再"宣告支持却全程静默"。

**本轮改动**（`desktop/deps/submodules/minirtc/src/ice/ice_agent.cpp`，只加观测）：

- 新增 `LogNatVerdict()`：比较同一本地 socket 的 srflx 端口（对 STUN）与 prflx 端口
  （对端探包带来的映射），相同判 `endpoint-independent`，不同判 `destination-dependent`
  （对称 NAT 的直接证据），并打印 `stun_endpoints` / `samples`。结论变化时才打印。
- `MaybeStartPunch()` 在因映射样本不足而无法武装时补一条一次性
  `event=not-armed reason=mapping-samples`，不再静默。

**为什么不照搬 RustDesk 的「对称 NAT 1 秒回退」**：RustDesk 是先拨直连、超时再回退，
所以 `connect_timeout` 取 `MIN=1000 ms`（`src/client.rs:1434` 附近）能直接省时间。
我们走 libnice，relay 候选与直连候选是并行检查的，relay 会先 READY——13:10 实测
`gather 13:08:36.15 → ICE READY 13:08:36.537`，共约 380 ms，没有"先等直连"的路径可缩短。

**下一步（服务端，未做）**：在 ICE 配置里增加**第二个不同出口**的 STUN，映射分析与打洞
才有判定依据；对称 NAT 场景仍只能靠第二节点中继，这条按既定决定暂不做。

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

核心结论：中继出口峰值实测 **1.68 Mbps**（ECS 出口 3.5 Mbps、coturn 单会话 3 Mbps 均未触及，
只用 48%），**扩容无收益**；瓶颈是「低速随机丢包被 loss-based BWE 误判为拥塞」+
「关键帧恢复 837 ms」。待办三项（关键帧恢复 / 丢包归因 / 编码统一）的健壮设计、
验收标准与参考出处见该文档 §5、§6；临时 CI 改动的回滚清单见 §1.1。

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
| 问题 11：AMD 卡住 + 360 报木马 | 基本不能 | 上游最新未改 Windows 输入/会话助手/安全实现；SignPath 仍仅手动触发的 installer test-signing，NSIS 仍打包 helper/usbmmidd/VBCABLE，360 QVM 误报面和 `SendInput err=31` 拦截问题仍在。`395be82c` 仅避免更新时重创建桌面快捷方式。需本地做全量代码签名、360 申诉、白名单和驱动包拆分。 |
| 问题 13：本端消息中心空白 | 上游有相关重构，但本地可小修 | 根因已定位为 Windows 托管宿主前端漏调 `announcements_.SetConnected(online)`；上游最新通过 `d0915184` 的注册消息路由重构覆盖了这条路径，但整体重构很大，本次本地已做最小修复，无需整包引入。 |
| 问题 8：Web 2K/卡顿 | 已有本地修复，上游无替代 | 上游 Web 仍停在 `8774458`（已同步）；本地 `9de4e0d` 已修复 Web 默认画质、HEVC 标记、QoS 宽限。后续可选择性合并新版 MiniRTC 画质改进，但不能覆盖本地修复。 |
| 新发现（非已列问题） | 可选同步 | 上游 `395be82c`：Windows 更新时避免重复重建桌面快捷方式（refs #1150），可后续同步。 |

**结论**：上游最新代码真正有价值的是问题 14 的 **Balanced 自适应画质重构**（优先保分辨率、降帧率，而不是快速掉分辨率，且修掉 29fps 探针失败），值得优先移植 `793de2bf` 之后的 MiniRTC 改动；问题 11、13、15 仍需本地/现场解决，不能指望上游最新提交直接修好。

---

## 后续行动清单

| 优先级 | 事项 | 状态 |
|---|---|---|
| P0 | AMD 主机：360 隔离区恢复文件 + 添加信任白名单 + 临时关闭核晶/驱动防护做 A/B 测试 | 待现场执行 |
| P0 | AMD 主机自动更新失败：用 `v0.3.0-20261218` 完整安装包覆盖修复安装，下次发版验证安装器日志/重试增强 | 待现场执行 |
| P0 | Windows 发布包接入正式 Authenticode 签名（含所有内部 exe/dll/helper 与 installer） | 未开始 |
| P0 | 向 360 提交误报申诉并跟踪结果 | 未开始 |
| P1 | 用 `v0.2.0-20261218` 回归 Mac 退出异常、Windows 输入、Web 2K/卡顿 | 待验证 |
| P1 | 本端消息中心空白：托管宿主前端补 `announcements_.SetConnected` 同步 | 已修复，待 CI/真机验证 |
| P1 | 修复 1080p 掉档：对比直连/中继带宽，修复 DXGI→GDI 回退与 WGC ret=86，优化 OpenH264 软编与静态保持策略 | 根因已定位，待修复 |
| P1 | 排查 AMD 被控机跨网只能中继：检查 CGNAT/双层 NAT、360/防火墙入站、IPv6 与 STUN 样本 | 待现场排查 |
| P1 | 旧 AMD OpenH264 软件编码低配策略优化 | 待排期 |
| P1 | 鼠标滚动掉帧：MiniRTC `08d6339` + 桌面帧拷贝/采集降载等 v1.7.13-2 对齐 | 已本地修改，待 CI 与 T23 真机验证 |
| P1 | Mac 控制 Windows 半角输入：补上游 `4bce4044` 桌面端 4 处 + macOS 无输入法时改文本通道 | 已本地修改，待 CI 与 T31 真机验证 |
| P1 | 画面很糊：MiniRTC 同步 `c211982` + 恢复三档画面偏好 + 起始码率 2.5/1.5 Mbps | 已本地修改，待 CI 与 T32 真机验证 |
| P1 | 连接健壮性：直连 ICE consent 过期自动恢复 + 无响应 5/15 秒判定 + DXGI stall 恢复 | 已本地修改，待 CI 与 T33 真机验证 |
| P1 | 桌面输入与共享记忆：macOS 死键/物理键、滚轮步进上限、麦克风按设备记忆 | 已本地修改，待 CI 与 T34 真机验证 |
| P2 | 管理后台连接质量按控制端类型（PC/移动端/Web）分页统计 | 已本地修改，待 CI 与线上验证 |
| P2 | 上游其余桌面端修复：更新续传、日志不阻塞、Windows 隐私屏/UAC、Linux X11 登录界面、Slint X11 窗口状态补丁 | 已本地修改，待 CI 与 T36 验证 |
| P0 | Windows 自动升级 `code 1`：超时单独返回结果 + 阻塞进程 pid/路径透传 + 提权 stderr 落盘 + 定向清理孤儿宿主 | 已定位，待修复（问题 24/28） |
| P0 | 清晰度稳不住：cursor-free 切换暂停 DXGI 停滞看门狗 + GDI 后回归 DXGI + 静态保持退出迟滞加长（问题 25/29） | 待修复 |
| P0 | 中继链路自适应：按链路类型给起始码率/分辨率，relay 拒绝 60 fps 请求，目标码率/帧率加反向抑制 | 已本地修改（中继帧率上限默认 30 + 1.2 Mbps 下限真正生效，问题 37），待 CI 与真机验证 |
| P0 | BWE 低估排查：周期日志输出 delay/loss/acked/pacer 队列/RTT；核查 `drain_large_queues` 关闭的影响（问题 28/33） | 已本地修改（问题 37：BWE 分量日志 + `MINIRTC_PACER_DRAIN` A/B 开关），待真机验证 |
| P0 | 低带宽主动降档：<800 kbps 静态保持压 720p，<400 kbps 压 540p；动态同档降级（问题 28/33） | 待实现 |
| P1 | 中继与下载站共用 `121.40.139.130` 同一 3.5 Mbps 出口 | 已完成（2026-12-22）：下载迁 OSS + CDN，见第 30 节 |
| P1 | 中继扩容：当前仍是单节点（杭州，约 3.5 Mbps 共享），评估华东第二节点与 443/QUIC 兜底 | 待排期（12-22 已小调：`max-bps` 3000000 字节/秒 ≈ 24 Mbps/会话、relay 端口 50000–60000，见第 32 节；真正瓶颈是 ECS 出口带宽） |
| P1 | 文件传输提速：抬高 BulkPacer 地板、传输期计入 `priority_bps` 并降视频档位、补吞吐日志（问题 29/34） | 待实现 |
| P1 | 直连率：全局 IPv6 候选、虚拟网卡候选过滤、打洞 3–5 秒快速回退（问题 27/32）；单 STUN 出口导致打洞从未武装（问题 38） | 已加 NAT 判定与未武装原因日志（问题 38），恢复打洞需服务端补第二个 STUN 出口；回退不适用（relay-first 已 380 ms READY） |
| P1 | H.265 依赖 Windows「HEVC 视频扩展」：客户端检测缺失时提示，评估 AV1 软编适用性（第 34 节） | 待评估 |
| P1 | 硬编失败可观测：MF/AMD MF 初始化失败打印 HRESULT 并退避，避免每 10 秒重试打断编码（问题 26/31） | 待实现 |
| P2 | 评估拆分 VB-CABLE / usbmmidd 可选驱动包，降低误报面 | 待评估 |
| P2 | 如产品需要，设计单控制端独占模式 | 待评估 |

## 参考与排查材料

- 项目计划：[ODESK-PLAN.md](./ODESK-PLAN.md)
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

## 41. 画面每 2.5–3 分钟周期性变糊：双实例抢占 transmission（2026-12-24）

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

同时存在两个 host：`C-913893987` 与 `C-472102709`，都在反复 `disconnected, releasing transmission`；`preopen_failures_total=99`。

**根因**

- 同一台被控机上同时跑着**安装版宿主服务**（SCM 托管）与**便携版宿主**，两者各注册一个 device_id，都绑定到同一台被控机的 transmission。
- 服务端按 device_id 唯一，新连接会把旧连接顶掉；被顶掉的一方收到的是无 close 帧的 TCP 截断，即 `code=1006 stream truncated`。
- 信令断开后对端重新 join，触发**整场 ICE/DTLS 重建**，BWE 从起始 1–1.5 Mbps 重爬，于是出现周期性掉帧。
- 任务管理器杀掉进程无效：安装版服务由 SCM 的失败恢复策略自动拉起；便携版启动时 [main.cpp:139-156](../desktop/apps/desktop/src/app/main.cpp#L139-L156) 的 `TryStartManagedWindowsService()` 也会主动拉起同目录服务。

**当前处理**

便携版启动时查询 `OdeskService` 的**运行状态**（`SERVICE_QUERY_STATUS`，见 [main.cpp:251-305](../desktop/apps/desktop/src/app/main.cpp#L251-L305) 的 `InstalledHostServiceRunning()` / `ResolveInstalledHostConflict()`），命中即三选：

- 「是」：先 `StopOdeskService()` 停掉安装版宿主，再用便携版运行；停止失败提示需要管理员权限并退出；
- 「否」：两个版本同时运行（仅对比测试），等同 `ODESK_ALLOW_MULTI_HOST=1`；
- 「取消」：退出并改用已安装版本。

带 `ODESK_ALLOW_MULTI_HOST=1` 时跳过本次处置；服务仅注册未运行时不再弹窗（不会注册第二个设备号）。待 CI 出包与真机验证。

**剩余风险**

停止后安装版服务的启动类型仍是自动，安装版下次开机/GUI 启动时会再次拉起（[main.cpp:139-156](../desktop/apps/desktop/src/app/main.cpp#L139-L156)），双实例仍可能重新出现，需要在真机确认处置流程是否够用。

**为什么之前没暴露**

12-23 的诊断包里已有两次 `ICE READY`（`ready_elapsed_ms=431 / 1179`），说明周期性重建是既有行为；此前画质本来就差，这个掉帧被掩盖，画质修好后才显现。

---

## 42. 远程剪贴板复制不成功（2026-12-24，待复现）

**现象**

远程会话中复制内容到对端不成功（用户新增反馈）。

**已知相关信息**

- 问题 16（第 695 行附近）记录过同类表象：被控机文件传输提示「无法读取远端目录」、剪贴板转发失败，当时定位为**服务模式 GUI 前端镜像链路异常**——GUI `Odesk.exe` 是受管前端，文件浏览/剪贴板/隐私覆盖由宿主 `ForwardUserSessionData` 转发，GUI 完全退出重开重新 attach 到 SYSTEM 宿主后恢复。
- 新增环境中被控机同时存在安装版服务与便携版宿主（问题 30/31），**剪贴板转发链路可能被双实例打断**——这与第 41 节的抢占问题高度相关，应优先在单实例环境下复现，再判断是否为独立缺陷。

**下一步**

1. 在只保留单实例的被控机上复现；
2. 若仍失败，抓宿主 `ForwardUserSessionData` 的日志与本地命名管道状态；
3. 区分「复制不到对端」与「能复制但粘贴为空」两种路径。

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
