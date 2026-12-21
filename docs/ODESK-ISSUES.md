# Odesk 问题记录与处理跟踪

> 最后更新：2026-12-19  
> 基准：`main` 分支，最新发布 `v0.3.0-20261218`  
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
