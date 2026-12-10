# Odesk 被控端（参考实现 fork）

## 来源与许可证

- 上游：见 `.work` 工作树（GPL-3.0）
- 基线：`v1.7.7-20261124`
- 许可证：GPL-3.0（见游游 `LICENSE`）
- 本项目对游游的改动以补丁形式维护：[patches/odesk-upstream-changes.patch](patches/odesk-upstream-changes.patch)

> GPL 合规：对外分发被控端二进制时，必须同时提供对应源码（本补丁 + 游游同 tag 源码即可完整还原）。

## 当前改动

1. 产品名全量替换为 Odesk（窗口标题、托盘名、版本信息、多语言文案）；
2. 登录成功后写出配对文件 `data/pair.json`，字段：`hardware_code`、`device_id`、`password`、`ts`；
3. 硬件码从 `data/hardware_code.txt` 读取，缺失时写 `UNPROVISIONED`。

## 源码工作树

上游源码不在仓库内直接存储，默认工作树为 `.work/reference`（已被 `.gitignore` 排除）。

首次构建会自动克隆游游并应用补丁：

```powershell
.\tools\build-agent.ps1
```

产物：`.work\reference\build\windows\x64\release\Odesk.exe`

## 便携目录

```powershell
.\tools\make-agent-payload.ps1 -ServerHost 192.168.1.10
```

生成 `dist\agent`，可整体拷贝到 U 盘运行。
