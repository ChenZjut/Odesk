# 在管理后台升级 Odesk Server

**本地工作区**　[发布流程](../../.github/workflows/server-build.yml) 按稳定服务端标签 `server-vX.Y.Z` 生成 Linux amd64 / arm64 的原生 ZIP、裸二进制、`odesk-compose.zip`、配置和宿主机脚本。流程需配置原有 Docker Hub 发布凭据。本轮未发版。先确认 [Releases](https://github.com/ChenZjut/Odesk/releases) 中有对应附件，无合适版本时可[源码部署](DEPLOYMENT.md#build)。

[升级器](../updater/odesk-update.py) 识别正在运行的 `server-vX.Y.Z` 与旧 `vX.Y.Z`，只选择数值更高的稳定 `server-vX.Y.Z`。开发版本仍显示 `unversioned`。首次迁移要先在宿主机更新升级脚本。升级服务端进程不会替换宿主机脚本。

[后台管理指南](ADMIN.md) · [English](#english)

在「关于 → 版本升级」中点击「检查更新」，查看目标版本，输入管理员密码并确认安装。下载在服务运行期间进行。切换版本时信令会中断，浏览器重新连接后需要再次登录。新版启动后，升级程序默认在 5 分钟内通过本机 HTTPS `/stats` 重试版本校验。确认目标版本后立即完成升级，超时则进入恢复流程。回滚启动旧版后也使用 5 分钟的校验窗口。可以关闭浏览器，稍后重新登录查看结果。

Linux 原生升级按页读取 `ChenZjut/Odesk` 的 GitHub Releases，跳过草稿、预发布和桌面标签。先确认本机架构对应的 ZIP 唯一，记录包名、大小和 SHA-256，安装前重新核对，下载时流式校验。压缩包和解压的部署文件各限 128 MiB，必须包含程序、管理页、样式、脚本和图标。检查失败时不会停服。当前工作流未生成 Windows 服务端包。Coturn 独立维护。

### 标准部署

| 发布包 | 完成证书或环境配置后的启动命令 | 升级程序 |
| --- | --- | --- |
| [Docker Compose](DEPLOYMENT.md) 的 `odesk-compose.zip` | `sudo python3 install-linux.py compose` | 在宿主机注册 systemd 服务，由 Docker 使用已有镜像仓库或加速器拉取镜像 |
| [Linux 原生](NATIVE.md) ZIP | `sudo python3 install-linux.py systemd --port 9090` | 注册信令和升级两个 systemd 服务 |
| [Windows x64](WINDOWS.md) | 需要另行提供同仓库同标签的 `odesk_server-windows-x64.zip` | 下文 Windows 说明仅适用于配套包 |

Linux 安装器使用实际数据目录里的证书核实本机信令端口。Windows 的备份和事务记录位于安装目录的 `updater-state`。在后台启用管理员登录后即可检查和确认升级。

### 已有部署

首次升级前确认没有未完成的事务，在宿主机部署对应脚本并重启升级服务。已有 Linux 原生服务可沿用其信令端口。Compose 保留原有 `.env`、数据挂载和覆盖文件。直接运行 `docker compose up` 不会注册宿主机升级服务。

Compose 宿主机升级程序依次查询 Docker Engine 配置的 HTTPS 镜像加速器和 Docker Hub 中由当前 `ODESK_IMAGE` 固定的 `发布者/odesk-server` 仓库。检查更新时只读取标签和多平台镜像清单。安装前重新核对仓库、版本、平台和 SHA-256，再由 Docker 按摘要拉取镜像，并将 `.env` 中的 `ODESK_IMAGE` 固定为 `仓库:版本@sha256:摘要`。所用加速器需要支持匿名读取 Registry V2 标签和清单；版本和摘要以该仓库返回的信息为准。

## Linux 宿主机

需要 Python 3.8 或更高版本。以下命令以 root 执行。从所安装版本的 Release 下载 `odesk-update.py`，并将它放在仅宿主机管理员可修改的位置。

从目标服务端标签的 Release 下载 `odesk-update.py`，先核对该附件的 SHA-256。脚本替换完成后重启 `odesk-updater`。

```sh
install -D -m 0755 odesk-update.py /usr/local/libexec/odesk-update.py
install -d -m 0711 /var/lib/odesk-updater
install -d -m 0755 /var/lib/odesk-updater/control
```

**Docker Compose** 使用如下配置。

1. 只有旧部署缺少升级目录挂载时才将同一 Release 的 `compose.update.yaml` 放在部署目录的 `compose.yaml` 旁，在该目录的 `.env` 中设置 `COMPOSE_FILE=compose.yaml:compose.update.yaml`。若已有覆盖文件，将升级文件追加到现有文件列表。保留与运行容器一致的单行 `ODESK_IMAGE` 配置，支持已有的固定版本 tag 和升级程序写入的带摘要版本。
2. 执行 `install -d -m 0700 /var/lib/odesk-updater/control/requests`。进入部署目录执行 `docker compose config -q && docker compose up -d --no-build odesk-server`。容器读取升级状态并写入请求目录，宿主机执行 Docker 操作。
3. 使用下面的 systemd 单元。将 `/opt/odesk` 换成包含该项目 `.env` 和 `compose.yaml` 的实际目录。服务需要访问该项目所用的本地 Docker Engine。升级会保留部署覆盖文件。带有基础配置的目标镜像从 `cn.odesk.server.compose-base64` 标签提供官方 `compose.yaml`，升级程序在上游配置变化时更新原版文件。旧镜像没有这个标签，升级时使用宿主机现有配置。若基础文件也有本地修改，将自定义项移入覆盖文件，并使用目标版本的官方基础文件后重试。

**Linux 原生 systemd** 使用[原生部署指南](NATIVE.md)的路径和 `odesk-server.service`。执行以下命令，在 `/etc/odesk/server.env` 中设置 `ODESK_UPDATE_DIR=/var/lib/odesk-updater/control`，然后重启信令服务。

```sh
install -d -o root -g odesk -m 0770 /var/lib/odesk-updater/control/requests
systemctl restart odesk-server
```

将以下单元保存为 `/etc/systemd/system/odesk-updater.service`。示例是 Compose 部署。**原生部署**将 `compose --deployment /opt/odesk` 换成 `systemd`，将端口改成实际信令端口（原生默认 9090）。两种部署都需将 `203.0.113.10` 换成证书中的域名或 IP。使用受系统信任的公有 CA 时移除 `--ca-file`，自签部署填写本地根证书路径。

```ini
[Unit]
Description=Odesk admin update worker
After=network-online.target

[Service]
ExecStart=/usr/bin/python3 /usr/local/libexec/odesk-update.py compose --deployment /opt/odesk --state-dir /var/lib/odesk-updater --tls-name 203.0.113.10 --port 9099 --ca-file /var/lib/odesk/certs/signal.odesk.online_root.crt
Restart=on-failure
RestartSec=5
UMask=0022

[Install]
WantedBy=multi-user.target
```

```sh
systemctl daemon-reload
systemctl enable --now odesk-updater
systemctl status odesk-updater
```

## Windows 原生部署

安装 Python 3.8+，使用[Windows 部署指南](WINDOWS.md)的安装目录。将信令程序设置为名为 `Odesk Server` 的计划任务，操作直接启动安装目录的 `odesk_server.exe`，参数为信令端口，起始目录为安装目录。使用已有的同名任务时沿用其账号及配置。其他任务名称通过 `--task` 指定。从原先的交互式进程切换时先正常停止原进程，避免争用端口。

1. 在信令任务的持久环境中设置 `ODESK_UPDATE_DIR=C:\ProgramData\OdeskUpdater\control`，保留已有的管理员账号及其他服务变量。确认任务重新启动后能访问后台。
2. 将同一 Release 的 `odesk-update.py` 放在 `C:\ProgramData\OdeskUpdater`。用 NTFS 权限将该目录（含备份）限制为部署账号及系统管理员可访问，以与信令任务相同的部署账号运行升级程序。该账号需要读写安装目录并能停止、启动该信令任务。
3. 在该账号的 PowerShell 中运行以下命令，先验证页面能够检查版本。按实际情况替换证书名、端口、安装目录和 CA 路径。

```powershell
python.exe C:\ProgramData\OdeskUpdater\odesk-update.py windows --deployment C:\OdeskServer --state-dir C:\ProgramData\OdeskUpdater --task "Odesk Server" --tls-name 203.0.113.10 --port 9090 --ca-file C:\OdeskServer\certs\signal.odesk.online_root.crt
```

常驻时先结束前台升级程序，再创建单独的“系统启动时”升级任务。操作指向部署账号安装的 `python.exe` 完整路径，参数从上例的脚本路径开始。为两个任务设置“无论用户是否登录都要运行”，关闭任务的运行时长限制。可将升级任务的输出重定向到受限目录以便排查。

## 备份和恢复

- 每次切换前在信令停止后备份整个 `db` 目录。原生部署还备份二进制和 `admin`，Compose 备份 `.env` 和 `compose.yaml`。证书、日志和中继不参与替换。请为升级包和数据库副本预留空间。
- 下载或校验失败会保留当前运行版本。切换或启动失败时，升级程序自动恢复原配置、程序和数据库并核对旧版本。新版本已尝试启动时，备份目录下的 `post-update-db` 保存回退前的数据库。升级程序异常退出后，下次启动会读取 `transaction.json` 继续恢复。
- 私有备份位于 `--state-dir` 下的 `backup-*`。按运维策略清理已确认成功且无需追溯的旧备份。Linux 可用 `journalctl -u odesk-updater` 查看具体错误。若页面提示需人工恢复，或信令无法启动，先检查宿主机日志和备份、修复磁盘或权限问题，再重启升级程序。人工恢复时先停止升级程序与信令服务，再用同一备份恢复配置／程序和数据库，核对原版本后归档该事务记录。

<a id="english"></a>

**Workspace changes.** The [server workflow](../../.github/workflows/server-build.yml) builds Linux ZIPs with the dashboard, standalone binaries, a Compose bundle and worker scripts. Check the actual release assets before deployment. Publication requires the existing Docker Hub credentials. This workflow does not produce a Windows server ZIP.

The [worker](../updater/odesk-update.py) recognizes installed `server-vX.Y.Z` and legacy `vX.Y.Z` versions. It selects only newer stable `server-vX.Y.Z` releases. Native updates scan `ChenZjut/Odesk` releases and pin the architecture-specific ZIP name, size and SHA-256 across check and install. The ZIP and extracted deployment files each have a 128 MiB limit. Missing dashboard assets abort the installation before shutdown.

## Host updater setup

Install a release that includes the update API and its matching admin assets first. In **About → Server update**, check the latest stable release, enter the administrator password and confirm the restart. Sign in again after the service returns to see the verified result.

After the new server starts, the updater retries the local HTTPS `/stats` version check for up to 5 minutes by default. It completes the update as soon as the expected version responds and enters recovery if the check times out. The same 5-minute window applies after starting the old version during rollback.

With the bundled installers, prepare the deployment configuration and run `sudo python3 install-linux.py compose` for [Compose](DEPLOYMENT_EN.md) or `sudo python3 install-linux.py systemd --port 9090` for [native Linux](NATIVE_EN.md). Both install and enable the host updater. A plain Compose startup does not register the worker. Windows instructions require a matching server bundle.

The Compose worker queries the Docker Engine's configured HTTPS mirrors in order, then Docker Hub for the Docker Hub repository pinned in `ODESK_IMAGE` (`publisher/odesk-server`). Checks read only tags and the multi-platform manifest for the highest stable `server-vX.Y.Z` tag. Before installation the worker verifies the repository, version, platform and SHA-256 again. Docker pulls the confirmed manifest and the worker pins `ODESK_IMAGE` as `repository:tag@sha256:digest`. Mirrors must support anonymous Registry V2 tag and manifest reads. The selected registry supplies both the version and digest. Native Linux and Windows deployments use GitHub Releases.

For the initial migration, verify the published worker digest and replace the host worker separately when no transaction is pending. Restart the worker before checking for updates.

For older packages or a custom installation, use Python 3.8+ and the matching updater asset. Keep one worker per instance. The example unit above uses the documented deployment paths. Set `--tls-name` to a name or IP on the signaling certificate, `--port` to the signaling port, and `--ca-file` to the private CA if applicable. The worker verifies the local HTTPS endpoint over loopback.

- **Compose** — only if the control mounts are missing, add the release’s `compose.update.yaml` to the project’s `COMPOSE_FILE` in `.env`, pin the running official image tag, create the host control directories as shown above and recreate the signaling service. Run the worker in `compose` mode with the project directory. The worker reads the official base file from the target image’s `cn.odesk.server.compose-base64` label. Older target images use the existing deployment configuration. Keep local Compose changes in override files. If the base changed both locally and upstream, move customizations into an override and use the target release’s base file before retrying.
- **Linux systemd** — use the paths in the [native deployment guide](NATIVE_EN.md), grant the `odesk` group write access to the requests directory and set `ODESK_UPDATE_DIR=/var/lib/odesk-updater/control` in the signaling environment. Run the example unit with mode `systemd` and the native signaling port.
- **Windows** — schedule the signaling executable directly, set `ODESK_UPDATE_DIR` to the control directory in the task's persistent environment, and run the Windows command above under the same deployment account. Use a separate startup task for the Python worker and restrict the state directory to the deployment account and administrators.

The worker backs up the stopped database and prior deployment files under `--state-dir/backup-*`, verifies the new running version and restores the backup if activation fails. A restarted worker recovers the outstanding transaction. Keep backups private, provide sufficient disk space and manage retention on the host. If automatic recovery fails, inspect the worker logs and the saved transaction on the host before retrying.
