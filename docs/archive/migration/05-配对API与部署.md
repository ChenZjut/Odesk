# 18 - 配对 API 与部署（R1-1）

> 状态：已完成（2026-11-28），API 19/19、Web UI 9/9 验证通过
> 关联：[archive/14-Odesk协议v1 §4.6](../prototype/14-Odesk协议v1.md)、[03-参考实现差距分析 §4.3](../research/03-参考实现差距分析.md)

## 1. 目标与范围

被控端用设备密钥签名上报硬件码，服务端签发**一次性 8 位 Base32 配对码**；控制端只输入配对码即可连接，全程不填设备 ID 与密码。

本版只做 1V1、局域网/受控部署。账号级配对、换码/解绑、可信设备列表属 R2。

## 2. 架构

- 配对 HTTP 与 WSS 共用 9099 端口（websocketpp 同一 Server 的 HTTP handler），**不新增端口**；
- 不引入 JWT/OAuth，**WSS 消息结构不变**；
- 被控端登录成功后自动上报；硬件码绑定与一次性码分离：
  - **硬件码**：设备身份别名，持久化到 `pairs.json`；
  - **配对码**：8 位 Base32，TTL 600 秒，一次性，只存 SHA-256 哈希、仅驻内存。

```
agent ── POST /api/pair/report (Ed25519 签名) ──▶ 服务端
                                               ├─ 校验设备公钥/时间戳/nonce/签名
                                               ├─ 绑定 hardware_code -> device_id
                                               └─ 返回一次性配对码
浏览器 ── POST /api/pair/resolve {code} ───────▶ 服务端
                                               ├─ 原子消费配对码
                                               └─ 返回 device_id + 登记 (device, IP) 授权 60s
浏览器 ── WSS session_request(target_id) ──────▶ 服务端（短时授权命中，免密码）
```

## 3. API

所有请求/响应均为 `application/json; charset=utf-8`，响应带 `Cache-Control: no-store`。

### 3.1 POST /api/pair/report

请求体：

```json
{
  "device_id": "222222222",
  "hardware_code": "HW-0001",
  "public_key": "<64 位小写十六进制>",
  "timestamp": 1795607584,
  "nonce": "<32 字节随机十六进制>",
  "signature": "<base64 Ed25519>"
}
```

成功 `200`：

```json
{"device_id":"222222222","pair_code":"ABCD2345","expires_in":600}
```

| 状态码 | 场景 |
|---|---|
| 400 | JSON/字段非法、硬件码格式非法 |
| 401 | 设备不存在、公钥不匹配、时间戳超窗、nonce 重放、签名错误（统一 `{"error":"unauthorized"}`） |
| 429 | 按 `device_id` 或来源 IP 60 秒内超过 10 次，返回 `retry_after` |
| 500 | 绑定库写入失败或随机数失败 |

### 3.2 POST /api/pair/resolve

请求体：

```json
{"code":"ABCD2345"}
```

成功 `200`：

```json
{"device_id":"222222222"}
```

| 状态码 | 场景 |
|---|---|
| 400 | JSON/字段非法 |
| 404 | 不存在、已过期、已消费（统一 `{"error":"invalid_or_expired"}`，不区分原因） |
| 409 | 设备离线 `{"error":"device_offline"}`，**不消费**配对码 |
| 429 | 来源 IP 60 秒内超过 20 次，返回 `retry_after` |

resolve 免签名：**本方案只对 report 端点验签**；浏览器控制端没有设备私钥，安全性由一次性码、TTL、原子消费和限流共同保证。

### 3.3 OPTIONS

CORS 预检，返回 204 与允许的方法/头。

## 4. 签名规范（report）

签名原文为 compact JSON 数组（无空格）：

```json
["odesk.pair-report.v1","POST","/api/pair/report","222222222",1795607584,"<nonce>","<sha256(body_without_signature)>"]
```

- `body_without_signature`：删除 `signature` 后对请求体做紧凑 JSON 序列化（对象键有序），取 SHA-256 小写十六进制；
- 两端都使用 nlohmann::json 的默认有序序列化，保证字节一致；
- 时间窗 `±300s`，nonce 缓存 `600s`，一次性使用；
- 验签通过后才登记 nonce，避免未授权请求撑满缓存。

## 5. 存储与迁移

### 5.1 硬件码绑定（持久）

`--pairs-file`，默认 `pairs.json`，原子写（临时文件 + rename），启动加载：

```json
{
  "version": 1,
  "hardware_codes": {
    "HW-0001": {"device_id": "222222222", "updated_at": 1795607584}
  }
}
```

- 同一硬件码以最新上报为准；同一设备换码时删除旧绑定；
- 无历史文件时视为空库，首次上报自动创建，无需手工迁移；
- 兼容 M0 桩的 `{"pairs":{...}}` 旧结构：启动时自动读取 `device_id` 并重写为 version 1，原始文件被原子替换；
- 设备库仍是 `devices.json` v2（公钥 + scrypt 密码），本功能不改其结构。

### 5.2 一次性配对码（内存）

- 每个设备只保留一个有效码，重复上报使旧码立即失效；
- 只保存 SHA-256 哈希，不落盘；
- 服务端重启后**未消费的配对码立即失效**；被控端重连登录成功后自动重新上报，托盘/控制台展示新码，用户无需手工操作。请勿将其理解为“码丢失”故障。
- 消费、过期、授权过期与 nonce 由 1 秒维护定时器清理。

## 6. 配置

服务端（`odesk_signaling`，便携包内命名为 `OdeskServer.exe`）从 R1.5-A 起采用 **`CLI > server.ini > 默认值`**。默认读取 exe 同目录的 `server.ini`，也可用 `--config <path>` 指定；所有相对路径均以配置文件目录为基准，不以进程工作目录为基准。配置文件不存在时使用默认值，存在但无法读取或含非法值时启动失败。

便携目录与默认配置：

```text
OdeskServer.exe
start-server.cmd
server.ini
certs/                 # 自动证书
web/                   # 已构建的 Web 静态产物
data/devices.json      # 默认设备库
data/pairs.json        # 默认硬件码绑定库
logs/server.log        # 默认运行日志
```

| INI 节 / 键 | CLI | 默认值 | 说明 |
|---|---|---|---|
| `[server] port` | `--port` | `9099` | 1–65535；继续监听 `0.0.0.0` |
| `[server] certs_dir` | `--certs-dir` | `certs` | 自动证书目录 |
| `[server] cert_file` / `key_file` | `--cert` / `--key` | 空 | 必须成对指定；显式证书不自动生成，加载失败即退出 |
| `[server] web_root` | `--web-root` | `web` | 默认同端口托管；显式留空可关闭；启用时目录及 `index.html` 必须存在 |
| `[server] data_dir` | `--data-dir` | `data` | 默认设备库和配对库父目录 |
| `[server] devices_file` / `pairs_file` | `--devices-file` / `--pairs-file` | `data/devices.json` / `data/pairs.json` | 显式路径优先于 `data_dir` 派生值 |
| `[server] log_file` | `--log-file` | `logs/server.log` | 追加写入；控制台仍显示启动结果与错误 |
| `[certificate] auto_generate` | 无 | `true` | 仅在默认证书集合全部不存在时生成；残缺/损坏时失败，不静默轮换根证书 |
| `[certificate] host_names` | `--host-name` | 本机主机名 | 逗号分隔或重复 CLI；始终补充 `localhost` |
| `[certificate] ip_addresses` | `--ip` | 本机活动 IPv4 | 逗号分隔或重复 CLI；始终补充 `127.0.0.1` |
| `[certificate] valid_days` | 无 | `3650` | 1–3650 天 |
| `[pair] ttl_seconds` | `--pair-ttl` | `600` | 一次性配对码有效期，必须为正数 |
| `[cors] origins` | `--cors-origin` | 空 | 逗号分隔或重复 CLI；支持 `*`；同源请求无需配置 |
| `[ice] turn_urls` / `stun_urls` | `--turn-url` / `--stun-url` | 空 | 列表型 CLI 一旦指定即替换 INI 列表 |
| `[ice] turn_secret` / `turn_ttl` | `--turn-secret` / `--turn-ttl` | 空 / `3600` | 密钥不得写入日志；TTL 必须为正数 |

未知 INI 节/键、未知 CLI 参数、重复单值键和非法数字均明确报错。`--config` 只控制读取位置，自身不写入 INI。原有显式 CLI 参数保持可用；列表参数遵循同一覆盖优先级，不把 CLI 与 INI 静默拼接。

R1.5-A 的行为参考仅为 参考实现 Server 的“启动前检查、完整证书复用、缺失时准备”流程；配置解析、证书生成和启动代码在 Odesk 内独立实现，不复制参考工程代码。

被控端（`Odesk` / `odesk_agent`）：

| 来源 | 说明 |
|---|---|
| `--hardware-code` | 优先级最高 |
| `ODESK_HARDWARE_CODE` | 环境变量 |
| `<data_dir>/hardware_code.txt` | 便携盘为 `X:\data\hardware_code.txt`；首行有效，去 BOM/空白 |
| `config.ini` 的 `hardware_code` | 托盘壳与 CLI 均可覆盖 |

硬件码规范化：去首尾空白、转大写，允许 `[A-Z0-9_-]`，长度 4–32；为空或非法时不做上报，但登录不受影响。

## 7. 安全设计

- **码熵**：8 位 Base32 = 40 bit；叠加 600 秒 TTL、一次性消费；
- **双维度限流**：report 按设备与 IP，resolve 按 IP；429 明确返回重试时间；
- **404/409 口径**：无效/过期/已消费统一 404 防枚举；离线 409 为有意设计（码保留可重试），代价是暴露“码有效但设备离线”，因此该请求同样消耗来源 IP 的 resolve 限流额度；
- **签名边界**：只对 report 做 Ed25519 验签；resolve 免签（浏览器无稳定私钥），靠码熵/TTL/限流兜底；
- **原子消费**：单个码并发请求只允许一个成功；离线检查在消费之前；
- **短时授权**：`(device_id, 来源 IP)` 60 秒、单次；不新增 WSS 字段；
- **CORS 白名单**：精确匹配；不在白名单直接 403；
- **脱敏**：服务端日志只记录来源 IP、device_id 与结果，不记录配对码明文、签名、请求体；浏览器不存储配对码；
- **信任边界**：report 必须是已注册设备且公钥一致；resolve 的 bearer 能力由一次性码承担。

## 8. 部署

> 本节面向 Windows 本地联调；阿里云 Linux + Coturn 的正式测试部署见 [07-阿里云服务端部署](07-阿里云服务端部署.md)。

### R1.5-A 便携启动

开发机构建并打包（Web 只需有现成构建产物，脚本不自动联网安装依赖）：

```powershell
npm --prefix apps/web-client run build
& scripts/package-server.ps1
```

产物写入独立的 `dist/odesk-server/`，不覆盖 M0 的 `dist/server/`。交付整个目录，不复制其中的根私钥到控制端。

1. 用户双击 `start-server.cmd`；首次启动由服务端原生 OpenSSL 自动生成证书，无需安装 Git/OpenSSL，后续启动完整复用。
2. 按控制台提示执行一次 `certs/trust-root.cmd`（当前用户 Root，无需管理员），重启已打开的浏览器；自动准备证书不等于自动信任。
3. 浏览器打开 `https://<host>:9099`，默认使用持久设备 ID + 6 位密码连接；配对码保留为可选快速流程。
4. 默认日志为 `logs/server.log`，设备库与配对库分别为 `data/devices.json`、`data/pairs.json`；重打包不清空 `certs/`、`data/`、`logs/`。
5. 修改 `server.ini` 可调整端口、SAN、目录或关闭自动生成；运行日志和启动错误同时保留。证书集合残缺/损坏、端口占用、Web 缺失均直接失败，不静默修复。

### 自定义与联调

1. 服务端与其他 Odesk 服务一致，仅需放行 **TCP 9099**（WSS、HTTPS 与 Web 静态站同端口），无需新增防火墙规则；
2. 默认 `web_root=web`；开发时可用 `--web-root <dir>` 覆盖，显式设置空值可关闭静态托管。自定义证书用 `--cert/--key` 成对指定，显式证书不进入自动生成流程；
3. 换网段/加 IP 时，自动证书不会因配置变化自行重签；使用既有 `tools/gen-server-certs.ps1 -Reissue` 显式重签叶子证书，根证书不变，不需要重新信任；
4. 不同源调试（如 Vite 开发服务器 `http://localhost:5181`）时，启动服务端加 `--cors-origin http://localhost:5181`；同源访问不需要 CORS；
5. 便携盘目录约定：

```
X:\
├─ Odesk.exe
└─ data\
   ├─ config.ini
   ├─ hardware_code.txt   # 出厂写入，如 HW-0001
   └─ device_key.json     # 首次运行生成
```

## 9. ADR

| 决策 | 选择 | 理由 |
|---|---|---|
| 配对通道 | 同端口 HTTP | 复用现有 TLS 服务；浏览器可直接调用；不改 WSS 消息 |
| 用户凭据 | 一次性 8 位 Base32 码 | 避免持久硬件码成为长期 bearer；符合临时配对码原则 |
| resolve 签名 | 免签 | 浏览器无设备私钥；用码熵 + TTL + 限流控制风险 |
| 会话授权 | `(device, IP)` 短时单次 | 满足“不改 WSS”，且不需要回传或保存明文密码 |
| 码存储 | 仅内存 + 哈希 | 降低泄露面；重启后重新签发可接受 |
| 硬件码绑定 | 持久 JSON + 原子写 | 与设备库一致，运维简单，便于 R2 迁移 |

## 10. 测试清单（R1-1 验收）

- 签名错误 / 公钥不匹配 → 401；
- 时间戳超出 ±300s → 401；
- 同一 nonce 重放 → 401；
- 正常上报 → 200，码为 8 位 Base32；
- 重复上报 → 旧码 404，新码可用；
- 过期码（`--pair-ttl 1`）→ 404；
- 并发 resolve → 恰好一个 200，其余 404；
- 设备离线 → 409，恢复后可继续用原码；连续 409 达到 IP 限流阈值后返回 429；
- 连续请求 → 429 且 `retry_after` 合理；
- 服务端日志不含配对码/签名；
- 浏览器端配对码连接、刷新恢复、ID 密码旧流程回归。
