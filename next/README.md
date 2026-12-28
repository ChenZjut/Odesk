# Odesk 1.0 · 工程验证

本目录只放 1.0 研发目标。0.4.x 保留在 `ci/real-device-043` 的 `ca62eed`，R0 设计快照为 `d4d36cf`。0.4.x 真机对照包仍以[原归档指纹](../docs/testing/fixtures-1.0.md#old)为准。默认构建与测试不会读取真实旧设置、打开端口、请求系统权限或触发安装更新。

## 本地运行

命令在 `next/` 执行。需要 Python 3.8+、xmake 3.1.3、C++20 工具链和 Node.js 22.13+（互测和 06A–08C 调试需要）。Linux 还需 OpenSSL 开发包（Ubuntu 上为 `libssl-dev`），Windows 使用系统 CNG，macOS 使用 Security.framework。无 SDK 的默认构建不下载媒体依赖。下面以 Linux x64 为例。

```sh
python tools/check.py
xmake f -p linux -a x86_64 -m release -y
xmake -y
python tools/verify.py --run build/linux-x86_64/release --target linux-x64
```

| 目标 | xmake 平台和架构 | 验证目录 |
| --- | --- | --- |
| windows-x64 | `-p windows -a x64`，使用 MSVC 工具链 | `build/windows-x64/release` |
| macos-arm64 | `-p macosx -a arm64 --target_minver=13.0`，需 Xcode | `build/macosx-arm64/release` |
| linux-x64 | `-p linux -a x86_64` | `build/linux-x86_64/release` |
| linux-arm64 | `-p linux -a arm64` | `build/linux-arm64/release` |

Windows 没有 MSVC 时，基础目标可用 Zig 0.13.0。把 xmake 和 zig 目录加入当前终端的 PATH 后执行以下命令。

```powershell
xmake f -p mingw -a x86_64 --toolchain=zigcc -m release -y
xmake -y
python tools/verify.py --run build/mingw-x86_64/release --target windows-x64
```

- `empty` 为体积对照。桌面目标 `desktop` 输出初始视图。服务端 `server` 仅自检后退出。单独执行 `xmake web` 生成 `web/index.html`、`wire.mjs`、`schema.mjs`、`recent.mjs` 和 `login.mjs`，不依赖 npm 和外部服务。尚无 Slint 窗口、视频或实际连接。
- `replay` 输出匿名事件。验证器重启两次，逐字节比对轨迹并核对 03A 的固定摘要，再加 `--inject-stale-write`。反例必须以 1 退出并命中写历史次数断言，普通崩溃不能算通过。证据在同目录的 `summary.json` 和 `*.log`。
- `python tools/cross.py` 用 Zig 补四个架构的编译和链接，结果在 `build/cross/`。单个平台可加 `--target aarch64-macos.13.0`。交叉验证只读文件头，不能证明可在该系统启动。目标机器可用 `--run` 验证原生 xmake 输出。

## 03B 消息契约

[兼容矩阵、回执与去重边界](../docs/engineering/protocol-1.0.md) · [唯一消息表](wire/schema.json) · [原生用例](tests/contract.cpp) · [跨端用例](tests/contract.mjs)

`verify.py --run` 自动执行以下检查。只排查契约时，在完成构建后可单独运行。

```sh
python tools/wire.py
out=build/linux-x86_64/release
"$out/desktop" --hello 1 2
"$out/tool" --hello 1 2
"$out/contract"
node tests/contract.mjs "$out"
```

两个 `--hello` 参数是来源和目标的十进制实例号。输出为十六进制，便于本地对照。Node 直接导入构建目录的浏览器模块，和原生进程通过管道交换二进制帧的十六进制文本。本节离线验证协议。浏览器联调见 [06A](#web06a)。检查 `contract.log`、`contract-js.log`、`replay.log` 和 `summary.json`。全程无需 npm 包或在线服务。

修改契约先评估主次版本、权限与旧端行为，补固定字节用例，再运行 `python tools/wire.py --write`。生成器只更新绑定。契约变更会触发摘要检查失败，复核差异后单独更新 [冻结摘要](tests/contract.sha256)，重跑 `tools/check.py`、构建和互测。不要为消除失败自动改摘要。

<a id="trace03c"></a>

## 03C 匿名回放与诊断

`tools/verify.py --run` 同时检查旧版 B01 输出、03B 互测和 03C 导出。在 `next/` 下也能只运行观测测试。其他平台替换成上表对应的可执行文件。

```sh
python tools/test_measurements.py build/linux-x86_64/release/replay
```

```powershell
python tools/test_measurements.py build/mingw-x86_64/release/replay.exe
```

查看可执行文件旁的 `observations/`。[记录口径](../docs/testing/acceptance-1.0.md#trace03c)和[示例结果](../docs/engineering/plan-1.0.md#03c-status)均使用虚拟时间。查一次连接时，先看 `runs.csv` 的 run、reason 和 verdict，再按 run 查 `events.csv` 的 Q、input_id 与 source_frame。阶段耗时在 `batch.json` 的 stages，队列和预算在 `seconds.csv`。原生 `replay --events` 只供测试脚本读取。

[会话观察端口](ports/observation.hpp)不依赖协议、UI 或文件系统。[组装适配器](apps/observed_operation.hpp)只传递操作关联和裁决结果。[采集器](trace/recorder.hpp)在内存中保存有界匿名样本，[离线汇总](tools/measurements.py)生成报表。四份输出逐字节核对[冻结摘要](tests/observations.sha256)，修改样本前先审查口径和隐私边界。CI 只归档通过校验的回放报表，勿接入真实用户日志。

<a id="directory04"></a>

## 04A 设备与授权

按页首命令构建，`tools/verify.py --run` 自动运行 [C++ 目录与模拟连接](tests/directory.cpp)、[旧版合成备份迁移](tools/test_directory.py)和 [Web 记录隔离](tests/recent.mjs)。成功后检查同目录的 `directory.log` 和 `summary.json`。验证不接入真实服务、用户配置或凭据库。

仅在需要复核旧数据时，在私有目录里准备副本和新的输出路径，再从 `next/` 执行以下命令。`--config` 可省略。清单含设备信息，切勿上传或提交。详细筛选条件见[迁移规则](../docs/engineering/device-1.0.md#migration)。

```sh
python tools/migrate04.py --cache /private/backup/cache --config /private/backup/config --output /private/review.tsv
```

<a id="signal04"></a>

## 04B 信令与审批

页首的 `tools/verify.py --run` 包含 [04B 联测](tests/signaling.cpp)。单独复测时在 `next/` 执行以下命令，最后一个参数换成当前平台的原生输出目录。

```sh
node tests/signaling.mjs build/mingw-x86_64/release
```

[签名器](tests/signaling.mjs)只用临时密钥，通过标准输入输出与 `signal_test` 交换合成身份的挑战和签名。成功后完整验证脚本在构建目录写 `signaling.log`、`summary.json`。单独运行时只输出结果。桌面和服务端默认仍是离线自检，双端交互由 `signal_test` 调用同一份 [信令库](signaling/broker.hpp)。本轮未打开网络、采集或输入设备。

Mac 和 Linux 的 Zig 交叉检查没有目标系统验签库，`ODESK_CROSS_INSPECT` 构建拒绝签发挑战和接受登录，只供检查目标架构。原生构建必须链接系统验签实现并完整执行上面的测试。详见[登录与断线处理](../docs/engineering/signaling-1.0.md)。

<a id="path04"></a>

## 04C 原生双端联测

先完成页首无 SDK 构建，保留同一输出目录的 `web/login.mjs`。在 `next/` 用 Bash 执行以下命令。Windows 默认使用 Git Bash 和 MSVC，macOS 和 Linux 按注释改平台。安装 Node 22+、OpenSSL 命令行，非 Windows 还需 CMake、C++ 编译器。Linux 需 OpenSSL 开发文件。macOS 需 Python 3.12、Perl 和 Make，构建脚本单独准备 13.0 目标的静态 OpenSSL。

```bash
plat=windows arch=x64
# plat=linux arch=x86_64  或  plat=linux arch=arm64
# plat=macosx arch=arm64
sdk=$(python tools/channel.py) && sdk=${sdk%$'\r'}
flags=()
if [ "$plat" = macosx ]; then flags+=(--target_minver=13.0); fi
xmake f -p "$plat" -a "$arch" -m release "${flags[@]}" --channel_sdk="$sdk" -y
xmake -j 3 -y endpoint
out="build/$plat-$arch/release"
node tests/path.mjs "$out"
ODESK_OFFLINE_ONLY=1 node tests/path.mjs "$out"
```

首次准备依赖需要网络，也可传 `python tools/channel.py --archive 本地归档路径`。macOS 离线准备另加 `--openssl-archive openssl-3.5.10.tar.gz`。联测只打开本地临时端口。冷启动只创建 IP 身份，手动复测 N0 时先断公网，设置本机可用的 `ODESK_TEST_ADDRESS` 和 `ODESK_TEST_CLIENT`。Linux 的[隔离网络命令](../.github/workflows/next-check.yml)在单独的网络命名空间运行。详见[04C 证据边界](../docs/engineering/path-1.0.md)。

<a id="screen05"></a>

## 05A Windows 主屏共享

独立研发样例，默认只读，Mac 键鼠操作单独申请并由机主现场批准。需要 Windows 10/11 交互式控制台、Node 22+、Python、OpenSSL 命令行、xmake 与 MSVC。以下命令在 `next/` 用 PowerShell 执行。OpenH264 与通道 SDK 可用 `--archive` 指定本地归档。Opus 的离线准备见 [12A](#audio12a)。

```powershell
python tools/openh264.py
python tools/opus.py
$sdk = (python tools/channel.py).Trim()
xmake f -p windows -a x64 -m release --h264_probe=y --screen_probe=y --channel_sdk="$sdk" -y
xmake -y web
xmake -j 3 -y screen
xmake -j 3 -y screen_test
$out = "build/windows-x64/release"
node tests/screen.mjs $out
```

本地 Zig 验证用 `-p mingw -a x86_64 --toolchain=zigcc`，输出目录换成 `build/mingw-x86_64/release`。测试只启动 `screen_test`，使用临时身份和合成画面。两台 Windows 的入口只允许观看，不提供脚本批准。手动运行 `node tools/screen.mjs $out --local` 可在同一台 Windows 上用两个进程预览。需机主用本机鼠标同意。初次测试请先关闭敏感内容。

### 两台 Windows 断公网复测

两台机器各自完成构建并设好 `$out`，准备独立的一次性身份目录。使用当前用户私有目录，避免同步或把密钥写入仓库。示例地址替换为被控端实际局域网 IPv4。

```powershell
$identity = Join-Path $env:LOCALAPPDATA "Odesk-05A-test"
node tools/screen.mjs $out --prepare $identity
```

双方通过可信方式交换各自的 **public.crt**，把收到的对方证书命名为 `peer.crt`，放在各自的 `$identity` 目录。只交换公钥证书，禁止发送 `private.pem`。证书有效期 1 天，重新准备时选新目录，程序不会覆盖原目录。试验结束后清理两端测试身份。局域网需允许指定地址的临时 TCP 监听和两端直接 UDP 通信，不需公网映射。

1. 被控端运行 `node tools/screen.mjs $out --host $identity 192.168.1.20`。记下显示的临时端口，90 秒内发起连接。
2. 观看端运行 `node tools/screen.mjs $out --view $identity 192.168.1.20 52888`，把示例端口换成被控端这次输出的端口。
3. 机主核对观看端准备时显示的公钥指纹前 12 个十六进制字符。点「拒绝」或超时应结束且没有画面。重新启动双方命令后再试「仅允许本次观看」，确认有持续提示和停止按钮。按[真机表](../docs/engineering/sender-1.0.md)测试切换和断开。一次启动只接受一场，最长约 3 分钟。

结束时 `opens` 表示发端尝试打开采集的次数，`frames` 分别为发端确认数和收端呈现数，`packets` 为视频分片数，`keys` 和 `changes` 分别为关键帧数和视频代次数。真实内容不会写入日志。被拒绝的会话不能以「程序正常退出」代替出画验收。

<a id="screen05b"></a>
## 05B Mac 控制 Windows

Windows 沿用上方构建和创建身份步骤。Mac 使用 Apple Silicon、macOS 13 起、Xcode 命令行工具、Node 22+、Python、OpenSSL 和 xmake，在 `next/` 运行以下命令。仅使用 05A/B 研发目标，不需要下载 WebRTC 运行时包。

```bash
python3 tools/openh264.py
python3 tools/opus.py
sdk=$(python3 tools/channel.py)
export DYLD_LIBRARY_PATH="$sdk/lib"
xmake f -p macosx -a arm64 -m release --target_minver=13.0 --h264_probe=y --screen_probe=y --channel_sdk="$sdk" -y
for target in web receiver_test screen screen_test; do xmake -j 3 -y "$target" || exit 1; done
out=build/macosx-arm64/release
"$out/receiver_test"
node tests/screen.mjs "$out"
identity="$HOME/.odesk-05b-test"
node tools/screen.mjs "$out" --prepare "$identity"
```

按上面双机步骤互换公钥证书并核对指纹。每轮先启动 Windows 再启动 Mac。把下表的地址和临时端口换成本轮实际值。

| 本轮目的 | Windows 被控端 PowerShell | Mac 控制端终端 |
| --- | --- | --- |
| 只看 | `node tools/screen.mjs $out --host-mac $identity 192.168.1.20` | `node tools/screen.mjs "$out" --view "$identity" 192.168.1.20 52888` |
| 申请操作 | `node tools/screen.mjs $out --host-control $identity 192.168.1.20` | `node tools/screen.mjs "$out" --control "$identity" 192.168.1.20 52888` |

`--host-control` 只接受操作申请。先在 Windows 点「仅观看」，核实 Mac 有画面、无输入。重新发起后选择「本次允许操作」，看到「可操作」再点记事本、输入中文、切换分辨率、按住键鼠切出窗口。Mac 点关闭或按 ⌘W 退出，Windows 可随时点「停止共享」。核对[验收步骤与限制](../docs/engineering/receiver-1.0.md)，不要在敏感桌面测试。

<a id="screen05c"></a>
## 05C 首帧、退出与 20 轮回收

接上方构建，在 `next/` 中运行。Windows 用 PowerShell，Mac 用终端。两个测试只使用 `screen_test`，不启动真实共享或注入键鼠。

```text
xmake -j 3 -y receiver_test
xmake -j 3 -y screen_test
node tests/screen.mjs "$out"
node tests/screen_lifecycle.mjs "$out"
```

计时单测在 Windows 执行 `& "$out/receiver_test.exe"`，Mac 执行 `"$out/receiver_test"`。20 轮会打印每次退出后的句柄数与驻留内存，再跑 6 个故障场景，包含真实等待 20 秒的首帧超时。不要用短超时中断。实际启动样例会输出结束原因 `reason` 与关键帧请求数 `requests`。需要重试时重新发起双方命令，原有现场许可不会沿用。见[计时、退出和真机检查](../docs/engineering/receiver-1.0.md#close05c)。

<a id="web06a"></a>
## 06A 浏览器连接 Windows

按 [05A](#05a-windows-主屏共享) 在 Windows 构建 `web`、`screen` 和 `screen_test`，设置同一个 `$out`。以下自动化仅用回环地址、临时身份与合成桌面，需要本机已安装 Chrome 或 Edge。Python 测试依赖可装在独立环境。

```powershell
python -m pip install playwright==1.48.0
node tests/browser_contract.mjs $out
python tests/browser.py $out
python tests/browser.py $out --edge
```

**真实主屏联调**　仅在本人控制的测试电脑上运行，先关闭敏感窗口。下面两种启动方式选一种。第二种请替换为本机网卡的 IPv4 和该地址对应的受信任 TLS 证书与私钥路径。密钥放在仓库外。

```powershell
node tools/browser.mjs $out
node tools/browser.mjs $out 192.168.1.20 C:\OdeskTest\lan.crt C:\OdeskTest\lan.key
```

浏览器打开终端显示的地址，输入本次 9 位 ID 和 6 位临时密码。机主核对两边指纹后用本机鼠标选择允许操作、仅观看或拒绝。操作范围限定主屏左键单击。结束时点网页「断开」或本机「停止共享」，退出本地服务用 Ctrl+C。回环方式仅限同机，避免在同一块屏幕上循环点击。跨设备需要浏览器信任证书且能够直达被控端的 HTTPS 和 ICE UDP 端口。不要公开服务或转发带密码的终端截图。

[06A 链路、限制和验收](../docs/engineering/browser-1.0.md) · [排期](../docs/engineering/plan-1.0.md#06a-status)

<a id="arrival06b"></a>
## 06B 离线唤醒、临时入口和断开

在 `next/` 按 [06A](#web06a) 构建，额外构建签名测试。自动化使用合成宿主，不会启动真实共享或发送开机包。直接运行上节的浏览器测试会包含本轮回放，加 `--arrival` 只执行新增场景。

```powershell
xmake -j 3 -y signal_test
node tests/signaling.mjs $out
node tests/arrival.mjs $out
python tests/browser.py $out --arrival
```

**手动联调会在批准后共享真实主屏。** 下面三项每次仅运行一条，使用终端给出的地址和凭据。默认启动不开放配对、协助或唤醒。服务只供开发验证，请勿公开到互联网。

```powershell
node tools/browser.mjs $out --simulate-wake
node tools/browser.mjs $out --pair
node tools/browser.mjs $out --assist
```

- 模拟唤醒仅限回环。输入本次 ID 与密码，点「唤醒并连接」。可分别在节点领取前取消、发送后停止等待，或等到远控服务上线后再由机主确认。每次重启测试服务恢复初始场景。
- 故障复现用 `--simulate-wake=nodeOffline`、`--simulate-wake=hostOffline`、`--simulate-wake=serviceOffline`、`--simulate-wake=loginRequired`、`--simulate-wake=unknown`。
- 配对使用 `/#pair` 和 8 位码。现场协助使用 `/#assist` 和 ID。机主需主动开启对应入口，5 分钟内一次，仍须现场批准。普通密码入口继续独立工作。

[06B 状态与凭据规则](../docs/engineering/arrival-1.0.md) · [阶段证据](../docs/engineering/plan-1.0.md#06b-status)

<a id="integration06c"></a>
## 06C 强制 UDP TURN 与首帧回归

沿用 05A 的 `screen_test`、`web` 和输出目录。Linux、Mac 必须重新执行 `python tools/channel.py` 并重建目标以启用 SRTP。回环节点复用校验过的 0.25.0 源码包，独立于发布和开机服务。Windows 使用 MinGW GCC 或给构建节点命令加 `--zig`，离线时传 `--archive 文件路径`。每个条件默认 20 轮，只做冒烟时在集成测试命令末尾加 `1`。不带参数的汇总工具只读完整原生批次。

```sh
python tools/turn.py "$out"
node tests/integration.mjs "$out"
python tools/integration_report.py "$out"
```

Windows 另按 [06A](#web06a) 准备本机 Chrome 和 Playwright。浏览器脚本可加 `--edge` 指定 Edge。持续传输测试可单独在 Linux x64、Windows 运行，使用 psutil 采样回环 TURN 子进程。

```powershell
python tests/integration.py $out
python -m pip install psutil==6.1.1
python tests/load.py $out
python tools/integration_report.py $out --chrome --load
```

结果写入构建目录的 `integration-*.json`。只有合成程序可启用附加轨道。测试节点使用回环地址和一次性凭据，不对外部署。[数据口径与剩余真机项](../docs/engineering/integration-1.0.md)

<a id="routing07a"></a>

## 07A 自建 ID、离线 IP 与选路

沿用 06C 的输出目录，准备 `endpoint`、`screen_test`、`web/login.mjs`、`turn_test`，Node 22+ 与 OpenSSL。以下两项使用临时身份、回环网络与合成画面。发现测试只选回环接口。阻断直连的用例会打印预期的 ICE 超时，最终以测试退出码、候选对和收发断言为准。

```sh
node tests/network.mjs "$out"
node tests/routing.mjs "$out"
```

[自建信令与双机命令](../docs/engineering/routing-1.0.md)说明 `tools/route.mjs` 的 server、check、replay、connect、ip-host、ip-client、find 七个动作。双机回放只启动 `screen_test`。Windows 和 Mac 真机需要构建 `screen`，使用独立测试目录。不要把测试证书、代理密码和 TURN 密钥放进仓库。测试与 CI 不启动真实桌面。

<a id="recovery07b"></a>

## 07B 信令重登、网络恢复与画面停滞

复用 07A 的构建产物。第一项用固定时钟验 B02，不启动网络。第二项启动本机双进程，使用临时身份、合成屏幕和回环 ICE，其中一次明确离线等待 18 秒。第三项含 20 轮回收和画面故障回放。原生授权与显示器校验还需运行上面的 `verify.py` 和 `receiver_test`。

```sh
node tests/recovery.mjs
node tests/handoff.mjs "$out"
node tests/screen_lifecycle.mjs "$out"
```

可在 `handoff.mjs` 的输出目录参数后追加场景名，例如 `vpn offline revoked inflight` 或 `upgrade failed-upgrade fallback relay-repair`。真实连接使用原有 `tools/route.mjs` 的 `connect`，只在普通桌面 ID 入口启用自动恢复。手动 IP 仍独立。见[时限、证据与复测](../docs/engineering/recovery-1.0.md)。

<a id="meter07c"></a>

## 07C 连接统计

从服务端本机读取汇总。真实 ID 服务默认存到服务配置文件旁的同名 `.routes.sqlite`，也可以指定 `statsFile`。Web 调试站点通过 `ODESK_WEB_STATS` 指向同一台机器上的绝对文件路径才会汇入。不要指向 0.4.x 数据库。

```sh
node tools/route.mjs "$out" stats /private/server.json
node tests/meter.mjs
node tests/live_meter.mjs
node tests/handoff.mjs "$out"
```

[报表字段和校验方法](../docs/engineering/metering-1.0.md)区分首次直连、曾经直连、中继升级和回落次数。只读查询不需要启动服务。模拟回放不自动计入正式数据。Node 可能在标准错误输出内置 SQLite 的实验性提示。

<a id="resources08a"></a>

## 08A 共享带宽与回收

在 `next/` 执行。前两项使用固定时钟和临时库。其余三项复用 06C 的 `screen_test`、`turn_test` 和 07A 的输出目录，使用本机回环与合成画面。并发项最多同时启动 8 个原生端点。过期项需实际等待约 16 秒。

```sh
node tests/quota.mjs
node tests/traffic.mjs
node tests/concurrent.mjs "$out"
node tests/lease_gate.mjs "$out"
node tests/mixed.mjs "$out"
```

[分配表与测试配置](../docs/engineering/resources-1.0.md)说明如何共用节点租约文件、查看配置、复测 1/2/4 对及到期重登。真实 ID 配置默认开放一对中继，设置 `maxRelays` 改变接纳上限，实际配额按活跃数分配。旧版实验端不支持新中继租约，需同步更新两端和信令服务。

<a id="cadence08b"></a>

## 08B 每路帧率与采集

在 `next/` 执行，沿用 08A 的 `out` 目录和 06C 的 `turn_test`。固定时钟测试可单独构建，联测需启用 OpenH264 与屏幕测试目标。

```sh
xmake -y cadence_test
"$out/cadence_test"
xmake -y h264
"$out/h264"
xmake -y screen_test
node tests/cadence.mjs "$out"
```

[分配与恢复规则](../docs/engineering/resources-1.0.md#cadence08b)列出 1/2/4 对预算和复测边界。07A 桌面调试配置可选 `requestedFps`（控制端请求）和 `deviceFps`（各自设备上限），取 1–60 的整数或 120。原生调试入口可自动试运行高刷，实际画面限制见 [11A](#game11a)。只有控制端向宿主发送请求和接收上限。覆盖默认值需两端更新。Web 保持原消息，宿主限到 30。调试参数无需最终用户设置。

托管 ID 宿主每秒向本地启动器输出 `stage=cadence`。先核对 `generation`、`elapsedMs`，再对照请求 `requested`、协商 `negotiated`、宿主 `device`、源刷新率上限 `source`、预算上限 `budget`、调节目标 `target` 和轮询需求 `capture`。窗口内实取、编码和已确认呈现数为 `acquired`、`encoded`、`presented`，换算帧率时乘 1000 再除以实际时长。报文可能跨窗口，`pressure` 描述当前收紧的限制，`videoBps` 是编码目标。没有逐帧上报服务器。

<a id="queue08c"></a>

## 08C 发送队列与关键帧

在 08B 的同一构建目录执行。运行 [08C](../docs/engineering/resources-1.0.md#queue08c) 回归时，发送端和 Web 静态资源一起更新。

```sh
xmake -y cadence_test
"$out/cadence_test"
xmake -y receiver_test
"$out/receiver_test"
xmake -y screen_test
node tests/screen.mjs "$out"
node tests/cadence.mjs "$out"
node tests/traffic.mjs
node tests/mixed.mjs "$out"
xmake -y web
node tests/browser_contract.mjs "$out"
```

托管 ID 宿主每秒在本地输出 `stage=queue`，按 `generation` 和同路 `cadence` 对照。看 `inFlight` 当前未确认数，`peakFrames/peakBytes` 未确认数与载荷峰值，`oldestMs` 为采样等待、待发或等回执各阶段的最大年龄。按帧拆开 `encodeMs` 编码、`pacedMs` 本地额度等待和 `blockedMs` 发送缓冲等待的峰值。`replaced` 为被替换的未编码采样数，`skipped` 为浏览器跳过的画面数。`videoBytes/repairBytes` 只计完整提交的普通与修复帧载荷，不能作为线路字节。`loss=null` 表示缺少丢包证据，另查中继计数或抓包。

<a id="codecs09a"></a>

## 09A 编解码试运行、协商与回退

在 08C 的构建目录和同一会话工具链中执行。需已有 Web 资源、`turn_test` 和测试端点。基础检查不依赖 GPU 和 FFmpeg。

```sh
xmake -y formats_test
"$out/formats_test"
xmake -y screen_test
xmake -y web
node tests/formats.mjs "$out"
node tests/browser_contract.mjs "$out"
```

可选后端单独编译。在原有 `xmake f` 命令中追加 `--codec_sdk=/path/to/prefix`，前缀包含 FFmpeg 的 `include` 和 `lib`，本轮使用 8.1 共享开发包。保持平台、架构、`--h264_probe=y`、`--screen_probe=y` 和 `--channel_sdk` 等原参数。在本地测试环境提供所需的共享库，Windows 将该 SDK 的 `bin` 放在当前终端 PATH 前部。基础端点和信令服务均不链接 FFmpeg。

```sh
xmake -y codec_worker
node tests/formats.mjs "$out" --worker
```

[调试配置](tools/route.mjs)中，`videoCodec` 支持 `auto`、`h264`、`h265`、`av1`，省略即自动。用 `codecWidth`、`codecHeight` 和 `codecFps` 指定本地试运行上限，默认 1920×1080 和本端设备帧率。只在同一目录找到可选程序时启用驱动探测。日志与运行边界见[能力矩阵](../docs/engineering/codecs-1.0.md)。测试输出中格式 1/2/3 对应 H.264/H.265/AV1，后端 0–8 见[枚举](ports/media_format.hpp)。只统计真实执行的路径。

<a id="gpu09b"></a>

## 09B GPU 纹理、拷贝与回退

沿用 09A 的构建目录、依赖与 `out`。变更了工作进程的本机消息布局，使用同一提交重建端点及可选进程。通用回归不需任何 GPU。

```sh
xmake -y receiver_test
xmake -y formats_test
xmake -y screen_test
"$out/receiver_test"
"$out/formats_test"
node tests/texture.mjs "$out"
```

Windows 硬件对照需完成 09A 的可选 SDK 配置，并让测试适配器为系统枚举的第一块显卡。按实际硬件将 `nvenc` 替换为 `amf` 或 `qsv`。硬件断言要求该后端真的走纹理路径，无法使用会报错。执行时不用批准真实桌面，测试使用合成色块，绝不会触发系统驱动重置。

```sh
xmake -y codec_worker
xmake -y screen
node tests/texture.mjs "$out" --worker --backend=nvenc
node tests/formats.mjs "$out" --worker
```

核查 5 轮连续会话的进程、句柄和内存，分别记录内存上传、直接纹理、锁超时、错误适配器与 UDP TURN。日志口径与未验设备见[09B 对照说明](../docs/engineering/gpu-1.0.md)。

<a id="presentation09c"></a>

## 09C 接收与呈现

沿用 09B 构建配置与 `out`，准备好 06C 回环 TURN 测试环境。以下命令从 `next/` 执行。

```sh
xmake -y receiver_test
"$out/receiver_test"
xmake -y screen_test
node tests/presentation.mjs "$out"
node tests/screen.mjs "$out"
node tests/screen_lifecycle.mjs "$out"
```

Windows 在交互式控制台运行 `xmake -y window_test` 和 `"$out/window_test.exe"`，用合成像素验证窗口与销毁。无交互控制台时检查 SKIP。双机运行 `xmake -y screen` 后沿用上文 05A 的 `--host` 与 `--view` 只读流程。按 F3 查看解码和呈现帧率，F11 切换全屏，Esc 先退出全屏，窗口模式再按断开。

切换 720p / 1080p、移动到不同刷新率显示器、最小化再恢复。核对 [09C 日志与验收](../docs/engineering/presentation-1.0.md)，记录每个完整秒及会话结束汇总。合成回环、原生窗口与异机性能分开记录。

<a id="office10a"></a>

## 10A 普通办公

沿用 09C 的构建目录、回环 TURN 与 `out`。从 `next/` 运行，默认直连和强制 UDP TURN 各静止 30 秒。加 `--quick` 可缩短到每组 1.3 秒，仅用于快速回归。

```sh
xmake -y h264
xmake -y cadence_test
xmake -y screen_test
"$out/h264"
"$out/cadence_test"
node tests/office.mjs "$out"
node tests/cadence.mjs "$out"
xmake -y web
node tests/browser_contract.mjs "$out"
```

Windows 再运行 `xmake -y window_test`、`"$out/window_test.exe"` 和 `python tests/browser.py "$out"`。后者需要 Chrome 与 Playwright。按 09A 配好本机可选编解码进程后，可运行 `node tests/office.mjs "$out" --quick --backend=nvenc` 验证 HEVC 硬编与 D3D11VA，按设备替换为 `qsv` 或 `amf`。`--backend=av1` 只测软件直连。指定后端不可用时测试应失败。

对照 [10A 日志及验收](../docs/engineering/office-1.0.md)。`feedback_ms` 从合成滚轮入队计至首张变化图，`text_error` 是末页回补前后的亮度绝对误差和。`detail_bytes` 只算压缩画面载荷。

<a id="performance10b"></a>

## 10B 性能办公

沿用 10A 的构建与回环环境。更新工作进程和 Web 资源后，在本目录执行以下命令。

```sh
xmake -y web
xmake -y screen_test
xmake -y cadence_test
xmake -y receiver_test
"$out/cadence_test"
"$out/receiver_test"
node tests/traffic.mjs "$out"
node tests/quota.mjs "$out"
node tests/live_meter.mjs "$out"
node tests/performance.mjs "$out"
```

[三路回环](tests/performance.mjs) 打印每秒目标帧率、采集上限、编码目标 bit/s 和窗口内呈现确认数。两路在约 3.2 秒交换焦点，第三路始终为只读预览。对照[样本与验收边界](../docs/engineering/office-1.0.md#performance10b)。

原生 ID 或 IP 控制端的开发配置可设 `"viewOnly":true,"wall":true`，宿主须支持分级并批准只读。默认普通观看。该配置只启用一条低占用预览，桌面墙窗口在 19A 接入。`onRoute` 的 `attention` 记录代次、等级、DPI 和动作，结合 `quota`、`cadence` 和 `queue` 区分额度、当前目标与实际送达。

<a id="scene10c"></a>

## 10C 场景切换与回执

按 10B 构建后运行 `node tests/scene.mjs "$out"`，使用已有回环 TURN、合成屏幕和临时偏好库。再运行 `"$out/cadence_test"`。Windows 追加 `"$out/window_test.exe"`、`python tests/browser.py "$out"` 和 `python tests/integration.py "$out" 1`。[规则和验收](../docs/engineering/office-1.0.md#scene10c)。

- Windows 只读接收窗口按 1、2、3 切换普通办公、性能办公、游戏性能。F4 切换是否记住后续选择，F6 清除，待确认时 F2 核实。Mac 在标题栏选择场景、核实或管理偏好。Web 在会话顶部「画面」切换，仅本次有效。
- 原生 ID 和 IP 控制端配置可选 `scene`，取 `office`、`performance`、`game`。省略时先读当前服务和设备的确认偏好。`temporary: true` 跳过本地存储。宿主可设置 `sceneMask`，默认 7 全开，3 只允许两种办公，5 普通办公和游戏，1 只允许普通办公。
- 偏好文件 `picture-v1.sqlite` 位于身份目录，首次显式保存或清除时建立。并发版本冲突或库不可用会报告 `picture-conflict` 或 `picture-unavailable`，不覆盖另一窗口的记录。开发配置与原有 0.4.x 文件分离。

<a id="game11a"></a>

## 11A 游戏性能与输入

沿用 10C 构建。以下命令从 `next/` 执行，`$out` 为同一配置的产物目录。硬件选项需要按 09A/09B 编译包含新版帧率校验的 `codec_worker`。没有可用硬件时会回退，查看日志确认实际路径。

```sh
"$out/cadence_test"
"$out/receiver_test"
"$out/formats_test"
node tests/game.mjs "$out"
node tests/game.mjs "$out" --hardware
node tests/game.mjs "$out" --hardware --v3 --repeat
```

- 短测分别跑 60 直连、120 直连和 120 强制 UDP TURN，包含每组 100 次可见反馈、按住状态清理与重复切换。测试程序只生成合成画面和事件，不注入系统输入。
- `--v3` 独立跑直连 60、120 请求各 60 秒，另加启动与末尾观察。加 `--repeat` 各跑三轮，按轮报告是否落在 M3 的 60 请求参考线内，120 请求单独报告。校验 H 素材哈希，回放 1080p V3 与 I1。每轮看 `09A`、`09B` 后端，`09C` 逐秒呈现、`samples / 60`、`intervalP95`、`feedbackP95`。时间以毫秒计。Windows 硬件测试尝试 D3D11 共享纹理。详见[结果与限制](../docs/engineering/game-1.0.md)。
- 07A 原生 ID/IP 调试配置支持 `scene: "game"`。对照测试两端 `deviceFps` 和 `codecFps` 设 120，控制端 `requestedFps` 分别取 60、120。未指定时按本地试运行结果协商。旧端和软件编码最高 60，Web 与 TURN 最高 30。
- Mac 控制 Windows 经现场允许操作并确认游戏场景后，在标题栏单独开启物理键盘，或选择相对鼠标再点画面捕获。按 Control + Option + Return 释放两者，保留画面选择。切回办公、失焦和断开也释放。切到后台再回来需要手动重新捕获。

<a id="weak11b"></a>

## 11B 弱网恢复

复用 11A 的 `cadence_test`、`screen_test`、`turn_test` 和 Python、Node 环境。从 `next/` 运行，使用本地固定素材和独立回环端口。

```sh
"$out/cadence_test"
node tests/weak.mjs "$out"
node tests/weak.mjs "$out" --long --scene=office --fps=30 --cases=BDL --repeat
node tests/weak.mjs "$out" --long --scene=game --fps=60 --codec=h265 --cases=B
node tests/weak.mjs "$out" --software-av1
```

- 默认 3 个 18 秒短测，分别跑普通办公降带宽、性能办公增时延、游戏丢包。输出实际路径编号、逐秒呈现、点击到画面的毫秒数、出口排队峰值与两种丢弃数。短测仅拦截功能回归。
- `--long` 切到 30 + 30 + 30 秒，按 [M4](../docs/testing/acceptance-1.0.md#m4) 比较两段中位数。`--repeat` 每项独立三轮。`--cases` 取 B、D、L 的组合。分别指定 `office/performance/game`、30/60 和 `h264/h265/av1/auto`。默认内置 H.264，其他路径需要 09A 的可选工作进程和能力试运行。仅软件 AV1 的设备不开放中继 AV1。逐轮核对实际格式，不能将回退计入指定格式。
- `--software-av1` 另跑三场景直连限额，使用 640 × 360 的 V1 裁切。需要已编入 libaom 和 dav1d 的测试工作进程。不与中继结果合并。
- [实现与证据边界](../docs/engineering/weak-1.0.md)区分控制器回放、合成画面原生会话和实机验收。

<a id="audio12a"></a>
## 12A · 系统声与麦克风

按 05A/B 准备依赖，旧构建目录也要运行一次 `python tools/opus.py`，再启用 `screen_probe`。从 Xiph 下载的 Opus 1.5.2 在解包前校验 SHA-256，离线时可预放 `build/opus-1.5.2.tar.gz`。仅屏幕端点、音频回放链接该库。分发二进制需随包保留源码包内的 COPYING 声明。使用 06C 的回环 TURN 和对应平台的 out 目录。

```bash
xmake -j 3 -y screen_test
xmake -j 3 -y audio_test
"$out/audio_test"
node tests/audio.mjs "$out"
node tests/handoff.mjs "$out"
node tests/browser_contract.mjs "$out"
```

Windows 额外运行 `xmake -y web` 和 `python tests/browser.py "$out"`。自动化使用合成音源，生产目标单独构建 `xmake -j 3 -y screen`。

原生调试在 07A 的 ID 或 IP 配置中选 `"actor":"darwin","viewOnly":false`。Windows 机主按需设置 `systemAudio`、`allowMicrophone`、`muteHost`，均为布尔值，默认关闭。机主阅读审批卡并同意后，Mac 用户可在窗口上方静音播放或主动共享麦克风。Web 在 Windows 主机以 `ODESK_WEB_SOUND=1` 启动原有浏览器入口，获批后点击「播放声音」。[设备、权限、测试结果和限制](../docs/engineering/audio-1.0.md)。

<a id="files12b"></a>

## 12B · 文件与后台流量

沿用 12A 生成的 `$out`、`screen_test` 和 Web 产物。自动化仅使用临时测试目录、回环证书和合成音视频。

```powershell
node tests/traffic.mjs
node tests/files.mjs "$out"
node tests/file_link.mjs "$out"
node tests/handoff.mjs "$out" vpn readonly downgrade revoked
```

Windows 另跑 `python tests/browser.py "$out"`。托管 ID 调试使用双方各自的本机任务清单。仅传文件通过 `tools/file-only.mjs` 调用。[配置、测试范围、确认与清理](../docs/engineering/files-1.0.md)。

## 边界与回放

| 模块 | 允许使用 | 测试责任 |
| --- | --- | --- |
| [桌面视图](desktop/view.cpp) | 仅 [View](session/view.hpp) | 无活动会话时不可控制。默认构建不启动 Web 服务 |
| [消息层](wire/protocol.hpp) | 仅自身及基础系统头，由组装入口和测试调用 | 版本、字段、权限前置、去重和顺序。视图、会话、服务端不直接依赖字节格式 |
| [设备目录](devices/directory.hpp) | 独立目标，仅解析地址时使用系统地址转换函数 | [04A 回放夹具](tests/connection04.hpp)向协调器传入临时编号。跨服务、换机、存档、撤权、拒绝和迁移测试使用合成身份 |
| [信令](signaling/broker.hpp) | 目录、消息与端口，系统验签仅在 [crypto.cpp](signaling/crypto.cpp) | [控制端](signaling/client.cpp)和宿主共同验证登录、审批、撤权、恢复和资源归零 |
| [最小协调器](session/coordinator.cpp) | 会话状态与[抽象端口](ports/ports.hpp) | 仅当前尝试和当前 S/G/P/D 能提交结果，停止先封闭回调再清资源 |
| [回放驱动](tests/replay.cpp) | 模拟机主、传输、虚拟时钟、只读观察 | [B01](../docs/engineering/session-1.0.md#sim) 的两支各测 H1 与同名 H2，附加失效和乱序断言 |
| [原生运行时](adapters/webrtc/runtime.cpp) | 仅适配器包含 SDK 头，向组装入口暴露 C 调用 | 独立进程初始化 SSL、绑定当前线程、解除和释放，重复两轮。拒绝重复取得或释放 |
| [组装入口](apps/) | 选择实现 | `native` 只验证运行时生命周期。`endpoint` 单独接入[有序通道](adapters/channel/channel.cpp) |
| [05A/B 共享与控制](apps/screen.cpp) | 复用现有信令和通道，采集与编码在[适配器](adapters/screen/) | Windows 发端、Mac 收端与合成测试分别链接，测试程序不接触桌面 |
| [06A 浏览器](web/session.mjs) | 浏览器标准 API 和 03B/04B 模块，独立[本地服务](tools/browser.mjs)协调身份 | [真实浏览器](tests/browser.py)验证视频轨、点击和退出。页面不包含批准入口 |
| [06B 模拟节点](tools/wake.mjs) | [本地入口](tools/arrival.mjs)绑定任务，原生授权层控制恢复与便携期限 | [B08 回放](tests/arrival.mjs)不加载真实固件，节点执行权和会话授权独立 |
| [06C 首次集成](tests/integration.mjs) | 合成宿主、真实传输与[受限 UDP TURN](tests/relay.mjs) | [浏览器](tests/integration.py)与原生各核对首帧、点击后的像素和双向片段 |
| [08A 共享资源](tools/quota.mjs) | 节点只发总额，[进程分配器](tools/traffic.mjs)分到流，[原生端](adapters/channel/pacing.hpp)执行视频上限 | [并发与恢复](tests/concurrent.mjs)、[租期](tests/lease_gate.mjs)、[双向混合](tests/mixed.mjs) |
| [08B 帧率](session/cadence.hpp) | 每路独立调节，采集按活跃需求调度，不引入平台 SDK | [固定时钟](tests/cadence.cpp)、[双路回环](tests/cadence.mjs)、[动态编码](tests/h264.cpp) |
| [08C 发送窗口](session/send_queue.hpp) | 每路限制在途帧和字节，控制与音频优先 | [积压](tests/screen.mjs)、[中继突发](tests/cadence.mjs)、[Web 跳帧](tests/browser_contract.mjs) |
| [09A 编码协商](session/formats.hpp) | 本地驱动与会话策略隔离，远端只声明格式及限制 | [矩阵](tests/formats.cpp)、[链路与可选硬件](tests/formats.mjs) |
| [09B GPU 数据链路](../docs/engineering/gpu-1.0.md) | 本机纹理、格式转换、CPU 回退与资源释放 | [会话对照](tests/texture.mjs)、[平台策略](tests/formats.cpp) |
| [09C 接收与呈现](../docs/engineering/presentation-1.0.md) | 解码队列、刷新率、后台恢复与呈现统计 | [时钟](tests/receiver.cpp)、[回环](tests/presentation.mjs)、[Windows 窗口](tests/window.cpp) |
| [10A 普通办公](../docs/engineering/office-1.0.md) | 静态去重、指针、唤醒与细节回补 | [办公回环](tests/office.mjs)、[低帧恢复](tests/cadence.cpp)、[逐像素比较](tests/h264.cpp) |
| [10B 性能办公](../docs/engineering/office-1.0.md#performance10b) | 资源分级、窗口切换、持续操作和高 DPI | [三路回环](tests/performance.mjs)、[分配](tests/traffic.mjs)、[节点](tests/quota.mjs)、[坐标](tests/receiver.cpp) |
| [10C 场景回执](../docs/engineering/office-1.0.md#scene10c) | 确认、查询、效果和偏好隔离 | [B03 与双端回环](tests/scene.mjs)、[宿主与原生控制端](tests/cadence.cpp)、[浏览器](tests/browser.py) |
| [服务端](server/main.cpp) | 独立编译 | 无桌面、编解码或 SDK 链接依赖 |

[边界检查](tools/check.py)检查项目头引用、外部类型、构建文件和 25 个反例，校验契约与两份绑定，并按 [02C-v1](../docs/testing/fixtures-1.0.md)重算 P/T/H、I2、F0–F4、A1、L1–L3。它是静态规则，新增语言或模块需同步补规则。时钟只推进输入事件。04B 验审批、重登和恢复预算。07B 接真实活性和路径变化。

## 原生库与非发布验证

在干净的构建目录执行。下载步骤核对[固定摘要](webrtc.lock.json)、源码提交、静态库和许可元数据，只解包验证所需的头与库。可在 `tools/sdk.py` 命令后加 `--archive 文件路径` 使用已有归档。依赖和输出留在忽略的 `build/`。Linux x64 原生示例为

```sh
sdk=$(python tools/sdk.py linux-x64)
xmake f -p linux -a x86_64 -m release --rtc_sdk="$sdk" -y
xmake -r -y
python tools/verify.py --run build/linux-x86_64/release --target linux-x64 --rtc
```

其他原生平台使用表中参数和对应目标名。Windows 使用原生工具链。主线 M161 在 Mac 运行时探针需改用 `--target_minver=14.0`。使用独立配置目录隔离不同版本，切换 SDK 后强制重建。用 Zig 交叉验证 Linux 两架构时先分别准备 SDK，再执行 `python tools/cross.py --rtc`。需要与 xmake 对比时用上表的 Linux 参数另加 `--toolchain=zigcc`，验证器改用 `--inspect`。

### Mac 13 兼容检查

在 Apple Silicon 和 Xcode 上单独运行。兼容目标锁定 [M140](webrtc-macos13.lock.json)，仅验证运行时，不分发、不与 M161 同进程链接。工具先读归档中每个 Mach-O 对象的部署目标，再读成品。超出 13.0、元数据缺失或架构错误均停止。[检查逻辑](tools/macos.py)不改写版本信息。新系统执行同一文件无法覆盖旧系统上的动态符号和权限行为。

```sh
sdk=$(python tools/sdk.py macos-arm64 --mac13)
xmake f -p macosx -a arm64 --target_minver=13.0 -m release --rtc_sdk="$sdk" -y
xmake -r -y
python tools/verify.py --run build/macosx-arm64/release --target macos-arm64 --rtc --mac13
```

### 独立 H.264 往返

先构建无 SDK 目标，再在同一平台加测。下面以 Linux x64 为例。Mac 两组均用最低目标 13.0。脚本支持 `--archive` 指向[固定源码](openh264.lock.json)的本地归档。

```sh
python tools/openh264.py
xmake f -p linux -a x86_64 -m release --h264_probe=y -y
xmake -j 3 -y h264
python tools/verify.py --run build/linux-x86_64/release --target linux-x64 --h264
```

[测试](tests/h264.cpp)以 OpenH264 2.7.0 自建 86 个 C++ 源文件，关闭汇编路径，单线程编码合成的 160 × 96 I420 图像。检查受限基线 SPS、PPS、IDR、帧间片、解码尺寸与三帧亮度误差。该程序独立链接，测试结果不作为协商能力上报。桌面、服务端和 Web 不加载 OpenH264，CI 不上传编码器二进制。

[非发布工作流](../.github/workflows/next-check.yml)响应 `dev/1.0` 相关变更和以该分支为目标的 PR。四个平台、五组任务，依次验证无 SDK、04C 双端、H.264 和原生运行时。四个平台都运行 05B/C 单测、双端回放、20 轮复建和故障验证。Windows 和两组 Mac 另构建原生窗口。Mac 检查最低系统版本，强制验证 VideoToolbox，有 GPU 时增加 Metal 离屏像素核验。失败保留独立日志。诊断包包含三份测量、依赖摘要及许可原文，保留 7 天。没有 SDK、可执行文件和安装包。旧工作流不变。

[M161 构建配方](https://github.com/shiguredo-webrtc-build/webrtc-build/blob/8d443add832343dfb2e7c0c1b27318a8d74a9e71/run.py#L1603-L1614)和 [M140 构建配方](https://github.com/shiguredo-webrtc-build/webrtc-build/blob/9b685620c559401040307db6359fb447cb5b6cbe/run.py)均关闭内置 H.264。SDK 准备步骤同时核对静态库和 NOTICE 摘要、来源版本、组件目录，生成 `build/sdk/<目标>/sdk.json`。包内 DEPS 仅描述部署目标。源码依赖、上游补丁与实际二进制须分别核验。详见[依赖和发行边界](../docs/engineering/selection-1.0.md#sdk03)。

[03A 证据与剩余工作](../docs/engineering/plan-1.0.md#03a-status) · [后续验证条件](../docs/engineering/selection-1.0.md#gates) · [03B 结果](../docs/engineering/plan-1.0.md#03b-status) · [03C 结果](../docs/engineering/plan-1.0.md#03c-status) · [04A 结果](../docs/engineering/plan-1.0.md#04a-status) · [04B 结果](../docs/engineering/plan-1.0.md#04b-status) · [04C 结果](../docs/engineering/plan-1.0.md#04c-status) · [05A 结果](../docs/engineering/plan-1.0.md#05a-status) · [05B 结果](../docs/engineering/plan-1.0.md#05b-status) · [05C 结果](../docs/engineering/plan-1.0.md#05c-status) · [06A 结果](../docs/engineering/plan-1.0.md#06a-status) · [06B 结果](../docs/engineering/plan-1.0.md#06b-status) · [06C 结果](../docs/engineering/plan-1.0.md#06c-status) · [07A 结果](../docs/engineering/plan-1.0.md#07a-status) · [07B 结果](../docs/engineering/plan-1.0.md#07b-status) · [07C 结果](../docs/engineering/plan-1.0.md#07c-status)
