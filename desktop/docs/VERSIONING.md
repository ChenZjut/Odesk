# 版本与发布管理

[返回首页](../README_ZH.md) · [自行构建](BUILD.md)

## 查看已安装版本

桌面端打开 **菜单 → 关于**。反馈问题时同时提供控制端和被控端的版本；使用 CLI 或 MCP 时，还应提供工具包版本。

下载页面的版本、应用显示的版本和仓库当前源码不一定相同。需要复现某个安装包时，优先使用关于页或开源信息中记录的源码标签、提交，而不是直接下载最新分支。

仅构建日期变化不会触发桌面升级提示，更新比较使用数字版本和补丁号。更新方式见 [更新指南](UPDATER.md)。

## 源码版本管理

在仓库根目录使用 `python3 scripts/version.py` 查看、修改和检查版本，需要 Python 3.9 或更新版本，无需安装第三方依赖。版本分为四组：桌面客户端版本；Web 控制端版本；CLI、MCP 和 DSH 插件共用工具版本；Pi 扩展独立编号。脚本只修改源码配置，不会创建 Git 标签、提交代码、构建或发布安装包。

## 查看和检查

```sh
python3 scripts/version.py show
python3 scripts/version.py show web
python3 scripts/version.py show mcp
python3 scripts/version.py show --json
python3 scripts/version.py show desktop --field version
python3 scripts/version.py check
```

`check` 校验版本格式、重复字段和分组版本一致性。发现不一致时返回非零退出码并指出组件；用 `set cli <版本>` 或 `set mcp <版本>` 统一 CLI、MCP、DSH 及原生依赖；`check cli` 和 `check mcp` 也都会检查整个工具分组。

`Check component versions` GitHub Action 在 push、PR 和手动运行时执行全部检查。各构建及 npm 发布工作流也会检查对应分组，不一致时停止。版本脚本不查询 npm 或应用商店；正式发布仍使用对应工作流的发布前检查。

## 可管理的组件

| 组件参数 | 版本来源及同步范围 |
| --- | --- |
| `desktop` | 版本写入 `apps/desktop/xmake/options.lua` 的 `ODESK_VERSION` 默认值，供 Windows、macOS、Linux 共用 |
| `web` | Web 控制端版本；写入 `web/package.json`、`web/package-lock.json` 根版本与 `packages[""].version`，前端页面从 `package.json` 读取显示 |
| `cli` | 同步 CLI、MCP、DSH 和 MCP 的 CLI 依赖；CLI 写入 `apps/cli/package.json` 与 `apps/cli/xmake.lua`，五个平台原生 npm 包及入口包在打包时继承此版本 |
| `mcp` | 与 `cli` 修改范围相同；MCP 写入 `apps/mcp/package.json`、锁文件中的根版本与根包版本、DSH 集成目录的包版本，以及 `src/native.ts` 的 `NATIVE_VERSION` |
| `pi` | `apps/cli/plugins/pi/package.json` 的扩展版本 |

npm 组件若有 `package-lock.json`，脚本会同步其中的根版本和 `packages[""].version`，不会改动依赖包版本。DSH 与 MCP 一起分发，不需要独立设置 DSH 发布版本。

## 设置版本

以下均为命令示例，替换为准备发布的版本：

```sh
python3 scripts/version.py set desktop 0.1.0
python3 scripts/version.py set web 0.1.0
python3 scripts/version.py set cli 0.3.0
python3 scripts/version.py set mcp 0.3.0
python3 scripts/version.py set pi 0.1.1
```

所有修改命令都支持 `--dry-run`，先显示将要修改的文件差异：

```sh
python3 scripts/version.py set mcp 0.3.0 --dry-run
```

版本参数填写 `X.Y.Z`，不包含标签前缀 `v`、日期或构建元数据。CLI、MCP、Pi 另支持 `X.Y.Z-rc.N` 等预发布版本。桌面端版本各段限制在 `0–65535`，以适配 Windows 版本资源。

修改前会先验证全部目标字段，验证失败不写文件；写入保留文件格式和权限，并使用逐文件原子替换。发生写入错误时会尝试还原已经写入的文件，修改后仍应检查 `git diff`。

## 递增版本

```sh
python3 scripts/version.py bump cli patch
python3 scripts/version.py bump mcp minor
python3 scripts/version.py bump desktop patch
python3 scripts/version.py bump web patch
python3 scripts/version.py bump desktop major --dry-run
```

`major`、`minor`、`patch` 递增对应数字，并清零较低位；例如 `1.2.3` 递增 `minor` 得到 `1.3.0`。`bump desktop` 和 `bump web` 分别修改桌面端与 Web 控制端版本；`bump cli` 和 `bump mcp` 都会同步 CLI、MCP、DSH 和 MCP 的原生依赖。分组内原本不一致时，先使用 `set` 明确统一到哪个版本。

当前是预发布版本时使用 `set` 明确指定下一个版本，例如 `set mcp 0.2.0-rc.2` 或 `set mcp 0.2.0`。

## CLI、MCP 与 DSH 的共同版本

CLI、MCP、DSH 集成元数据和 MCP 的原生依赖版本必须完全相同，当前均为 `0.2.0`。执行 `set cli 0.3.0` 或 `set mcp 0.3.0` 会将它们一起设为 `0.3.0`，只需执行其中一条命令。预发布后缀也必须一致。不提供单独设置原生依赖版本的参数。

MCP 通用 npm 包从 `NATIVE_VERSION` 生成五个平台包的精确依赖；MCP 的 `--version` 和协议握手读取包版本。DSH 随 MCP 同包分发，不另发插件版本。

先通过 CLI 发布工作流发布同版本的五个平台原生包和 CLI 入口，再发布 MCP。即使只修改 MCP，也要为两者准备同一个新版本并按此顺序发布。CLI 与 MCP 仍使用各自的发布工作流和标签前缀；例如同一次版本更新使用 `cli-v0.3.0` 与 `mcp-v0.3.0`，建议指向同一提交。

CLI 构建工作流为每个平台附带生成 `odesk-mcp-<平台>` 安装包。源码版本不一致时，构建、MCP 打包和发布检查会报错；平台安装包还要求传入的原生包版本一致。工具版本不影响客户端版本和 Pi 扩展版本。

## 与构建和发布配合

每次发布桌面版本或补丁时，在 `apps/desktop/resources/release-notes.json` 中填写该版本面向用户的变更，每条一项。全新安装或升级后首次打开客户端时，同一个「更新内容」弹窗会展示当前版本的变更。同一版本只展示一次。更新内容随安装包提供，按界面语言展示，缺少译文时使用英文。发布流程也从同一文件生成 GitHub Release 和更新清单中的中英文摘要。

客户端版本同时控制本地 Xmake 默认值，以及 GitHub Actions 分支构建未填写 `desktop_version` 时的默认版本。已有 Xmake 配置可能保留缓存，应重新配置；显式 `--ODESK_VERSION`、Actions 的 `desktop_version` 和发布标签继续按原流程覆盖默认值。正式发布时应使标签的基础版本与客户端源码版本一致。日期和热修订后缀仍由发布流程处理，本脚本不修改既有标签格式。各端可分开构建和发布，但共用同一个源码发布版本。

修改并检查后，审阅、提交和推送源码，再按实际版本创建对应标签：桌面端使用 `v<版本>-YYYYMMDD`，CLI 使用 `cli-v<版本>`，MCP 使用 `mcp-v<版本>`。已发布版本不能用不同内容覆盖；版本修改脚本不会替你判断某个版本是否已在注册表中使用。

相关说明：[桌面构建](BUILD.md) · [CLI 发布](../apps/cli/docs/npm-distribution.md#ci-与发布) · [MCP 发布](../apps/mcp/DEVELOPMENT.md#github-actions-发布到-npm)。
