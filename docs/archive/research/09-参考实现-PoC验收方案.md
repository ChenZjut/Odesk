# 09 PoC：以 参考实现 为跨平台底座的验收方案

> 状态：PoC 方案（2026-11-25），待执行
> 目标：验证「参考实现 跨平台底座 + 自建配对/业务层 + 闭源硬件与后端」是否成立
> 边界：参考实现 衍生部分开源；硬件固件、后端、管理台闭源；不进入正式产品开发
> 关联：01（总览）、02（便携 U 盘）、06（配对）、07（硬件形态）、08（S2 按键 U 盘）

---

## 1. 先定义"什么算通过"

PoC 只回答 5 个问题，每个问题是一道 Gate。任一 Gate 失败，先记录失败项和替代路径，不进入规格与开发。

| Gate | 要回答的问题 | 覆盖阶段 | 失败后的默认动作 |
|---|---|---|---|
| Gate 1 技术通 | 自建 server 能否在局域网稳定跑通跨平台远控？ | P0 / P1 | 放弃底座切换，回到现有 WHIP 链路 |
| Gate 2 形态通 | U 盘免安装、免管理员、无残留、证书可信任是否成立？ | P2 / P3 | 改为安装式，或证书走公网 CA |
| Gate 3 链路通 | 硬件码 → 网页/移动端输入 → 自动连接，且严格 1V1？ | P4 / P5 | 补 server 占用校验，或只保留后台发起模式 |
| Gate 4 跨平台通 | macOS / Linux 的一次性安装与授权成本是否可接受？ | P6 | macOS 走安装式/盒子路线，Windows 保持 U 盘 |
| Gate 5 可交付 | 性能、体积、杀软、许可证打包是否满足交付？ | P7 | 缩小范围或回到路线 A |

**PoC 结论只有三种**：整体切换底座 / 仅 Windows 切换 / 不切换。

---

## 2. PoC 范围

做：

- 自建 参考实现 Server（Linux Docker）+ 官方 Windows/macOS/Linux 客户端 + 官方 Web 客户端。
- Windows 便携版从 U 盘运行，沿用现有 S2 硬件触发链（MSC + HID）。
- agent 最小补丁：登录后把 `{硬件码, 设备 ID, 连接密码}` 写到 `data\pair.json`。
- 一个闭源小助手（PowerShell 脚本即可）读取 `pair.json` 并上报后端。
- 一个「码登录」薄页面 + 后端桩，调用官方 Web 客户端自动填入并连接。
- 1V1、断线回收、跨平台安装/授权验证。

不做：

- 正式账号、教室、角色、终端管理台。
- 移动端原生 App 改包（先用响应式 Web）。
- 硬件改板、量产结构、固件签名体系。
- 画质预设、2K/60fps 调优、正式证书采购。

---

## 3. 环境与版本锁定

PoC 期间**不升级版本**，避免变量。

| 项 | 固定值 |
|---|---|
| 参考实现 | `v1.7.7-20261124`（桌面端、server、web 必须同一 Release 代） |
| Server | Ubuntu 22.04 / 24.04，Docker Engine + Compose，Linux amd64 |
| 被控端 A | Windows 10 22H2，**标准用户**（非管理员） |
| 被控端 B | Windows 11 23H2，标准用户 |
| 被控端 C | macOS 14.x（Apple Silicon 或 Intel 各 1 台） |
| 被控端 D | Ubuntu 22.04，X11 会话 |
| 控制端 | Chrome/Edge（Windows）、Safari（macOS/iOS）、Android Chrome |
| 网络 | 同一千兆局域网；另测一次强制 TURN（模拟跨网） |
| 硬件 | 现有 RV1106 S2 gadget（MSC + HID 键盘） |
| 便携介质 | FAT32/exFAT U 盘或 agent.img，容量 ≥ 128MB |

记录：所有设备型号、系统版本、显卡、分辨率、缩放比例。

---

## 4. P0 环境搭建（Gate 1）

### P0-1 部署自建 server

在 Linux 机器上：

```bash
sudo mkdir -p /opt/reference-poc && cd /opt/reference-poc
# 从 reference-server 对应 Release 下载 compose.yaml、env.example
cp env.example .env
```

编辑 `.env`（PoC 用局域网 IP，不用公网 IP）：

```ini
EXTERNAL_IP=192.168.1.10
INTERNAL_IP=192.168.1.10
REFERENCE_SERVER_PORT=9099
COTURN_AUTH_SECRET=<openssl rand -hex 32>
COTURN_STATELESS_NONCE_SECRET=<另一次 openssl rand -hex 32>
ADMIN_USERNAME=poc
ADMIN_PASSWORD=<强密码>
```

```bash
sudo docker compose config -q
sudo docker compose pull
sudo docker compose up -d --no-build
sudo docker compose ps
```

验收：

| 编号 | 检查 | 通过标准 |
|---|---|---|
| P0-1a | 容器状态 | server 与 coturn 均 healthy/running |
| P0-1b | 状态接口 | `curl --cacert /var/lib/odesk/certs/odesk_root.crt https://192.168.1.10:9099/stats` 返回 200 |
| P0-1c | 管理后台 | `https://192.168.1.10:9099/admin` 可登录，能看到设备/会话页 |
| P0-1d | 端口 | 9099/TCP、3478/TCP+UDP、50000–60000/UDP 未被防火墙拦截 |

> 不要在 Windows 上用 Docker Desktop 跑 server 作为正式 PoC 环境：compose 使用 host 网络，WSL2 下 TURN 的 UDP 端口段和局域网访问都需要额外 portproxy，容易误判。允许用 WSL2 只做 P0 冒烟。

### P0-2 证书信任

自动生成的根证书只覆盖 `EXTERNAL_IP`：

```powershell
# Windows：标准用户只写 CurrentUser，不需要管理员，但会弹一次安全确认
certutil -user -addstore Root .\odesk_root.crt
```

```bash
# Linux
sudo cp odesk_root.crt /usr/local/share/ca-certificates/
sudo update-ca-certificates
```

```bash
# macOS（需要管理员）
sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain odesk_root.crt
```

验收：

| 编号 | 检查 | 通过标准 |
|---|---|---|
| P0-2a | 标准用户信任 | 非管理员账户能完成信任，且 agent 不再报 TLS 证书错误 |
| P0-2b | 浏览器信任 | Chrome/Edge 打开 `https://192.168.1.10:9099/admin` 无证书警告 |
| P0-2c | 失败提示 | 不信任证书时，agent 能明确报 `TlsCertError`，不是无提示超时 |

### P0-3 配置 Windows 被控端（自建服务）

便携版目录结构：`<exe>\data\config.ini`、`<exe>\data\cache\`、`<exe>\logs\`。

```ini
[Settings]
enable_self_hosted=true
signal_server_host=192.168.1.10
signal_server_port=9099
```

验收：

| 编号 | 检查 | 通过标准 |
|---|---|---|
| P0-3a | 免配置启动 | 首次启动即连自建 server，不需要在 GUI 里手填地址 |
| P0-3b | 身份分配 | server 后台出现该设备，ID 为 9 位，在线状态正常 |
| P0-3c | 连接密码 | 客户端显示 6 位连接密码；Web 端输入后能建连 |

> 自建模式下设备身份是 ID（新客户端走设备密钥），但**控制端仍需要 6 位连接密码**。PoC 的 `pair.json` 必须同时上报 ID 和密码。

### P0-4 配置 Web 客户端

官方 Web 客户端支持在脚本加载前覆盖配置，不需要 fork：

```html
<script>
window.REFERENCE_CONFIG = {
  signalingUrl: "wss://192.168.1.10:9099",
  iceServers: [{ urls: ["stun:192.168.1.10:3478"] }]
};
</script>
<script src="web_client.js"></script>
```

验收：

| 编号 | 检查 | 通过标准 |
|---|---|---|
| P0-4a | WSS 连接 | 页面显示信令已连接 |
| P0-4b | 手动建连 | 输入 ID + 密码后 10s 内出画面 |
| P0-4c | 移动端 | 手机浏览器同局域网可打开并建连（HTTPS 或已信任证书） |

### P0-5 三端基线

| 编号 | 场景 | 通过标准 |
|---|---|---|
| P0-5a | Windows 官方客户端控制 Windows 被控 | 画面 + 键鼠 + 剪贴板可用 |
| P0-5b | Web 控制 Windows 被控 | 画面 + 键鼠可用，工具栏不遮挡桌面可交互区 |
| P0-5c | 官方移动端控制 Windows 被控 | 画面 + 触摸/虚拟鼠标可用 |

---

## 5. P1 网络与媒体稳定性（Gate 1）

### P1-1 局域网 P2P

关闭 TURN 强制，确认走直连：

- 在 Web 端用 `chrome://webrtc-internals` 记录 candidate pair，确认 selected pair 是局域网地址。
- 在 agent 日志中确认未走 relay。

### P1-2 强制 TURN 中继

把 agent 的 `turn` 设为 `udp`（或 `tcp`），重复 P0-5b；确认服务端下发的临时凭据生效，画面可用。

### P1-3 断线恢复

| 编号 | 操作 | 通过标准 |
|---|---|---|
| P1-3a | 拔网线 10s 后恢复 | 30s 内自动重连，恢复控制 |
| P1-3b | 服务端重启 | 客户端自动重连，不需要重启 agent |
| P1-3c | 控制端刷新页面 | 10s 内可重新建连，不残留旧会话 |

### P1-4 10 分钟稳定性

| 指标 | 门槛 |
|---|---|
| 分辨率/帧率 | 1080p30，10 分钟不掉帧到 0 |
| 首帧 | agent 启动到出画面 ≤ 8s |
| 断流次数 | 0 次非人为断流 |
| 内存增长 | agent 10 分钟增长 ≤ 50MB |

---

## 6. P2 U 盘便携形态（Gate 2）

### P2-1 免安装运行

在**标准用户**桌面：

1. 插入 U 盘（或 S2 设备），出现盘符，例如 `E:`。
2. 通过 HID 触发或手动执行 `E:\参考实现\参考实现.exe`。
3. 不出现 UAC 提权。

通过标准：

- 采集、键鼠注入均可用。
- 不要求安装服务；锁屏/登录前场景明确记为"不支持"（与现有方案一致）。

### P2-2 无残留

退出并拔盘后检查：

| 检查项 | 通过标准 |
|---|---|
| `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` | 无新增 |
| 服务列表 | 无新增 参考实现 服务 |
| `%APPDATA%` / `%LOCALAPPDATA%` | 无 参考实现 目录或仅空壳 |
| `%TEMP%` | 无残留大文件 |
| 进程 | 无 参考实现 残留进程 |

### P2-3 拔盘退出

| 编号 | 操作 | 通过标准 |
|---|---|---|
| P2-3a | 运行中直接拔盘 | 5s 内进程退出，无崩溃弹窗 |
| P2-3b | 拔盘再插回 | 可重新启动，不出现文件占用 |
| P2-3c | 连续插拔 10 次 | 10/10 可启动 |

> 若 参考实现 自身不满足 P2-3，增加一个闭源看门狗（检测 exe 所在盘符消失后结束进程），不改 GPL 代码。

### P2-4 体积与镜像

| 项 | 门槛 |
|---|---|
| 便携包 zip | ≤ 30MB（官方约 26.6MB） |
| 解压后 | ≤ 120MB |
| agent.img | 建议 128MB；实测 64MB 是否够用 |

### P2-5 安全软件

| 场景 | 通过标准 |
|---|---|
| Defender 实时保护 | 不拦截启动 |
| SmartScreen | 记录是否拦截；未签名 exe 的首次提示是否可接受 |
| 学校/企业杀软（如有） | 记录拦截项与策略名 |

### P2-6 证书路径（关键）

分别验证：

| 方案 | 操作 | 判定 |
|---|---|---|
| A 公网 CA | 用真实域名 + 受信任证书 | 标准用户零信任配置即可连接 |
| B 自签 + CurrentUser 信任 | `certutil -user -addstore Root` | 允许弹一次确认；记为"非零打扰" |
| C 自签 + agent 证书固定 | 给 agent 打补丁，固定自建 server 证书指纹 | 标准用户完全零配置；需评估补丁维护成本 |
| D 局域网直连 | IP + 6 位密码，接受自签 | 仅原生客户端可用；**Web 不支持**，不作为主路径 |

结论必须明确：**U 盘形态到底依赖 A、B 还是 C**。

---

## 7. P3 硬件码与上报（Gate 2）

### P3-1 硬件码预置

每个设备镜像烧录时写入：

```
E:\参考实现\data\hardware_code.txt   →   HW-0001
```

要求：一机一码、不可通过界面修改、与设备序列号有映射表。

### P3-2 agent 最小补丁

只做一件事：登录成功后写出配对信息。

- 位置：`apps/desktop/src/gui/runtime/peer_event_handler.cpp` 的 `OnSignalStatus` 自身连接成功分支（`SendClientInfo` 之后）。
- 输出：`<exe>\data\pair.json`

```json
{
  "hardware_code": "HW-0001",
  "device_id": "123456789",
  "password": "Ab12Cd",
  "ts": 1795565383
}
```

- 字段来源：`self_hosted_id_`（自建）或 `client_id_`，密码取 `password_saved_`，硬件码读 `data\hardware_code.txt`。
- 密码变更回调（同一文件约 L568/L586）后重写一次。
- 补丁保持 ≤100 行，不引入网络请求；网络上报交给闭源助手。

### P3-3 上报助手（闭源，PoC 用脚本）

HID 触发两条命令：

```
start "" "E:\参考实现\参考实现.exe"
powershell -ExecutionPolicy Bypass -WindowStyle Hidden -File "E:\pair_report.ps1"
```

`pair_report.ps1` 轮询 `pair.json`，出现后 `POST http://192.168.1.10:8080/api/pair/report`，成功后退出。

> 生产形态二选一：agent 内直接 HTTPS 上报（补丁变大、开源）；或编译签名的闭源助手（不链接 GPL）。PoC 先验证机制。

### P3-4 验收

| 编号 | 检查 | 通过标准 |
|---|---|---|
| P3-4a | 按键→在线 | 按键到 server 后台出现设备 ≤ 15s |
| P3-4b | 上报完整 | 后端收到硬件码、ID、6 位密码，三者可建连 |
| P3-4c | 重复插入 | 同一设备码稳定映射同一终端；ID/密码变化能刷新 |
| P3-4d | 连续 10 次 | 10/10 上报成功 |
| P3-4e | 断网 | 上报失败有重试/明确失败状态，不阻塞画面 |

---

## 8. P4 硬件码登录（Gate 3）

### P4-1 薄页面

同源提供 `pair.html`，与官方 Web 客户端放在同一目录：

```
https://poc.local/pair.html?code=HW-0001
```

流程：

1. 页面调用 `GET /api/pair/resolve?code=HW-0001`。
2. 后端校验登录态/权限/1V1，返回 `{device_id, password}`。
3. 页面用 iframe 加载官方 Web 客户端（同源），写入 `#transmission-id`、`#transmission-pwd`，触发 `#connect`。
4. 连接成功隐藏 iframe 外的壳，直接显示画面。

### P4-2 验收

| 编号 | 检查 | 通过标准 |
|---|---|---|
| P4-2a | 码登录 | 只输入硬件码，≤ 2 次点击内出画面 |
| P4-2b | 错误码 | 不存在/离线/无权限分别返回明确错误码 |
| P4-2c | 过期/轮换 | 密码轮换后旧码仍能解析到新密码 |
| P4-2d | 移动端 | 手机浏览器可用，横屏铺满不裁切 |
| P4-2e | 安全 | 未登录用户不能直接拿到 ID/密码 |

> 生产不建议长期用 iframe 操作官方页面；PoC 通过后，再薄 fork Web 客户端，把码登录做成正式入口。

---

## 9. P5 1V1 与回收（Gate 3）

### P5-1 第二控制端

两个浏览器（或 Web + 移动端）同时连接同一设备：

| 结果 | 处理 |
|---|---|
| 第二端被拒绝，返回明确 busy | 通过，记录错误文案与重试间隔 |
| 第二端也能连上 | 不通过；需要在 server 或 agent 增加占用校验 |

若需要补：优先在 server（LGPL，改动需开源）或 agent（GPL 已开源）做"每设备仅 1 个活动会话"；后端在 `resolve` 时先做租约拦截只是第一层，不能防止已知密码绕过。

### P5-2 断线回收

| 编号 | 操作 | 通过标准 |
|---|---|---|
| P5-2a | 关闭浏览器标签 | 5s 内 server 活动会话减少，设备恢复可连接 |
| P5-2b | 控制端断网 | 超过心跳超时后会话释放 |
| P5-2c | 被控端拔盘 | 会话结束，终端回到离线 |
| P5-2d | 连续 5 次连接/断开 | 无 busy 卡死 |

> 这一项直接对应现有方案踩过的"关标签页后 busy 卡死"，必须实测。

---

## 10. P6 跨平台（Gate 4）

### P6-1 Windows

- Win10 22H2 / Win11 23H2 各 1 台，标准用户。
- 采集（DXGI/WGC/GDI 回退）、键鼠、剪贴板、多屏切换。
- Win7 明确不支持，记录即可。

### P6-2 macOS

| 编号 | 检查 | 通过标准 |
|---|---|---|
| P6-2a | 安装 pkg | 记录是否必须管理员 |
| P6-2b | 授权 | 屏幕录制 + 辅助功能授权步骤，记录提示次数 |
| P6-2c | 远控 | 画面 + 键鼠可用 |
| P6-2d | 签名/公证 | 未签名包是否被 Gatekeeper 拦截；签名成本记录 |
| P6-2e | 退出/卸载 | 无残留 LaunchAgent |

结论要写成一句话：**macOS 是否接受"一次安装 + 两次授权"**。如果不接受，macOS 只能走盒子或不做。

### P6-3 Linux

| 编号 | 检查 | 通过标准 |
|---|---|---|
| P6-3a | deb 安装 | 记录是否必须 root |
| P6-3b | X11 桌面 | 画面 + 键鼠可用 |
| P6-3c | 无头模式 | `reference --headless` 后 `status` 能显示 ID + 密码 |
| P6-3d | Wayland | 记录不支持/受限，不纳入通过项 |
| P6-3e | 分辨率 | 会话内改分辨率可用（X11） |

### P6-4 移动端

- 官方 iOS/Android App 用"ID + 密码"可用。
- 码登录先用响应式 Web 验证；原生改包不在 PoC 范围。

---

## 11. P7 性能与合规（Gate 5）

### P7-1 性能

| 指标 | 门槛 |
|---|---|
| 1080p30 首帧 | ≤ 8s |
| 按键→设备在线 | ≤ 15s |
| 局域网输入延迟 | ≤ 150ms（webrtc-internals RTT + 人工体感） |
| 被控端 CPU | ≤ 35%（i5-8250U 级，静态办公画面） |
| 带宽 | 3–8 Mbps（1080p30 办公） |
| 便携包解压体积 | ≤ 120MB |
| 拔盘退出 | ≤ 5s |

### P7-2 许可证打包

| 项 | 要求 |
|---|---|
| agent fork | 发布源码、LICENSE、构建说明、修改清单 |
| Web fork | 保留原文件、发布修改；或使用未修改官方文件 + 独立薄页面 |
| server | 不修改则提供官方源码链接；交付二进制时附 LGPL 源码/声明 |
| 闭源部分 | 后端、管理台、硬件固件、配对助手，独立进程/独立设备，不链接 GPL |
| Slint | 跟随 GPL 使用；若未来闭源 UI，需单独评估商业授权 |
| 密钥 | GPL 二进制内不得出现全局密钥；每设备 provisioning |

### P7-3 反 Tivoization

- U 盘 agent 分区保持可写、文件可替换。
- 不做只读签名锁死的 agent 分区；如需完整性校验，只校验、不阻止替换。

---

## 12. 证据与记录

目录建议：

```
poc/
  20261125-reference/
    P0-server/
    P1-network/
    P2-usb/
    P3-pair/
    P4-web-code/
    P5-1v1/
    P6-cross-platform/
    P7-perf-license/
    REPORT.md
```

每个用例记录：

| 字段 | 内容 |
|---|---|
| 编号 | P2-1 等 |
| 环境 | 机器型号 / 系统版本 / 账号类型 |
| 结果 | PASS / FAIL / BLOCKED |
| 实测值 | 时间、FPS、CPU、体积 |
| 证据 | 截图/录屏/日志片段路径 |
| 备注 | 失败原因、替代方案 |

关键日志：`<exe>\logs\reference-*.log`、`minirtc-*.log`、server 容器日志、`/stats` 返回。

---

## 13. 失败时的替代路径

| 失败项 | 替代 |
|---|---|
| 标准用户无法信任证书 | 公网域名 + 受信任 CA；或 agent 固定证书指纹；或改安装式 |
| 便携版被杀软/SmartScreen 拦截 | 代码签名；或改安装式 |
| 1V1 需要改 server | 在 LGPL 边界内改并开源；或 agent 侧限制 |
| macOS 授权不可接受 | macOS 只做安装式，或走 03 HDMI 盒子 |
| Linux Wayland 不支持 | 限定 X11，产品文档写明 |
| 性能不达标 | Windows 保留 WHIP 链路，参考实现 只承接 macOS/Linux（双栈过渡） |
| 维护成本过高 | 退回路线 A：只借鉴采集/编码/注入实现，不换底座 |

---

## 14. PoC 产出物

1. 可复现的 server 部署脚本与 `.env` 模板（脱敏）。
2. agent 最小补丁（`.patch`）和构建说明。
3. `pair_report.ps1` + 后端桩（report/resolve 两个接口）。
4. `pair.html` 码登录薄页面。
5. `REPORT.md`：5 个 Gate 的 PASS/FAIL、实测数据、证据索引。
6. 一页决策备忘：整体切换 / 仅 Windows 切换 / 不切换。

---

## 15. 执行顺序

```
P0 环境 → P1 网络 → Gate 1
   ↓
P2 U 盘 → P3 码上报 → Gate 2
   ↓
P4 码登录 → P5 1V1 → Gate 3
   ↓
P6 跨平台 → Gate 4
   ↓
P7 性能/合规 → Gate 5 → 决策备忘
```

Gate 1 不过，不进入 P2；Gate 2 不过，先解决证书/杀软/残留，不进入 P4。
