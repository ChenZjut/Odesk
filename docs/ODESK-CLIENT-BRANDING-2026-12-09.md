# 客户端品牌链接清理变更记录（2026-12-09）

> 目的：记录本次「客户端 UI 差异化 / 死链清理」的全部改动，便于逐文件回滚。
> 范围：桌面端（Windows/Linux/macOS）+ iOS + 鸿蒙（Android 仅同步许可声明文本）。
> 基线：本次改动开始前的工作区状态。**注意**：工作区中还包含此前会话的改动（`minirtc`、`web/`、`controller_session.cpp` 等），回滚本文档列出的文件时不要误伤它们。

---

## 1. 本次改动的核心目标

1. 域名未就绪期间，客户端不再出现打不开的官网 / 下载 / 源码 / 反馈链接。
2. 新装客户端默认能连上当前可用服务器（`121.40.139.130:9099`）。
3. 移除指向第三方（CrossDesk）App Store 应用的更新入口。
4. 许可声明保留上游版权，但产品名改为 Odesk。

---

## 2. 变更清单

### 2.1 桌面端（desktop/apps/desktop）

| # | 文件 | 变更内容 | 回滚 |
|---|---|---|---|
| 1 | `src/config_center/config_center.h` | `signal_server_host_default_`：`127.0.0.1` → `121.40.139.130`；`server_port_default_`：`9090` → `9099`；`enable_self_hosted_`：`true` → `false` | `git checkout -- <file>` |
| 2 | `src/gui/runtime/runtime_state.h` | `signal_server_ip_` 默认值 `signal.odesk.online` → `121.40.139.130` | 同上 |
| 3 | `src/version_checker/version_checker.h` | 新增 `bool UpdateServiceAvailable();` 声明 | 同上 |
| 4 | `src/version_checker/version_checker.cpp` | 新增 `kVersionServiceUrl = ""`；服务为空时 `CheckUpdate()` 直接返回；Harmony 分支 `download_url` 改为空；`update_envelope` 判空条件改为 `!DownloadUrl(...).empty()` | 同上 |
| 5 | `src/version_checker/linux_update_download.cpp` | 兜底下载地址 `github.com/ZUFE-EMC/Odesk/releases` → 空字符串 | 同上 |
| 6 | `src/updater/update_core.cpp` | `kDownloadOrigin` 改为空；`DownloadUrl()` 兜底返回值由 `https://odesk.online` 改为空 | 同上 |
| 7 | `src/gui/ui/main_window.slint` | 新增属性 `update-service-available`；「检查更新」按钮与更新弹窗「访问官网」行按条件隐藏/删除；删除 `open-website`、`open-feedback-github` 回调声明及绑定 | 同上 |
| 8 | `src/gui/ui/feedback_panel.slint` | 删除「前往 GitHub 反馈」行、`open-github` 回调及对应字符串；附件提示改为「发送给 Odesk 支持渠道」 | 同上 |
| 9 | `src/gui/ui/about_panel.slint` | 「查看源码 / 构建说明」在 URL 为空时隐藏；删除「访问官网」行 | 同上 |
| 10 | `src/gui/ui/ui_localization.h` | 删除 `set_github` / `set_github_hint` 调用；附件提示文案调整 | 同上 |
| 11 | `src/gui/application/gui_application.cpp` | 增加 `version_checker.h` include；手动下载仅在 `download_url` 非空时打开；删除 `on_open_website`、`on_open_feedback_github`；同步 `set_update_service_available()`，服务不可用时状态置 Idle | 同上 |
| 12 | `xmake/rules/about_resources.lua` | `repository` 置空；`source` / `buildURL` 在仓库为空时输出空字符串 | 同上 |

### 2.2 iOS（desktop/apps/ios）

| # | 文件 | 变更内容 | 回滚 |
|---|---|---|---|
| 13 | `OdeskMobile/Info.plist` | `OdeskAppStoreID` 由 `6828859211`（CrossDesk 的应用）改为空 | `git checkout -- <file>` |
| 14 | `OdeskMobile/AppUpdateChecker.swift` | 新增 `isAvailable`（App Store ID 为空即不可用）；`checkNow` / `checkIfNeeded` 增加可用性判断 | 同上 |
| 15 | `OdeskMobile/ThirdPartyLicensesView.swift` | 更新状态与「检查更新」按钮受 `isAvailable` 控制；删除「源码与构建说明」导航及 `SourceCodeView`；Odesk 自身组件不显示源码/构建链接（第三方组件保留） | 同上 |
| 16 | `OdeskMobile/RemoteSessionModel.swift` | 默认服务器 `signal.odesk.online` → `121.40.139.130`；新增 `remoteVersionServiceUrl = ""`，远端版本比对默认关闭 | 同上 |

### 2.3 鸿蒙（desktop/apps/harmony）

| # | 文件 | 变更内容 | 回滚 |
|---|---|---|---|
| 17 | `entry/src/main/ets/mobile/MobileController.ets` | 新增 `DEFAULT_SERVER_HOST/PORT` 常量并用于默认值；`checkLocal()` 在版本服务不可用时直接返回 | `git checkout -- <file>` |
| 18 | `entry/src/main/ets/mobile/MobilePlatform.ets` | 新增 `VERSION_SERVICE_AVAILABLE = false`；`version()` 在不可用时返回 `undefined` | 同上 |
| 19 | `entry/src/main/ets/pages/Mobile.ets` | 默认服务器比较/回退改用常量；「检查更新」「新版本可用」受版本服务开关控制；源码入口按 URL 是否为空隐藏，Odesk 自身组件不显示 | 同上 |
| 20 | `scripts/build_desktop.py` | `repository` 置空，`source` / `buildURL` 随之置空 | 同上 |
| 21 | `scripts/generate_mobile_resources.py` | `repository` / `source` 置空 | 同上 |

### 2.4 许可声明文本

| # | 文件 | 变更内容 | 回滚 |
|---|---|---|---|
| 22 | `desktop/apps/ios/licenses/OPEN_SOURCE_NOTICE.txt` | 标题与正文由「CrossDesk」改为「Odesk（基于 CrossDesk）」，保留上游 GPL 声明；「本版本源码与构建说明」改为「随发行版本提供的源码包」 | `git checkout -- <file>` |
| 23 | `desktop/apps/android/licenses/OPEN_SOURCE_NOTICE.txt` | 同 22（Android UI 本次未改，仅同步声明文本） | 同上 |

---

## 3. 域名就绪后的恢复清单

按发布时实际域名填写，改完重新编译即可恢复全部入口。

| 位置 | 常量 / 字段 | 恢复值（示例） |
|---|---|---|
| `desktop/.../config_center/config_center.h` | `signal_server_host_default_` / `server_port_default_` | `signal.odesk.online` / `443` 或 `9099` |
| `desktop/.../gui/runtime/runtime_state.h` | `signal_server_ip_` | 同上 |
| `desktop/.../version_checker/version_checker.cpp` | `kVersionServiceUrl` | `https://version.odesk.online` |
| `desktop/.../updater/update_core.cpp` | `kDownloadOrigin` | `https://download.odesk.online` |
| `desktop/.../xmake/rules/about_resources.lua` | `repository` | 源码仓库地址 |
| `desktop/apps/ios/OdeskMobile/Info.plist` | `OdeskAppStoreID` | 上架后的 App Store ID |
| `desktop/apps/ios/OdeskMobile/RemoteSessionModel.swift` | `official` / `remoteVersionServiceUrl` | 域名 / `https://version.odesk.online` |
| `desktop/apps/harmony/.../MobileController.ets` | `DEFAULT_SERVER_HOST` / `DEFAULT_SERVER_PORT` | 域名 / 端口 |
| `desktop/apps/harmony/.../MobilePlatform.ets` | `VERSION_SERVICE_AVAILABLE` | `true` |
| `desktop/apps/harmony/scripts/*.py` | `repository` | 源码仓库地址 |

---

## 4. 回滚方式

### 4.1 整批回滚（只回滚本文档涉及的文件）

```powershell
cd d:\code\Odesk
git checkout -- `
  desktop/apps/desktop/src/config_center/config_center.h `
  desktop/apps/desktop/src/gui/runtime/runtime_state.h `
  desktop/apps/desktop/src/version_checker/version_checker.h `
  desktop/apps/desktop/src/version_checker/version_checker.cpp `
  desktop/apps/desktop/src/version_checker/linux_update_download.cpp `
  desktop/apps/desktop/src/updater/update_core.cpp `
  desktop/apps/desktop/src/gui/ui/main_window.slint `
  desktop/apps/desktop/src/gui/ui/feedback_panel.slint `
  desktop/apps/desktop/src/gui/ui/about_panel.slint `
  desktop/apps/desktop/src/gui/ui/ui_localization.h `
  desktop/apps/desktop/src/gui/application/gui_application.cpp `
  desktop/apps/desktop/xmake/rules/about_resources.lua `
  desktop/apps/ios/OdeskMobile/Info.plist `
  desktop/apps/ios/OdeskMobile/AppUpdateChecker.swift `
  desktop/apps/ios/OdeskMobile/ThirdPartyLicensesView.swift `
  desktop/apps/ios/OdeskMobile/RemoteSessionModel.swift `
  desktop/apps/ios/licenses/OPEN_SOURCE_NOTICE.txt `
  desktop/apps/android/licenses/OPEN_SOURCE_NOTICE.txt `
  desktop/apps/harmony/entry/src/main/ets/mobile/MobileController.ets `
  desktop/apps/harmony/entry/src/main/ets/mobile/MobilePlatform.ets `
  desktop/apps/harmony/entry/src/main/ets/pages/Mobile.ets `
  desktop/apps/harmony/scripts/build_desktop.py `
  desktop/apps/harmony/scripts/generate_mobile_resources.py
```

回滚后重编译桌面端，让 `about_resources.h` 重新生成：

```powershell
cd d:\code\Odesk\desktop
xmake b odesk
```

### 4.2 单文件回滚

`git checkout -- <上表路径>` 即可；Slint/C++ 改动回滚后需要重新 `xmake b odesk`。

### 4.3 不要一起回滚的文件（属于此前会话的改动）

- `desktop/deps/submodules/minirtc/**`
- `desktop/libs/controller/src/controller_session.cpp`
- `desktop/apps/desktop/src/platform/windows/screen_capturer/screen_capturer_dxgi.cpp`
- `desktop/apps/desktop/src/config_center/config_center.cpp`
- `desktop/apps/desktop/src/gui/runtime/gui_runtime.cpp`
- `desktop/apps/desktop/src/gui/features/devices/session_device_manager.cpp`
- `web/**`

> 说明：`config_center.cpp`、`gui_runtime.cpp`、`session_device_manager.cpp` 在本次任务开始前就已有未提交改动，本次未修改它们。

---

## 5. 验证记录

| 项目 | 结果 |
|---|---|
| 桌面端 `xmake b odesk`（Windows x64 release） | 通过（约 277s，增量构建） |
| iOS 编译 | 未执行（需要 macOS + Xcode） |
| 鸿蒙编译 | 未执行（需要 DevEco Studio） |
| 服务端口连通性 | `121.40.139.130:9099` 可达；`:8443` 可达；`:443` 未开放 |

---

## 6. 已知遗留问题（未包含在本次改动）

1. 公网仅暴露 443 的规则与当前 `9099` 直连方式冲突，域名/证书就绪后需改为 nginx `443 + /ws`。
2. ~~版本号仍沿用上游 `1.7.8`~~ —— 已解决，见第 7 节。
3. ~~Android 与 Web 端仍存在 `signal.odesk.online` 默认值和 `odesk.online` 链接~~ —— 已处理，见第 8 节。
4. `desktop/README*.md`、`docs/USER_GUIDE*.md`、`docs/UPDATER.md` 仍有 `console.odesk.online`、App Store 链接与 GitHub 仓库链接。
5. `desktop/docs/BUILD.md` 引用的 `.github/workflows/build.yml` 实际文件名为 `desktop-build.yml`。
6. macOS Bundle ID 仍为 `com.kunkundi.odesk`。
7. `desktop/deps/submodules/minirtc/config/config.ini` 残留上游服务器 `150.158.81.30`（运行时代码未启用该文件）。
8. Windows 安装包未签名，发布时会触发 SmartScreen。
9. GPL 合规：客户端已隐藏源码入口，但对外分发时仍需通过公开仓库或源码包提供对应源码。

---

## 7. 第二批改动：版本号改为 Odesk 自有（2026-12-09）

### 7.1 变更内容

客户端版本由上游继承的 `1.7.8` 改为 Odesk 自有版本 `0.1.0`，四端同步，移动端构建号递增。
依赖脚本：`python scripts/version.py set client 0.1.0`（在 `desktop/` 目录执行）。

| # | 文件 | 变更 |
|---|---|---|
| 24 | `desktop/apps/desktop/xmake/options.lua` | `ODESK_VERSION` 默认值 `1.7.8` → `0.1.0` |
| 25 | `desktop/apps/android/gradle.properties` | `odeskVersionName` → `0.1.0`；`odeskVersionCode` 6 → 7 |
| 26 | `desktop/apps/ios/OdeskMobile.xcodeproj/project.pbxproj` | `MARKETING_VERSION` → `0.1.0`；`CURRENT_PROJECT_VERSION` 8 → 9 |
| 27 | `desktop/apps/harmony/AppScope/app.json5` | `versionName` → `0.1.0`；`versionCode` → 10004 |
| 28 | `desktop/apps/desktop/resources/release-notes.json` | 删除上游 1.7.x 更新日志，替换为 Odesk 0.1.0 首发说明（保留 zh-CN / zh-Hant / en-US，其余语言回退英文） |

当前版本状态（`python scripts/version.py show`）：

```
desktop   0.1.0
android   0.1.0  build=7
ios       0.1.0  build=9
harmony   0.1.0  build=10004
cli       0.2.0
mcp       0.2.0
pi        0.1.0
```

### 7.2 注意：本地构建缓存

`.xmake/windows/x64/xmake.conf` 属于本机缓存、不入库，已同步为 `ODESK_VERSION=0.1.0`。
其他机器/CI 首次构建请确认版本参数，或执行：

```powershell
cd d:\code\Odesk\desktop
xmake f --ODESK_VERSION=0.1.0
```

### 7.3 回滚方式

```powershell
cd d:\code\Odesk
git checkout -- `
  desktop/apps/desktop/xmake/options.lua `
  desktop/apps/android/gradle.properties `
  desktop/apps/ios/OdeskMobile.xcodeproj/project.pbxproj `
  desktop/apps/harmony/AppScope/app.json5 `
  desktop/apps/desktop/resources/release-notes.json
```

回滚后同步构建缓存并重新编译：

```powershell
cd d:\code\Odesk\desktop
xmake f --ODESK_VERSION=1.7.8
xmake b odesk
```

### 7.4 验证记录

| 项目 | 结果 |
|---|---|
| `version.py check` | 通过（desktop / android / ios / harmony / cli / mcp / pi） |
| 桌面端 `xmake b odesk` | 通过（约 196s） |
| 产物版本号 | `odesk.exe` FileVersion / ProductVersion 均为 `0.1.0` |
| iOS / 鸿蒙编译 | 未执行（需要 macOS / DevEco） |

---

## 8. 第三批改动：Android 与 Web 残留链接（2026-12-09）

### 8.1 Android

| # | 文件 | 变更 |
|---|---|---|
| 29 | `desktop/apps/android/app/src/main/java/online/odesk/mobile/MainActivity.java` | 新增 `DEFAULT_SERVER_HOST=121.40.139.130`、`DEFAULT_SERVER_PORT=9099`；默认 host、自定义服务器判断、「恢复默认」三处统一改用常量 |
| 30 | `.../RemoteVersionCheck.java` | `RELEASE_URL` 置空（关闭远端版本检查）；`check()` 增加空值短路 |
| 31 | `.../AppUpdateChecker.java` | `checkNow()` 在版本服务地址为空时直接返回，避免显示「检查失败」 |
| 32 | `.../AboutPages.java` | 版本服务不可用时不创建更新行/状态/「检查更新」按钮；`renderUpdates()` 全量判空；组件页与源码页的源码/构建/项目主页链接按 URL 是否为空隐藏（删除写死的 GitHub 地址） |
| 33 | `desktop/apps/android/scripts/generate_notices.py` | `SOURCE_REPOSITORY` 置空；`sourceURL`、`buildInstructionsURL` 随之置空；通知文本中的源码地址改为条件输出 |
| 34 | `desktop/apps/android/README.md` | 删除死链的官网/GitHub Releases 下载指引；默认服务器说明改为 `121.40.139.130:9099` |

Android 资源目录中的 `ThirdPartyLicenses.json` / `SourceMetadata.json` 是构建期由 `generate_notices.py` 生成，未入库；已执行一次脚本确认生成结果为 `sourceURL=""`、`buildInstructionsURL=""`。

### 8.2 Web

检查结果：**无需修改**。

- `web/src` 中无 `odesk.online` / GitHub / App Store 链接，也没有暴露服务器地址的输入框。
- 信令默认走同源：https 下为 `wss://<host>/ws`，调试环境回退 `ws://<hostname>:9099`（`ConnectView.tsx`）。
- 仅剩 `crossdesk-*-v1` 这类**协议/通道名**和注释中的 CrossDesk，属于兼容协议标识，不能改名。
- 已确认构建产物 `web/dist` 中也不存在死链。

### 8.3 iOS 文档（顺手修正）

| # | 文件 | 变更 |
|---|---|---|
| 35 | `desktop/apps/ios/README.md` | 移除指向他人 App 的 App Store 链接；克隆地址改为 `<your-repository-url>`；App Store ID 说明改为「未上架时为空、关闭更新区块」 |

### 8.4 回滚方式

```powershell
cd d:\code\Odesk
git checkout -- `
  desktop/apps/android/app/src/main/java/online/odesk/mobile/MainActivity.java `
  desktop/apps/android/app/src/main/java/online/odesk/mobile/RemoteVersionCheck.java `
  desktop/apps/android/app/src/main/java/online/odesk/mobile/AppUpdateChecker.java `
  desktop/apps/android/app/src/main/java/online/odesk/mobile/AboutPages.java `
  desktop/apps/android/scripts/generate_notices.py `
  desktop/apps/android/README.md `
  desktop/apps/ios/README.md
```

回滚后重新执行 `python apps/android/scripts/generate_notices.py`（在 `desktop/` 下）以恢复旧的通知资源。

### 8.5 验证记录

| 项目 | 结果 |
|---|---|
| `generate_notices.py` | 执行成功，元数据中源码/构建地址为空 |
| Android Gradle 构建 | 未执行（需要 Android SDK/NDK 与签名配置） |
| Web 死链扫描（源码 + dist） | 未发现 `odesk.online` / GitHub / App Store 链接 |
| Android 代码 URL 扫描 | 仅剩注释与协议前缀判断，无实际外部链接 |

---

## 9. IP 直连初始化失败修复（2026-12-09）

### 9.1 现象与根因

客户端日志每次启动都出现：

```
[error] [lan_runtime.cpp:137] LAN initialization failed: Cannot read saved LAN password
```

`lan::Identity::ReadPassword()` 在解密本地保存的直连密码时抛出异常，`SessionManager` 构造失败，导致 LAN 监听完全不启动，IP 直连入口不可用。属于此前就存在的问题（日志最早可追溯到 15:01），与本次品牌/版本改动无关。

本地状态文件均存在（`%APPDATA%\Odesk\lan\` 下 `identity.json`、`password-key`、证书与私钥），说明是密码记录与当前密钥/verifier 不匹配，无法解密。

### 9.2 代码修复

| 文件 | 变更 |
|---|---|
| `desktop/apps/desktop/src/network/lan/lan_session_manager.cpp` | 构造函数中捕获 `ReadPassword()` 异常：清空不可恢复的密码并记录诊断日志；若 verifier 仍为当前版本但密码为空，则调用 `ResetPassword()` 重新生成密码并持久化。这样密钥丢失/轮换或记录损坏不再导致 IP 直连整体不可用 |

### 9.3 用户现有数据的恢复

下次启动新版本会自动重新生成直连密码，无需手工删文件。若仍使用旧版本、需要立刻恢复，可退出应用后删除整个 `%APPDATA%\Odesk\lan` 目录再启动（会同时重置 LAN 设备 ID 与证书，之前的直连信任记录需要重新建立）。

### 9.4 回滚方式

```powershell
cd d:\code\Odesk
git checkout -- desktop/apps/desktop/src/network/lan/lan_session_manager.cpp
```

### 9.5 验证记录

| 项目 | 结果 |
|---|---|
| 桌面端重新编译 | 通过（退出托盘后 `xmake b odesk` 成功） |
| 启动日志 | 出现 `LAN dial LAN password recovery failed: Cannot read saved LAN password`，但不再有 `LAN initialization failed`，IP 直连未被中断 |
| 自动恢复 | `identity.json` 于启动时被重写，verifier 与 password 记录均为新生成；用本地密钥解密验证得到新的 6 位密码，确认下次启动不会再触发恢复 |
| LAN 监听 | 首次验证时 `52888` 被残留的 CrossDesk 便携版（PID 15220，`.work\crossdesk-win-x64-portable-v1.7.7`）占用，Odesk 提示端口被占用；手动改为 `52880` 后监听正常（IPv4/IPv6） |
| 结论 | 密码解密根因已消除；`52888` 被占用属于 CrossDesk 与 Odesk 同时运行、默认 LAN 端口相同的环境冲突，与本次修复无关 |

注意：本次修复会轮换直连密码。首次启动后需要在设置页确认新的 6 位密码，之前保存过旧密码的直连客户端需要重新输入。

补充：CrossDesk 与 Odesk 同时运行时不能共用同一个 LAN 端口（默认均为 `52888`），需要退出其中一个，或在设置里给其中一个改端口。

---

## 10. 桌面端字体/主题优化与自签名证书说明（2026-12-09）

### 10.1 字体与主按钮配色

根因：

- 对话框正文使用的是 `Odesk Message Spacing`，这是一个**只提供行高、没有可见字形**的 metrics 字体，中文实际由系统回退字体渲染。Windows 上回退结果偏旧字形，观感发灰、发粗。
- `SettingsButton` 的 `primary` 仍然是 CrossDesk 遗留的蓝色（`#3275dc` 系），与翡翠绿品牌色冲突；`CompactButton`、输入框 tint、选区、徽标也残留蓝色。

变更：

| 文件 | 变更 |
|---|---|
| `brand_style.slint` | 新增 `ui-font: "Microsoft YaHei UI"` |
| `main_window.slint` | Window 设置 `default-font-family`；服务安装弹窗、更新说明等改用 `BrandStyle.ui-font`；弹窗标题 20px→18px；输入框选区改翡翠绿 |
| `settings_controls.slint` | 主按钮改用 `BrandStyle.accent/hover/pressed`；标题 20px→18px；徽标底色改 `accent-soft` |
| `common.slint` | `CompactButton` primary 改绿色并配白字；输入框 tint 改绿色 |
| `about_panel.slint` `/ message_panel.slint` | 正文改用统一字体 |
| `server_window.slint` / `stream_window.slint` | Window 统一字体；选中圆点与进度条改绿色 |
| `file_browser.slint` / `clipboard_file_notification.slint` / `file_transfer_notification.slint` | Window 统一字体 |

回滚：

```powershell
cd d:\code\Odesk
git checkout -- `
  desktop/apps/desktop/src/gui/ui/brand_style.slint `
  desktop/apps/desktop/src/gui/ui/common.slint `
  desktop/apps/desktop/src/gui/ui/settings_controls.slint `
  desktop/apps/desktop/src/gui/ui/main_window.slint `
  desktop/apps/desktop/src/gui/ui/about_panel.slint `
  desktop/apps/desktop/src/gui/ui/message_panel.slint `
  desktop/apps/desktop/src/gui/ui/server_window.slint `
  desktop/apps/desktop/src/gui/ui/stream_window.slint `
  desktop/apps/desktop/src/gui/ui/file_browser.slint `
  desktop/apps/desktop/src/gui/ui/clipboard_file_notification.slint `
  desktop/apps/desktop/src/gui/ui/file_transfer_notification.slint
```

### 10.2 对方电脑没有 ID、无法连接服务器

确认不是端口问题，而是**证书信任问题**：

- 信令服务器 `121.40.139.130:9099` 当前使用自签名证书（`CN=121.40.139.130`，根证书指纹 `1C:6B:7C:25...`）。
- 客户端 `WsClient` 使用 `verify_peer` 校验，证书只从 Windows 根证书库加载。
- 对方电脑没有导入该根证书，TLS 握手失败，表现为一直连不上信令、没有 9 位 ID。

处理方式：

1. 免安装包已附带 `signal.odesk.online_root.crt`、`install-cert.bat` 和 `使用说明.txt`；对方运行一次 `install-cert.bat`（当前用户根证书库），重启 Odesk 即可上线。
2. 同一局域网测试可直接用 IP 直连，绕过信令和证书。
3. 长期方案仍是域名 + Let's Encrypt；另外当前证书没有 SAN 字段，Android 端做 IP 主机名校验时仍会拒绝，域名就绪后需一并解决。

本次未修改 TLS 校验代码，也没有绕过证书验证。

### 10.3 验证记录

| 项目 | 结果 |
|---|---|
| portable 重新编译 | 通过（约 224s），`Odesk.exe` 版本 `0.1.0` |
| 免安装包 | `dist/odesk-win-x64-portable-0.1.0.zip` 已更新，含证书与安装脚本 |
| 证书比对 | 本地根证书与服务端链中 depth=1 证书 SHA-256 指纹一致 |
| 本地安装版（非 portable） | 未重编：运行时实例占用输出文件，需退出托盘后重新编译才能看到新 UI |






