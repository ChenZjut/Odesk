# Odesk Web 控制端

[打开 Web](https://odesk.online/) · [使用指南](../desktop/docs/USER_GUIDE.md#从浏览器连接) · [界面规范](../docs/engineering/web-design.md) · [项目首页](../README.md)

在手机、平板或电脑的浏览器里操作运行 Odesk 的远端电脑。选择「设备 ID」，填写远端的 9 位 ID 与 6 位密码。网页只提供控制端，配对码入口依赖仓库外的业务服务。

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="../desktop/docs/images/web-client-dark.png"><img src="../desktop/docs/images/web-client.png" width="760" alt="Odesk Web 连接页，设备 ID 和密码均为空" /></picture></p>

## 部署与信令连接

将构建产物 `web/dist/` 的内容部署到 HTTPS 站点根目录，保留下载服务工作线程文件和静态资源目录。信令与 TURN 的安装步骤见[服务端部署](../server/docs/DEPLOYMENT.md)。

[ConnectView](src/ConnectView.tsx) 在 HTTPS 下默认连接同源 `wss://<页面主机>/ws`。代理需要把 `/ws` 转发到信令服务并支持 WebSocket 升级。HTTP 开发页面默认连接 `ws://<主机名>:9099`。可通过 `?server=wss://<信令主机>:<端口>` 指定地址，重试优先沿用上一次提交的地址。两端应连接同一套服务，浏览器需信任服务证书。

## 中继上传与路径切换

新版宿主用 `web_qos_status` 分开发送视频预算和文件额度。双向传输时每个方向最低可到 4000 bit/s。网页独立校验文件额度，异常值不延长旧额度的时效，也不影响画面统计。ICE 采样确认切换时清除旧额度及排队时间。直连恢复原窗口，中继无有效额度时保守限速。显式关闭共享预算由 `relay_budget_disabled` 表示，3 秒未刷新就重新按路径判断。

对应回归在 [remote-session.test.mjs](scripts/remote-session.test.mjs)，覆盖低码率双向额度、错误字段与状态中断期间的双向路径切换。

## 本地开发

与 [Web CI](../.github/workflows/web-build.yml) 一致，使用 Node.js 24，在仓库根目录执行。

```sh
npm --prefix web ci
npm --prefix web test
npm --prefix web run build
npm --prefix web run dev
```

界面版本来自 [package.json](package.json)。版本管理见[版本说明](../desktop/docs/VERSIONING.md)。
