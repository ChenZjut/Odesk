# Odesk 1.0 · 工程验证

本目录只放 1.0 研发目标。0.4.x 保留在 `ci/real-device-043` 的 `ca62eed`，R0 设计快照为 `d4d36cf`。0.4.x 真机对照包仍以[原归档指纹](../docs/testing/fixtures-1.0.md#old)为准。研发版不会读取旧设置、打开端口、请求系统权限或触发安装更新。

## 本地运行

命令在 `next/` 执行。需要 Python 3.8+、xmake 3.1.3 和 C++20 工具链。无 SDK 的默认构建不下载媒体依赖。下面以 Linux x64 为例。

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

- `empty` 为体积对照。桌面目标 `desktop` 输出初始视图。服务端 `server` 仅自检后退出。单独执行 `xmake web` 生成 `web/index.html`，不依赖 npm 和外部服务。尚无 Slint 窗口、视频或实际连接。
- `replay` 输出匿名事件。验证器重启两次，逐字节比对轨迹，再加 `--inject-stale-write`。反例必须以 1 退出并命中写历史次数断言，普通崩溃不能算通过。证据在同目录的 `summary.json` 和 `*.log`。
- `python tools/cross.py` 用 Zig 补四个架构的编译和链接，结果在 `build/cross/`。单个平台可加 `--target aarch64-macos.13.0`。交叉验证只读文件头，不能证明可在该系统启动。目标机器可用 `--run` 验证原生 xmake 输出。

## 边界与回放

| 模块 | 允许使用 | 测试责任 |
| --- | --- | --- |
| [桌面视图](desktop/view.cpp) | 仅 [View](session/view.hpp) | 无活动会话时不可控制。Web 只生成离线页 |
| [最小协调器](session/coordinator.cpp) | 会话状态与[抽象端口](ports/ports.hpp) | 仅当前尝试和当前 S/G/P/D 能提交结果，停止先封闭回调再清资源 |
| [回放驱动](tests/replay.cpp) | 模拟机主、传输、虚拟时钟、只读观察 | [B01](../docs/engineering/session-1.0.md#sim) 的两支各测 H1 与同名 H2，附加失效和乱序断言 |
| [原生运行时](adapters/webrtc/runtime.cpp) | 仅适配器包含 SDK 头，向组装入口暴露 C 调用 | 独立进程初始化 SSL、绑定当前线程、解除和释放，重复两轮。拒绝重复取得或释放 |
| [组装入口](apps/) | 选择实现 | `native` 只验证运行时生命周期。04C 才接真实通道 |
| [服务端](server/main.cpp) | 独立编译 | 无桌面、编解码或 SDK 链接依赖 |

[边界检查](tools/check.py)检查项目头引用、外部类型、构建文件和 7 个反例，并按 [02C-v1](../docs/testing/fixtures-1.0.md)重算 P/T/H、I2、F0–F4、A1、L1–L3。它是静态规则，新增语言或模块需同步补规则。时钟只推进输入事件。正式超时、退避与恢复留给 04B 和 07B。

## 原生库与非发布验证

在干净的构建目录执行。下载步骤核对[固定摘要](webrtc.lock.json)、源码提交、静态库和许可元数据，只解包验证所需的头与库。可在 `tools/sdk.py` 命令后加 `--archive 文件路径` 使用已有归档。依赖和输出留在忽略的 `build/`。Linux x64 原生示例为

```sh
sdk=$(python tools/sdk.py linux-x64)
xmake f -p linux -a x86_64 -m release --rtc_sdk="$sdk" -y
xmake -r -y
python tools/verify.py --run build/linux-x86_64/release --target linux-x64 --rtc
```

其他原生平台使用表中参数和对应目标名。Mac 运行时探针需改用 `--target_minver=14.0`。Windows 使用原生工具链。关掉 SDK 时重配 `--rtc_sdk=` 或使用独立配置目录。用 Zig 交叉验证 Linux 两架构时先分别准备 SDK，再执行 `python tools/cross.py --rtc`。需要与 xmake 对比时用上表的 Linux 参数另加 `--toolchain=zigcc`，验证器改用 `--inspect`。

[独立工作流](../.github/workflows/next-check.yml)只自动响应 `dev/1.0` 的相关变更和以该分支为目标的 PR。四个原生运行器各自先跑无 SDK 的构建及回放，再取得 SDK、重新构建和运行 `native`。两次结果独立，失败保留日志。只上传诊断记录，不上传 SDK、可执行文件或安装包。旧工作流不变。

SDK 取自[锁定构建配方](https://github.com/shiguredo-webrtc-build/webrtc-build/blob/8d443add832343dfb2e7c0c1b27318a8d74a9e71/run.py#L1603-L1614)，对应[上游源码](https://webrtc.googlesource.com/src/+/4861d8c0bf592de7af462ca4f507f86f9f281796/)。保留上游补丁与构建记录，Odesk 未打补丁。每个 SDK 的 `NOTICE`、`DEPS`、`VERSIONS` 和库指纹写入 `build/sdk/<目标>/sdk.json`。包内 DEPS 只描述部署目标，完整源依赖见[上游 DEPS](https://webrtc.googlesource.com/src/+/4861d8c0bf592de7af462ca4f507f86f9f281796/DEPS)。配方关闭了内置 H.264。后续需补可复现的 GN/Ninja 构建、工具链与补丁清单、导出符号、完整许可和媒体能力核验。沿用[组件许可边界](../docs/ARCHITECTURE.md)，此验证不批准重新分发。

[03A 本轮证据与剩余工作](../docs/engineering/plan-1.0.md#03a-status) · [后续验证条件](../docs/engineering/selection-1.0.md#gates)
