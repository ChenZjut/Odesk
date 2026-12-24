职责：浏览器控制端（React + WebRTC + 数据通道）。

## 信令连接

[ConnectView](src/ConnectView.tsx) 在 HTTPS 下默认连接同源 `wss://<页面主机>/ws`。代理需要把 `/ws` 转发到信令服务并支持 WebSocket 升级。HTTP 开发页面默认连接 `ws://<主机名>:9099`。可通过 `?server=wss://<信令主机>:<端口>` 指定地址，重试优先沿用上一次提交的地址。两端应连接同一套服务，浏览器需信任服务证书。

On HTTPS pages the client uses `wss://<page-host>/ws`. Proxy WebSocket upgrades on `/ws` to the signaling service. The HTTP development default is `ws://<hostname>:9099`. A `server` query parameter can override the default. A retry reuses the previous address.

## 中继上传与路径切换

新版宿主用 `web_qos_status` 分开发送视频预算和文件额度。双向传输时每个方向最低可到 4000 bit/s。网页独立校验文件额度，异常值不延长旧额度的时效，也不影响画面统计。ICE 采样确认切换时清除旧额度及排队时间。直连恢复原窗口，中继无有效额度时保守限速。显式关闭共享预算由 `relay_budget_disabled` 表示，3 秒未刷新就重新按路径判断。

对应回归在 [remote-session.test.mjs](scripts/remote-session.test.mjs)，覆盖低码率双向额度、错误字段与状态中断期间的双向路径切换。

## 本地开发

```sh
npm --prefix web run build
npm --prefix web run dev
```

版本由 `desktop/scripts/version.py` 的 `web` 组件维护（`web/package.json` 与 `web/package-lock.json`），界面版本号统一读取 `package.json`：`python3 desktop/scripts/version.py set web 0.1.0`。
