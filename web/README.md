职责：浏览器控制端（React + WebRTC + 数据通道）。

```sh
npm --prefix web run build
npm --prefix web run dev
```

版本由 `desktop/scripts/version.py` 的 `web` 组件维护（`web/package.json` 与 `web/package-lock.json`），界面版本号统一读取 `package.json`：`python3 desktop/scripts/version.py set web 0.1.0`。
