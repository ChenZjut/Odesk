# 阿里云 ECS 测试部署与回滚

[当前排期](../ODESK-ISSUES.md) · [正式部署](../../server/docs/DEPLOYMENT.md) · [服务升级](../../server/docs/UPDATES.md)

> 本文针对 2 核、2 GB、3 Mbps 共用出口的测试环境。线上实际目录和服务方式需在切换前确认。

## 测试包与阿里云 ECS 切换

本轮使用 `ci/real-device-043`。按提交选取 Actions 产物，桌面包使用运行编号区分。测试分支不会发布正式标签、改下载站或更新线上版本清单。已测的 T01–T36 继续沿用原记录，本轮优先验证[八项回归](../ODESK-ISSUES.md#当前代码风险复核)。

| 组件 | 构建依据 | 验证边界 |
|---|---|---|
| 桌面 | [v0.4.3-84-20261225](https://github.com/ChenZjut/Odesk/actions/runs/51693543721) · `5a9b55a` | 第 83 次 Windows 编译找不到光标头文件，改成相对引用后 Windows x64、macOS ARM64、Linux amd64 / arm64 均构建成功。已核对 Windows 便携包内 VB-CABLE 与源包一致。测试包未走 Windows 签名及 macOS 公证，自动升级另需两个递增版本与受信任的更新清单 |
| 信令 | [服务端构建](https://github.com/ChenZjut/Odesk/actions/runs/51688625080) · `c5b64ad` | 部署检查、Linux amd64 / arm64 原生程序和 amd64 镜像已通过。测试镜像供手动导入，不走正式升级通道 |
| 浏览器 | [Web 构建](https://github.com/ChenZjut/Odesk/actions/runs/51688625168) · `c5b64ad` | 测试与打包已通过。上传下载限额和路径切换还需新版被控端配合 |

1. **先用现有服测桌面**。保留旧包和本机登录入口。直连与中继各测 15 分钟，记录两端版本、路由、断连时间、粘贴和输入结果。同一台 Windows 先只开一个宿主，双实例另测。
2. **确认现网与备份**。单台 3 Mbps、2 GB、2 核 ECS 在维护窗口用 `uname -m`、`docker compose ps` 或 `systemctl status odesk-server` 核对架构、部署方式和服务名。使用已有 SSH 通道传输预构建产物至站点外的暂存目录，核对 SHA-256。备份原镜像或程序、管理页、环境文件、证书、Web 与数据库。SQLite 使用在线备份或停服后备份完整目录。保留阿里云控制台连接。
3. **只切信令**。amd64 Compose 在校验 `SHA256SUMS` 后用 `docker load` 导入镜像，用临时覆盖文件指定 `odesk/odesk-server:ci-c5b64ad725886d06ea570c0dca293308c31f55fd`。沿用原项目和文件列表，检查配置后仅对 `odesk-server` 执行 `up -d --no-deps --no-build --pull never`。原生服务使用同架构程序和同提交的 [admin 页面](../../server/src/admin/web)，停服换入并恢复执行权限。ARM64 容器需另备匹配镜像。保留原有数据挂载与 Coturn。核对登录、设备号、重连、直连和 TURN 回退后再切下一层。
4. **再切 Web**。将 Web 产物解压到独立版本目录，保留原站点的代理和证书。核实实际根目录，历史路径为 `/opt/odesk/web`。切换前保留原目录，修改 Nginx 配置时先执行 `nginx -t` 再重载。检查无痕窗口的登录、首帧、剪贴板和双向文件。保持 `version.json` 和安装包目录不变。
5. **最后测共用出口**。新版发送端的 `MINIRTC_RELAY_NETWORK_BPS` 先设 `2000000`，多个宿主共用出口时信令端的 `ODESK_RELAY_POOL_BPS` 也设为 `2000000`，分别重启对应进程生效。按单路、双路、叠加下载依次采样。下载站限流独立启用，见[估算与代价](#下载站与中继共用出口)。
6. **回滚**。登录或设备号异常、持续断线、Web 无法连接时停止推进。按相反顺序撤销限流、切回旧 Web、恢复上一版镜像或程序与管理页及配置。核对旧设备可重连。只有确认数据不兼容才恢复数据库，先保留切换期间新增数据。

## 单台 3 Mbps 服务器的验证顺序

测试分支的 Odesk 桌面构建默认将进程内中继网络预算设为 2.2 Mbps，原生和 Web 共用。0.4.3 发布版没有这项共享预算。先确认选中的是 TURN 中继。客户端变量改在实际发送端，改后重启对应进程，Windows 服务宿主需核对变量是否继承。浏览器测试同时更新被控端和 Web 前端。

| 组别 | 配置 | 要验证的行为 |
|---|---|---|
| A 旧策略对照 | 桌面 `MINIRTC_RELAY_NETWORK_BPS=0`、`MINIRTC_LOW_BANDWIDTH_PIXELS=0`。服务端 `ODESK_RELAY_POOL_BPS=0` | 关闭共享预算和临时像素限制。用同一编码器、画质和文件做对照 |
| B 单宿主 | 移除 A 的客户端变量，服务端保持 0 | 一路发送上限 2.2 Mbps。第二路加入后，同进程的原生和 Web 连接各约 1.1 Mbps。关闭第二路后释放份额。切回直连时不再受中继上限约束 |
| C 多宿主 | 新版信令服务设置 `ODESK_RELAY_POOL_BPS=2200000`，确认所有会话共用一个 TURN 出口 | 两台被控电脑分别中继，每路建议上限 1.1 Mbps。两端报告同一路径只计一次。同一进程的两路仍各 1.1 Mbps。离线、直连及恢复信令后复测 |
| D 弱网 | B / C 下对屏幕共享的保分辨率模式限速 | 按 §33 测阈值上下抖动、持续低码率、暂停再恢复。检查降档后文字、关键帧和静止画面。单独关闭 `MINIRTC_LOW_BANDWIDTH_PIXELS=0` 做对照 |
| E 并发 | 组合原生文件、剪贴板文件、浏览器上传与下载、更新后台下载 | 对照 §34 的预留、排队、ACK 和取消。检查两个方向的文件校验和、控制延迟和是否有传输饥饿。另做一次直连回归 |

每组静止、滚动文字、拖动窗口、播放视频各 60 秒，再传同一 10 MiB 文件，重复 3 次。比较实际接收码率、丢包、队列、帧率、分辨率、传输耗时、服务器出网、CPU 和可用内存的中位数与 P95。查看 `Native relay share`、`Web relay share`、`Low bandwidth limit`、`Web video adaptation`、`Bulk pacer` 日志。记录切换时间，预算放宽后实际码率仍需逐步恢复。

**跨宿主配置**　[Compose](../../server/compose.yaml) 从 [环境文件](../../server/.env.example) 读取 `ODESK_RELAY_POOL_BPS`，原生部署设置在信令服务进程。仅在多台宿主共用一个出口时配置。该项默认 0，合法范围 300000～20000000 bit/s。维护周期约 5 秒，按有效会话路径分摊，优先取被控端报告，仅向协商 `relay_budget_version=1` 的相关设备发建议。客户端取本机份额与服务端建议的较小值，各信令连接的建议 15 秒未刷新分别失效，撤销只影响发送建议的连接。旧服务仍可用本机分摊。单独关闭跨宿主功能时将服务端值改回 0 并重启服务，等旧建议过期。

**预算边界**　3 Mbps 理论出口为 375,000 B/s。常规原生发包速率上限按预算的 1.2 倍计算，2.2 Mbps 对应约 2.64 Mbps。后台更新、双向流量、TURN 封装、重传、探测和其他业务仍会占用出口。服务端只下发建议，无法强制旧客户端限速，也无法区分多个独立 TURN 出口。每路建议保留至少 64 kbps，远超负载时无法保证总和。客户端网络预算接受 300000～20000000 bit/s，0 关闭，非法值回到构建默认值。

Linux 宿主可在仓库根目录运行 [relay_sample.py](../../server/tests/relay_sample.py)，把 `eth0` 换成实际出网接口。每组单独保存 CSV。脚本只读本机计数器，约 100 ms 一次，约 1 秒汇总 CPU、可用内存和发送速率。接口计数含同机其他流量，无法证明网关没有丢包，需要对照接收端。

```bash
python3 server/tests/relay_sample.py eth0 --seconds 600 > baseline.csv
```

## 下载站与中继共用出口

单台 2 核、2 GB、3 Mbps 主机可复用现有 Nginx。将 [download-zones.conf](../../server/nginx/download-zones.conf) 引入 `http`，将 [download-limits.conf](../../server/nginx/download-limits.conf) 引入下载域名现有的安装包静态 `location`。同一下载站的别名使用同一个 `server` 块。保留原有证书、文件目录、跨域及 Range 支持。版本清单、Web、信令和管理接口不套用。部署前先检查配置冲突并执行 `nginx -t`。本轮未操作服务器。

- 跨工作进程最多两笔并行，每笔 12 KiB/s，超限返回 429。另限制短请求的启动速率。站点限制在空闲时也生效，64 MiB 单包按 12 KiB/s 理论约 91 分钟。需要恢复原速时移除下载位置的限速引用并重新检查配置。
- 按原生常规发送上限估算，2.2 Mbps × 1.2 加两笔下载约 2.84 Mbps，仍有封装、探测和重传。下载和中继长期同机时建议先把客户端 `MINIRTC_RELAY_NETWORK_BPS` 和信令端 `ODESK_RELAY_POOL_BPS` 都设为 `2000000`，同一算例约 2.60 Mbps。它们是容量估算，不能保证瞬时总出网。使用 §34 和 A～E 的记录对照后再调高。
