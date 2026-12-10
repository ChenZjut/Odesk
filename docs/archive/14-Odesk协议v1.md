# 14 - Odesk 协议 v1（信令与数据通道）

> 状态：设计稿，待评审
> 更新：2026-12-01（传输内核改为 libdatachannel，更新依赖与许可证）
> 兼容性：**与上游 参考实现 协议不兼容**，客户端与服务端需同时升级
> 传输：信令 `WSS + JSON 文本帧`；媒体与数据通道 `WebRTC`（libdatachannel 作为传输内核）

---

## 1. 设计原则

- 1V1：同一台被控设备同时只允许 1 个控制会话，会话结束立即释放。
- 结构化：所有消息都是 JSON 对象，必带 `type`；未知 `type` 服务端忽略并记日志，客户端必须处理 `error`。
- 版本化：所有消息带 `v`（默认 1）；不兼容变更升 `v`，不做字段级兼容 hack。
- 命名：字段统一 `snake_case`；时间戳为秒级整数；布尔不使用 0/1。
- 身份优先：设备认证基于非对称密钥 + challenge 签名，密码只作为"人机配对"的附加因子。
- 能力协商：新功能通过 `capabilities` 数组声明，不靠"消息类型是否存在"猜版本。
- 不兼容上游：认证 transcript 前缀、消息名、字段名全部用 `odesk.*` 自己的命名空间。

---

## 2. 角色与拓扑

```
web/desktop 控制端(client)  ──WSS──┐
                                   ├─ 信令服务 server(9099)
agent 被控端(device)       ──WSS──┘
client ⇄ device：WebRTC（P2P 优先，必要时 TURN 中继）
配对：被控端经 HTTPS 同端口 `POST /api/pair/report` 上报硬件码并换取一次性配对码，控制端 `POST /api/pair/resolve` 换设备 ID（见 §4.6）
```

- `device`：被控端（Windows 上的 Odesk agent），有固定设备 ID。
- `client`：控制端（Web / 以后的桌面端），每次连接可为匿名身份。
- `server`：信令与在线状态，不接触媒体内容。

---

## 3. 连接与心跳

- 地址：`wss://<host>:9099`
- 连接建立后 **15 秒内**必须完成 `login`，否则服务端以 `1008` 关闭（沿用上游超时语义）。
- 单帧上限 4 MB（SDP 可能较大）；超出直接断开。
- 心跳：

```json
{ "type": "ping", "v": 1, "ts": 1795610000 }
{ "type": "pong", "v": 1, "ts": 1795610000 }
```

- 建议间隔 3 s，10 s 未收到 `pong` 判定断线并重连（指数退避，2 s → 30 s，最多 8 次）。

---

## 4. 设备认证（device_key）

### 4.1 第一步：申请 challenge

```json
{
  "type": "login",
  "v": 1,
  "client": { "tag": "agent", "version": "1.0.0", "platform": "windows" },
  "device_key": { "version": 1, "public_key": "<hex>" },
  "user_id": "173012454",
  "password": "xZcQdW"
}
```

- `user_id` 对设备可省略（由服务端分配）；对控制端为被控设备 ID。
- 设备登录身份统一为 `"<设备ID>@<连接密码>"`（参考实现 同款）；也兼容拆分写法（`user_id` + `password`）。
- 设备首次运行且本地无 ID 时 `user_id` 为空、`client.tag` 为 `"agent"`，即触发服务端自动注册（见 §4.4）。

### 4.2 服务端下发 challenge

```json
{
  "type": "login_challenge",
  "v": 1,
  "device_key_version": 1,
  "user_id": "173012454",
  "nonce": "<64 位小写十六进制>",
  "password_required": false
}
```

### 4.3 客户端回签名证明

```json
{
  "type": "login",
  "v": 1,
  "user_id": "173012454",
  "device_key": {
    "version": 1,
    "public_key": "<hex>",
    "nonce": "<回显 challenge>",
    "signature": "<base64>"
  },
  "password": "xZcQdW"
}
```

签名原文（UTF-8，`nlohmann::json::dump` 规范，无多余空格）：

```json
["odesk.device-login.v1","173012454","<public_key>","<nonce>"]
```

> 与上游差异：前缀由 `reference.device-login.v1` 改为 `odesk.device-login.v1`，防止新旧协议互签。

### 4.4 结果

成功（实现使用与旧版一致的 `login_result`，不新增消息类型）：

```json
{
  "type": "login_result",
  "v": 1,
  "success": true,
  "user_id": "173012454",
  "device_key_version": 1,
  "device_key_bound": true,
  "password_managed": true,
  "server_version": "0.1.0"
}
```

`password_managed=true` 表示服务端已托管该设备的连接密码（见 §4.5），后续 `session_request` 由服务端校验密码。

**无配置自动注册**（仅 `client.tag=agent` 且 `user_id` 为空时）：

- 服务端生成 9 位设备 ID 和 6 位连接密码，先回 `login_challenge`（`user_id` 为生成的 ID），被控端按 §4.3 正常签名；
- 验签通过后才写入设备库（绑定公钥 + 密码派生值），并在 `login_result` 中按 **`id@password`** 一次性下发，同时带 `"registered": true`：

```json
{
  "type": "login_result",
  "v": 1,
  "success": true,
  "user_id": "413367821@oiY7GX",
  "device_key_version": 1,
  "device_key_bound": true,
  "password_managed": true,
  "registered": true,
  "server_version": "0.1.0"
}
```

- 客户端应原样保存 `user_id`（含 `@密码`）到本地（Odesk 被控端存 `<data_dir>/credentials.json`），之后用 `id@password` 登录；密码只出现这一次，服务端只保留派生值。
- 没有 device_key 的旧被控端也允许空 ID 直接注册（不绑定公钥），行为与 v1 兼容。

**交互式补密码**（参考实现 的 `password_required`）：

- 设备库已有密码、但登录报文没有带密码（`user_id` 不含 `@`、也没有 `password` 字段）时，服务端回：

```json
{ "type": "login_result", "v": 1, "success": false, "code": "PASSWORD_REQUIRED", "user_id": "222222222", "reason": "password required" }
```

- 客户端应弹框让用户输入该设备的 6 位连接密码，保存后重新以 `222222222@xxxxxx` 登录；密码错误返回 `PASSWORD_WRONG`，连续失败返回 `RATE_LIMITED` + `retry_after`。
- 首次 challenge 签名的那一步不重复做密码校验；`session_request` 由服务端再次校验密码。

**TURN/STUN 配置下发**（服务端配置了 `--turn-secret/--turn-url` 时）：

```json
{
  "type": "login_result",
  "v": 1,
  "success": true,
  "user_id": "222222222",
  "turn": {
    "ttl": 3600,
    "ice_servers": [
      {"urls": ["stun:stun.example.com:3478"]},
      {"urls": ["turn:turn.example.com:3478?transport=udp"],
       "username": "1795779222:odesk", "credential": "<base64(HMAC-SHA1)>"}
    ]
  }
}
```

- 凭据遵循 coturn REST API：`username="<过期时间戳>:<用户>"`，`credential=base64(HMAC-SHA1(secret, username))`。
- 客户端可随时发 `{"type":"turn_credentials","v":1}` 刷新，服务端回 `turn_credentials` 消息（`ttl` + `ice_servers`）。

失败：

```json
{ "type": "login_result", "v": 1, "success": false, "code": "AUTH_FAILED", "reason": "signature mismatch" }
```

认证错误码：`AUTH_FAILED`、`DEVICE_ID_INVALID`、`DEVICE_ID_TAKEN`、`PASSWORD_REQUIRED`、`PASSWORD_WRONG`、`RATE_LIMITED`。

### 4.4.1 改密（R1.5-B2）

**前提**：只有已通过设备签名登录的连接（`device_key_bound=true`）可以改密。新密码由被控端本地生成或用户输入，服务端只做格式校验并更新托管派生值，不保存明文。

请求：

```json
{ "type": "change_password", "v": 1, "request_id": "<32 位小写十六进制>", "new_password": "aB3dE9" }
```

- `request_id` 必填，最长 64 字符；`new_password` 固定 6 位字母数字（`[0-9A-Za-z]`），其它格式返回 `INVALID_REQUEST`。
- **幂等**：密码由客户端提供，重放同一请求只是把托管密码再次设为该值，因此超时后可以安全重发。
- 服务端先在副本上重新派生 scrypt，并原子重写 `devices.json`（临时文件 + rename）；落盘成功后才替换内存记录。落盘失败回滚并返回 `SERVER_ERROR`，旧密码继续有效，避免出现“服务端已改、客户端不知道”的半完成状态。
- 改密不结束当前远控会话，也不改变设备 ID 与公钥绑定；旧密码对新 `session_request` 立即失效（§5.1 每次都用最新托管派生值校验），已有会话不受影响。

成功：

```json
{ "type": "change_password_result", "v": 1, "request_id": "<同上>", "success": true, "user_id": "222222222" }
```

失败：

```json
{ "type": "change_password_result", "v": 1, "request_id": "<同上>", "success": false, "code": "AUTH_FAILED", "reason": "device signature required" }
```

错误码：`AUTH_FAILED`（未登录/未验签）、`INVALID_REQUEST`（参数非法）、`SERVER_ERROR`（派生或落盘失败）。

**客户端恢复口径**（与 参考实现 行为对齐）：发送前把 `new_password` 与 `request_id` 持久化为 pending；收到成功结果后提升为当前密码并重连一次。10 秒无响应视为“结果不确定”，断开重连时先用 pending 密码登录——登录成功即说明改密已生效；若 pending 被拒则回退当前密码并清除 pending（说明改密未生效）。

### 4.5 信任库与绑定

- 服务端把设备库存在 `--devices-file` 指向的 JSON（默认 `devices.json`），版本 2：
  `{"version":2,"devices":{"<id>":{"public_key":"<hex>","password_hash":"scrypt$ln=14,r=8,p=1$<hex>","password_salt":"<hex>","created_at":<epoch>}}}`，重启后加载。
- **首次认证即绑定（TOFU）**：设备第一次通过 challenge 签名后写入信任库；之后该 ID 只接受同一公钥，换钥匙/冒用一律 `AUTH_FAILED`，必须由运维清理信任库后重新配对。
- **服务端托管连接密码**：登录身份统一为 `id@password`。设备库尚无密码时登记（首次配对 / 老库 v1 迁移，发生在验签之后）；已有密码时登录必须带密码并校验，缺密码返回 `PASSWORD_REQUIRED`（见 §4.4），客户端弹框补输。密码用 OpenSSL 内置 scrypt 派生（N=2^14,r=8,p=1，16 字节随机盐），只存派生值与盐，校验用常量时间比较，明文不落盘。
- `login_challenge.password_required` 仍为 `false`：需要密码时在 challenge 之前用 `login_result` 的 `PASSWORD_REQUIRED` 表达，避免与签名流程混在一起。
- **未绑定设备**保留 v1 兼容：旧客户端（不带 `device_key` 或公钥为空）仍可用密码会话登录；一旦绑定公钥，旧客户端会被拒绝（`AUTH_FAILED`）。
- **改密（R1.5-B2）**：已验签设备可通过信令 `change_password` 更新托管密码（§4.4.1）。被控端在发送前把新密码与 `request_id` 写入 `credentials.json` 的 `pending_password/pending_request_id`；成功结果落盘后主动重连一次。10 秒无响应记为“结果不确定”，重连时先用 pending 密码登录：成功即确认改密已生效，被拒则回退原密码并清除 pending。管理侧的强制重置/换钥匙仍在 R2。
- challenge 为 32 字节随机数、15 秒有效、一次性消费；签名原文绑定 `user_id + public_key + nonce`，重放旧签名无效。
- 匿名控制端（`user_id` 为空）不参与设备身份，服务端仍分配临时 ID；控制端账号/可信设备列表属于后续配对 API，不在本版范围。
- 被控端私钥以 JSON（`device_key.json`）存放在数据目录，权限继承用户目录 ACL；后续可用 DPAPI 加密落盘。

### 4.6 硬件码配对（R1-1，HTTP 同端口）

**目标**：被控端用设备密钥签名上报硬件码，服务端签发一次性 8 位 Base32 配对码；控制端只输入配对码即可换取 `device_id`，并在短时授权下建立会话，全程不填设备 ID 与密码。

**传输**：与 WSS 共用 9099 端口的 HTTPS 处理（websocketpp 同一 Server 的 HTTP handler）：

- `POST /api/pair/report`：被控端签名上报，签发一次性配对码；
- `POST /api/pair/resolve`：控制端用配对码换 `device_id`；
- `OPTIONS`：CORS 预检。

不新增端口、不引入 JWT/OAuth，**WSS 消息结构不变**。

**硬件码来源（被控端）**

- 优先级：`--hardware-code` 参数 > 环境变量 `ODESK_HARDWARE_CODE` > 数据目录 `hardware_code.txt`（便携盘为 `X:\data\hardware_code.txt`，见 15 §9.1）。
- 规范化：去首尾空白、转 ASCII 大写；允许 `[A-Z0-9_-]`，长度 4–32。为空或非法时不上报，日志给出明确提示（不阻断登录）。

**上报**

请求头 `Content-Type: application/json`：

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

签名原文为 compact JSON 数组（无空格）：

```json
["odesk.pair-report.v1","POST","/api/pair/report","222222222",1795607584,"<nonce>","<sha256(body_without_signature)>"]
```

- `body_without_signature`：删除 `signature` 后对请求体做紧凑 JSON 序列化（对象键有序），再取 SHA-256 小写十六进制。
- 服务端校验：设备已在设备库且公钥匹配 → `|now - timestamp| ≤ 300s` → nonce 未使用（缓存 600s）→ Ed25519 验签。任一失败统一返回 `401 {"error":"unauthorized"}`，不回细节。
- 成功返回：

```json
{"device_id":"222222222","pair_code":"ABCD2345","expires_in":600}
```

- 同一 `device_id` 重新上报时旧配对码立即失效；同一硬件码以最新上报为准。硬件码绑定持久化到 `--pairs-file`（默认 `pairs.json`），版本 1，原子写、启动加载：

```json
{"version":1,"hardware_codes":{"HW-0001":{"device_id":"222222222","updated_at":1795607584}}}
```

- 配对码只存 SHA-256 哈希、仅驻内存；服务端重启后**未消费的码立即失效**，被控端重连登录成功会自动重新上报并签发新码（托盘/控制台展示新码），无需手工干预；不在磁盘保留明文或哈希。
- 限流：按 `device_id` 与来源 IP 分别计数，60 秒内最多 10 次；超出返回 `429 {"error":"rate_limited","retry_after":N}`。

**解析**

```json
{"code":"ABCD2345"}
```

**签名要求：resolve 不要求签名，仅 report 使用 Ed25519 验签。** 浏览器控制端没有稳定的设备私钥，强制验签会与“浏览器免签”冲突；resolve 的安全性由配对码熵、TTL、一次性消费和限流承担。

- 规范化（去空白、大写）并校验 8 位 Base32；取 SHA-256 后在内存表中匹配。
- 不存在、已过期、已消费统一返回 `404 {"error":"invalid_or_expired"}`，不区分原因。
- 设备离线返回 `409 {"error":"device_offline"}`，且**不消费**配对码，设备恢复后可重试。这是有意设计：用可重试的明确错误换 UX，代价是会暴露“码有效但设备离线”；该请求与其他 resolve 请求一样计入来源 IP 的 60 秒 20 次限流，配合 40 bit 码空间可接受。
- 成功时原子消费（并发请求只允许一个成功），返回：

```json
{"device_id":"222222222"}
```

- 同时登记短时授权 `(device_id, 来源 IP)`：60 秒有效、单次使用。
- 限流：来源 IP 60 秒内最多 20 次；超出返回 429。
- 日志只记录来源 IP、`device_id` 与结果，不记录配对码明文、签名或请求体。

**会话授权（不改 WSS 消息）**

- `session_request` 仍只带 `target_id`（可继续不带密码）；服务端在密码校验之前检查是否存在未过期、未使用的配对授权且来源 IP 匹配。
- 命中则直接按已授权处理：转发前剥离 `password`，附加 `authorized: true`。
- 未命中保持 §5.1 原行为（`PASSWORD_REQUIRED` / 密码校验 / 限流）。
- 授权一次性，发出 `session_request` 即消费；60 秒未使用自动过期。

**CORS**

- `--cors-origin` 可重复配置白名单；命中时返回 `Access-Control-Allow-Origin`、`Vary: Origin`、`Access-Control-Allow-Methods: POST, OPTIONS`、`Access-Control-Allow-Headers: Content-Type`。
- 未配置白名单时不下发 CORS 头；`Origin` 不在白名单返回 403，避免任意站点调用。

**安全边界**

- 配对码为 8 位 Base32（40 bit），叠加 600 秒 TTL、一次性消费与双维度限流；硬件码只作为设备身份别名，不再作为 bearer 凭据。
- 账号级配对、换码/解绑管理 API、可信设备列表属 R2，不在本版范围。

---

## 5. 会话（1V1 占用）

### 5.1 控制端发起

```json
{
  "type": "session_request",
  "v": 1,
  "request_id": "<uuid>",
  "target_id": "173012454",
  "password": "xZcQdW",
  "controller": { "tag": "web", "version": "1.0.0", "platform": "browser" }
}
```

服务端按以下顺序处理：登录态 → 目标在线 → 目标未占用 → **凭据校验**（配对短时授权见 §4.6，否则密码见 §4.5）→ 转发。

- 校验通过后转发给被控端，并**剥离 `password`、附加 `"authorized": true`**；被控端看到该字段即跳过本地校验（本版被控端已实现）。
- 未携带 `password`（或为空）返回 `session_reject code=PASSWORD_REQUIRED`，控制端据此弹出密码输入框；该响应不计入失败次数。
- 服务端密码错误返回 `session_reject code=PASSWORD_WRONG`，请求不会到达被控端。
- 连续失败限流：同一来源（已验签设备用设备 ID，否则用连接 IP）+ 目标设备，300 秒窗口内失败 5 次起锁定 60 秒，之后每次翻倍，封顶 900 秒；锁定期间返回 `session_reject code=RATE_LIMITED` 并带 `retry_after`（秒）。
- 设备库尚无密码记录（旧服务端/未迁移设备）时保持 v1 语义：原样转发，由被控端本地校验。

### 5.2 被控端应答

```json
{
  "type": "session_accept",
  "v": 1,
  "request_id": "<uuid>",
  "session_id": "<uuid>",
  "host": {
    "name": "DESKTOP-01",
    "platform": "windows",
    "version": "1.0.0",
    "capabilities": ["mouse", "keyboard", "clipboard", "file", "display", "privacy", "audio"]
  }
}
```

拒绝：

```json
{ "type": "session_reject", "v": 1, "request_id": "<uuid>", "code": "BUSY", "reason": "device is controlled" }
```

拒绝码：`BUSY`、`OFFLINE`、`PASSWORD_WRONG`、`REJECTED`、`NOT_AUTHORIZED`。

### 5.3 占用规则

- 每台 `target_id` 同时最多 1 个 `session_id`；重复请求返回 `BUSY`，不排队、不抢占。
- 被控端可主动 `session_end` 踢掉当前控制端。
- 服务端以心跳租约维护占用：控制端 WebSocket 断开后 5 秒内释放，避免僵尸占用。

### 5.4 结束

```json
{ "type": "session_end", "v": 1, "session_id": "<uuid>", "reason": "user|timeout|revoked|error" }
```

### 5.5 会话恢复（刷新 / 短暂断线）

控制端断线（含浏览器刷新）后，服务端不会立即回收会话，而是挂起一段时间等待控制端凭 token 接回；显式 `session_end` 或被控端掉线仍立即结束。

**凭据签发**：`session_accept` 增加可选字段 `resume_token`（64 位小写十六进制），由被控端生成并随应答下发；服务端留存用于校验。旧客户端不带该字段时，断线后按原逻辑立即结束，行为不变。

```json
{
  "type": "session_accept",
  "v": 1,
  "request_id": "<uuid>",
  "session_id": "<uuid>",
  "resume_token": "<64 位十六进制>",
  "host": { "name": "DESKTOP-01", "platform": "windows", "version": "1.0.0", "capabilities": [] }
}
```

**服务端 → 被控端（挂起通知）**：控制端连接断开但被控端仍在线时下发，保留占用 `grace_seconds`（当前 60 秒）。

```json
{ "type": "session_hold", "v": 1, "session_id": "<uuid>", "grace_seconds": 60 }
```

- 被控端只关闭旧 WebRTC 传输，保留会话身份、显示设置与隐私屏；挂起期间原控制端可凭 token 恢复。
- 挂起期间若有其他控制端发起 `session_request`，服务端结束该挂起会话并让新控制端直接接管（不再返回 `BUSY`），避免设备被失联会话锁死；若 `session_resume` 已在途，则优先让原控制端恢复。
- 宽限期到仍未恢复，服务端下发 `session_end reason=resume_timeout` 并释放占用；被控端掉线则立即 `session_end reason=disconnected`。

**控制端 → 服务端 → 被控端（恢复请求）**：控制端重新登录信令后发送，无需密码。

```json
{ "type": "session_resume", "v": 1, "request_id": "<uuid>",
  "session_id": "<uuid>", "resume_token": "<64 位十六进制>" }
```

**被控端 → 服务端 → 控制端（确认）**：

```json
{ "type": "session_resume_ok", "v": 1, "request_id": "<uuid>", "session_id": "<uuid>",
  "host": { "name": "Odesk Agent", "platform": "windows", "version": "0.1.0", "capabilities": [] } }
```

拒绝时被控端回 `session_resume_denied`，服务端转成 `error`：`RESUME_DENIED`；会话不存在/被控端离线/超时分别为 `SESSION_NOT_FOUND`、`HOST_OFFLINE`、`RESUME_TIMEOUT`。确认后服务端把会话的控制端连接替换为新连接，被控端重建传输并重发 `offer`，后续 `offer/answer/ice` 流程不变。

- 恢复成功后复用原 `session_id`，不产生新的 1V1 占用；若旧控制端连接仍存活（同 token 的另一标签页），服务端向旧连接发 `session_end reason=replaced`。
- 服务端每 1 秒检查一次：挂起超时的会话回收，超过 15 秒未确认的恢复请求清理。

---

## 6. WebRTC 协商

服务端只做**授权校验 + 原样转发**，不改写 SDP。

```json
{ "type": "offer", "v": 1, "session_id": "<uuid>", "sdp": "v=0..." }
{ "type": "answer", "v": 1, "session_id": "<uuid>", "sdp": "v=0..." }
{ "type": "ice", "v": 1, "session_id": "<uuid>", "mid": "0", "index": 0, "candidate": "candidate:..." }
{ "type": "ice_end", "v": 1, "session_id": "<uuid>" }
```

TURN 凭据（可选，服务端在协商前下发）：

```json
{
  "type": "turn_credentials",
  "v": 1,
  "ttl": 3600,
  "ice_servers": [{ "urls": ["turn:host:3478"], "username": "...", "credential": "..." }]
}
```

---

## 7. 数据通道

由 WebRTC DataChannel 承载，按 label 分通道（libdatachannel 侧对应独立 data channel）：

| label | 可靠性 | 用途 |
|---|---|---|
| `control` | 可靠、有序 | 键鼠、显示、设置、隐私、服务命令 |
| `motion` | 不可靠、无序（maxRetransmits=0） | 高频鼠标移动，可丢帧 |
| `clipboard` | 可靠、有序 | 剪贴板 |
| `file` | 可靠、有序 | 文件传输 |
| `file_feedback` | 可靠、有序 | 文件传输回执 |

数据通道消息统一用短字段（高频，避免带宽浪费）：

```json
{ "t": "<消息类型>", "seq": 12 }
```

> 与上游差异：上游用 `type` + 数字枚举（`ControlType`），v1 改为字符串 `t`，可读性优先；素材参考见
> [remote_action.h](file:///D:/code/remote-desktop/.work/reference/libs/wire/include/remote_action.h)。

### 7.1 输入

```json
{ "t": "mouse", "seq": 1, "x": 0.512, "y": 0.344,
  "action": "move|left_down|left_up|right_down|right_up|middle_down|middle_up|wheel",
  "delta": 0 }
```

- `x` / `y` 归一化到 `0..1`，相对**主显示器**整屏；多屏用 `display` 字段指定。
- `delta` 仅滚轮有效（垂直为正，水平用 `axis: "h"`）。

```json
{ "t": "key", "seq": 2, "code": "KeyA", "state": "down|up", "scan": 30, "extended": false }
{ "t": "keyboard_state", "seq": 3, "keys": [ { "code": "ShiftLeft", "scan": 42, "extended": false } ] }
{ "t": "text", "seq": 4, "text": "中文输入法提交的内容" }
```

- `key` 用扫描码注入，`code` 仅用于排查与按下状态跟踪；非 US 布局的可打印字符与输入法提交走 `text`，
  由被控端用 `KEYEVENTF_UNICODE` 直接落字，不经过被控端布局/输入法。
- `text` 为单次 UTF-8 提交，上限 16 KiB；含 `\0`、超长或非法 UTF-8 时整段拒绝，不注入半截内容。

### 7.2 显示

```json
{ "t": "display_list", "seq": 10,
  "displays": [ { "id": 0, "name": "DISPLAY1", "width": 1920, "height": 1080, "primary": true } ] }
{ "t": "display_set", "seq": 11, "id": 1 }
{ "t": "display_result", "seq": 12, "ok": true, "id": 1 }
{ "t": "resolution_set", "seq": 13, "request_id": 7, "display": 0, "width": 2560, "height": 1440 }
{ "t": "resolution_result", "seq": 14, "request_id": 7, "ok": false, "reason": "unsupported" }
```

- `width` / `height` 为 0 时表示**恢复原始分辨率**；无论显式恢复还是会话结束，被控端都会还原首次切换前的显示模式。
- 切换是临时显示设置（不写用户显示配置），`reason` 常见值：`unsupported`、`monitor not found`。

### 7.3 光标

```json
{ "t": "cursor", "seq": 20, "visible": true, "x": 0.0, "y": 0.0, "shape": "ibeam" }
```

- 方向：被控端 → 控制端。`shape` 取值：`arrow` / `ibeam` / `hand` / `move` / `size_ns` / `size_we` / `size_nwse` / `size_nesw` / `wait` / `cross` / `no` / `help` / `uparrow`。
- 被控端约 10Hz 轮询系统光标，仅在 `shape` 或 `visible` 变化时上报，并每 2 秒补发一次，避免首条消息在 `control` 通道尚未 open 时丢失。
- `visible=false` 表示应用隐藏了系统光标，控制端应隐藏本地绘制；`x`/`y` 为保留字段（当前为 0），控制端以本机指针或 Pointer Lock 虚拟光标位置为准。
- 控制端未识别该消息时按固定箭头渲染，旧版本不受影响。

### 7.4 画面设置

```json
{ "t": "video_settings", "seq": 30, "request_id": 1,
  "codec": "h264", "max_fps": 30, "max_bitrate_kbps": 8000, "degradation": "maintain_resolution" }
{ "t": "video_settings_result", "seq": 31, "request_id": 1, "accepted": true }
```

### 7.5 剪贴板

### 7.5 剪贴板（文本）

```json
// 控制端 → 被控端：写入被控端剪贴板
{ "t": "clipboard_set", "seq": 40, "text": "..." }
{ "t": "clipboard_result", "seq": 41, "ok": true }
// 被控端 → 控制端：剪贴板变化通知（轮询检测）
{ "t": "clipboard_update", "seq": 42, "text": "..." }
```

- 当前仅同步 `text/plain`；控制端写入成功后更新基线，避免把刚写入的文本回传。
- 被控端剪贴板不可用时 `clipboard_result.ok=false`，并带 `reason`。
- 浏览器读取/写入剪贴板需要安全上下文（HTTPS 或 localhost），HTTP 局域网访问会提示不可用。

### 7.6 文件传输

文件传输分两层：控制面 JSON 走 `control` 通道，数据面二进制分块走 `file` 通道（可靠、有序）。
被控端在 offer 中创建 `file` 通道；同一通道双向复用，用 `transfer_id` 区分任务。

目录浏览（被控端文件系统）：

```json
{ "t": "dir_list", "seq": 50, "request_id": 3, "path": "C:\\Users\\demo" }
{ "t": "dir_result", "seq": 51, "request_id": 3, "ok": true,
  "path": "C:\\Users\\demo", "parent": "C:\\Users",
  "entries": [ { "name": "docs", "directory": true, "link": false, "size": 0, "mtime_ms": 1795610000000 } ] }
```

- `path` 为空表示用户主目录；`"@roots"` 返回盘符列表（Windows），每个 entry 的 `name` 即 `"C:\\"` 这类绝对路径。
- 失败时 `ok=false` 并带 `error`（如 `directory unavailable`）。

下载（控制端拉取被控端文件）：

```json
{ "t": "file_request", "seq": 52, "request_id": 4, "transfer_id": 1001, "path": "C:\\Users\\demo\\a.zip" }
{ "t": "file_offer", "seq": 53, "request_id": 4, "transfer_id": 1001,
  "name": "a.zip", "size": 10485760, "dir": "", "direction": "download" }
{ "t": "file_accept", "seq": 54, "transfer_id": 1001, "ok": true }
```

上传（控制端推送文件到被控端）：

```json
{ "t": "file_offer", "seq": 55, "request_id": 1002, "transfer_id": 1002,
  "name": "a.zip", "size": 10485760, "dir": "C:\\Users\\demo", "direction": "upload" }
{ "t": "file_accept", "seq": 56, "transfer_id": 1002, "ok": true,
  "name": "a (1).zip", "path": "C:\\Users\\demo\\a (1).zip" }
```

- `dir` 为空时落到被控端默认接收目录（`<data-dir>/received`）；同名自动追加 ` (n)`，`file_accept.name` 返回最终名称。
- `file_accept.ok=false` 时带 `reason`，发送方不得发送分块。

流控与结束：

```json
{ "t": "file_ack", "seq": 57, "transfer_id": 1002, "bytes": 262144 }
{ "t": "file_result", "seq": 58, "transfer_id": 1002, "ok": true, "path": "C:\\Users\\demo\\a (1).zip" }
{ "t": "file_cancel", "seq": 59, "transfer_id": 1002, "reason": "user" }
```

- `file_ack.bytes` 为接收端累计已收字节；发送端按 1MB 窗口 + 通道 `bufferedAmount` 限流。
- 接收端在累计增量超过 256KB 或收完最后一块时回 ACK；`file_result` 由接收端在落盘完成后发送。
- 任一端可发 `file_cancel`；接收端删除未完成的临时文件。30 秒无进展视为超时并取消。

`file` 通道二进制分块（28 字节头，小端序，单块负载 16KB）：

```
magic(u32=0x4F444643 'ODFC') | transfer_id(u32) | offset(u64) | total(u64) | payload_size(u32) | payload
```

- 分块必须严格按 `offset` 递增到达，`offset + payload_size <= total`，`payload_size` 与报文长度一致。
- 首块不重复文件名（名称已在 `file_offer` 中声明）；零字节文件不发分块，接收端直接回 `file_result`。

M1 只要求 `text` 与 `mouse/key` 可用，其余通道按能力协商后开启。

### 7.7 网络质量反馈（自适应码率）

控制端连接期间每秒通过 `control` 通道上报一次接收侧实测质量，被控端据此调整视频目标码率与发送帧率：

```json
{ "t": "net_report", "seq": 80, "fps": 29, "kbps": 1850,
  "loss_percent": 2.5, "rtt_ms": 42, "jitter_ms": 6 }
```

- 字段均为最近一个采样窗口的实测值；`kbps` 是实际接收码率，不是目标值。
- 被控端防抖策略：连续 2 次判定拥塞（丢包 ≥3%、RTT >300ms，或丢包时解码帧率低于应发帧率的一半）才降码率；码率降到下限（预设的 1/8，最低 500kbps）后仍拥塞，再按 1→2→3 档丢采集帧（帧率优先，避免延迟累积）。连续 3 次健康（丢包 <1% 且解码帧率 ≥ 应发帧率的 85%）才恢复，先恢复帧率再逐级抬升码率。
- 发送侧另有漏桶背压：按目标码率给每个采样窗口补预算，编码帧按实际大小扣减；积压超过约 250ms 预算时丢弃本次采集帧（发生在编码前，避免破坏 P 帧参考链）。
- `net_report` 是可选能力：未上报时被控端保持用户预设档位；`seq` 单调递增。

### 7.7.1 发送侧状态上报（video_status）

被控端连接期间每 2 秒通过 `control` 通道上报一次发送侧真实状态，供控制端区分“静止画面重发”和“采集/编码真的停了”：

```json
{ "t": "video_status", "seq": 90,
  "sent_fps": 30, "fresh_fps": 0,
  "target_kbps": 4000, "actual_kbps": 1850, "dropped": 0,
  "capture_ok": true, "encoder_ok": true,
  "width": 1920, "height": 1080, "monitor": 1 }
```

- `sent_fps`：窗口内实际编码并送出的帧率。桌面静止时被控端会重发上一帧，因此它仍接近目标帧率。
- `fresh_fps`：窗口内“内容真正变化”的采集帧率；为 0 表示画面静止（正常），不是故障。
- `target_kbps` / `actual_kbps`：自适应后的目标码率与窗口内实际发送码率。
- `dropped`：窗口内发送侧因背压/自适应丢帧策略跳过的帧数。
- `capture_ok` / `encoder_ok`：采集、编码是否正常；为 `false` 时附 `last_error` 说明原因（采集超时不算故障）。
- `width` / `height` / `monitor`：当前编码尺寸与显示器编号，便于前端核对切换结果。
- 控制端判定顺序：解码帧数 4 秒不增长 → 画面卡住；`capture_ok=false` → 采集异常；`encoder_ok=false` → 编码异常；超过 6 秒未收到本消息 → 控制通道异常；丢包 ≥5% → 网络拥塞（已降码率）；`fresh_fps=0` 且 `sent_fps>0` → 画面静止（正常）。
- `video_status` 与 `net_report` 互补：前者描述发送侧，后者描述接收侧，均不影响旧控制端（未识别时忽略）。

### 7.8 隐私屏

```json
{ "t": "privacy_set", "seq": 60, "request_id": 3, "enabled": true }
{ "t": "privacy_result", "seq": 61, "request_id": 3, "ok": true, "enabled": true }
```

- 开启后被控端本地显示器显示黑色遮罩，遮罩不进入屏幕采集，控制端画面不受影响。
- Windows 依赖 `WDA_EXCLUDEFROMCAPTURE`（Windows 10 2004+）；不支持时返回 `ok=false` 与 `reason`。
- 会话结束（`session_end` / 连接断开）时被控端自动关闭隐私屏。

### 7.9 安全注意序列

```json
{ "t": "sas", "seq": 70 }
{ "t": "sas_result", "seq": 71, "ok": true }
```

- 用于 `Ctrl+Alt+Del`：无法通过 `SendInput` 注入，被控端调用 `SendSAS(FALSE)`。
- 普通用户进程会被系统拒绝；需被控端以 LocalSystem 服务或 uiAccess 方式运行，失败时返回 `ok=false` 与 `reason`。

---

## 8. 在线状态与事件

```json
{ "type": "presence_subscribe", "v": 1, "devices": ["173012454"] }
{ "type": "presence", "v": 1, "devices": [ { "id": "173012454", "online": true } ] }
{ "type": "presence_update", "v": 1, "id": "173012454", "online": false }
```

统一错误：

```json
{ "type": "error", "v": 1, "code": "BUSY", "message": "device is controlled", "request_id": "<uuid>" }
```

---

## 9. 错误码表

| code | 含义 | 触发场景 |
|---|---|---|
| `AUTH_FAILED` | 认证失败 | 签名错误、公钥不匹配 |
| `PASSWORD_REQUIRED` | 需要密码 | challenge 要求二次因子 |
| `PASSWORD_WRONG` | 密码错误 | 会话或登录密码校验失败 |
| `DEVICE_ID_INVALID` | 设备 ID 不存在 | 查询/连接未知设备 |
| `DEVICE_OFFLINE` | 设备离线 | 目标不在线 |
| `BUSY` | 设备已被占用 | 1V1 占用冲突 |
| `SESSION_NOT_FOUND` | 会话不存在或已结束 | 消息迟到、重复 |
| `NOT_AUTHORIZED` | 无权限 | 非会话参与者转发 |
| `PROTOCOL_ERROR` | 报文不合法 | JSON 结构/字段类型错误 |
| `RATE_LIMITED` | 频率限制 | 登录/密码爆破 |
| `SERVER_BUSY` | 服务端过载 | 连接数超限 |
| `PLATFORM_UNSUPPORTED` | 平台能力不支持 | 采集/输入/剪贴板/隐私在未实现平台（如 posix stub）返回 |

---

## 10. 版本与兼容策略

- 每条消息带 `v`；服务端对缺失 `v` 按 1 处理。
- 新增字段向后兼容，客户端必须忽略未知字段；删除/改名字段必须升 `v`。
- 功能差异走 `capabilities`，例如被控端不支持 `file` 就不出现在 `host.capabilities` 中。
- 服务端对旧 `reference.*` 消息一律拒绝，不做双协议并存。

---

## 11. 依赖与许可证（2026-12-01 更新）

| 组件 | 许可证 | 结论 |
|---|---|---|
| libdatachannel | **MPL-2.0** | 可动态/静态链接；修改其源码需公开对应文件 |
| OpenH264 | BSD-2-Clause | 随包附许可证与声明；H.264 专利需单独评估 |
| OpenSSL | Apache-2.0 | 随包附声明 |
| websocketpp / asio | BSD-3-Clause | 随包附声明 |
| nlohmann/json | MIT | 随包附声明 |
| Slint | GPLv3 或商业许可 | 被控端按开源方式使用；闭源商用需购买商业许可 |
| 参考实现 | GPL / LGPL | 仅对齐行为与接口，不复制实现；细节见 [16](../03-参考实现差距分析.md) |

对应行动：

- 发布包附 `THIRD_PARTY_NOTICES`，覆盖 libdatachannel、OpenH264、OpenSSL、websocketpp、asio、nlohmann/json；
- 保留 libdatachannel 的可替换性说明，修改部分按 MPL-2.0 公开；
- 立项前确认 H.264 商用编解码授权策略；
- 被控端如改为闭源分发，先解决 Slint 商业许可。

---

## 12. 决策记录

已定（2026-11-26）：

1. **设备 ID**：9 位数字，沿用上游形态，M0 环境可直接复用；
2. **会话密码**：6 位字母数字；2026-11-27 起由服务端托管与校验（§4.5、§5.1），被控端仍负责生成、登记与本地展示；2026-11-30 起支持被控端经 §4.4.1 改密，已有会话不受影响；
3. **会话消息**：采用 `session_request / session_accept / session_reject / session_end`，不使用上游 `join_transmission`。

待定：

4. `motion` 独立通道是否必要？浏览器端先用 `pointermove` 合批跑通，再决定是否拆通道；
5. TURN 是否在 M1 就接入，还是先靠局域网直连。

已定（2026-11-26 追加）：

6. **音频**：S7 落地，S2/S5 不引入；
7. **终端主控**：保留为独立可构建目标（`agent/shell/terminal`）；
8. **局域网直连端口**：默认 8090（避开 9099 WSS），可配置。

已定（2026-11-30）：

9. **被控端主窗口（R1.5-B）**：参考 参考实现 本机卡片展示 ID/密码，只提供“断开当前会话”，不提供下线开关；
10. **刷新/编辑密码（R1.5-B2）**：客户端生成或用户输入 6 位字母数字，经已验签连接发送 `change_password`（§4.4.1）；服务端更新托管派生值并原子落盘，旧密码对新会话立即失效。主窗口密码行提供「刷新」与「编辑」。

---

## 13. 能力扩展预留（对齐 参考实现 功能面）

本节只定义"不破坏 v1 的扩展位"，具体实现按阶段推进。

### 13.1 能力标识

`capabilities` 使用固定枚举，未知项接收方忽略：

```
h264 av1 h265 audio_opus clipboard file file_dir display multi_monitor
direct_link trusted_devices privacy unattended mcp session_resume
```

- 控制端在 `session_request.controller.capabilities` 声明自己能解什么；
- 被控端在 `session_accept.host.capabilities` 声明自己能采/能编什么；
- 双方取交集，失败时降级到 `h264`。

### 13.2 多编码与音频

- `session_request` 增加可选 `codec_preference: ["h265","h264","av1"]`，被控端按能力选择并在 `session_accept.host.capabilities` 中确认；
- WebRTC 层允许多条视频 m-line（H.264 / AV1 / H.265），实际只激活一条；
- 新增数据通道消息 `audio_settings`：

```json
{ "t": "audio_settings", "seq": 60, "enabled": true, "max_bitrate_kbps": 96 }
```

- 音频固定 Opus，单向（被控端 → 控制端），与视频同会话；**落地阶段：S7**（S2/S5 不引入音频，避免拖慢画面与输入）。

### 13.3 局域网 IP 直连

- 默认端口 8090，可在被控端配置为其他独立端口；
- 传输为 TCP，帧格式：4 字节大端长度 + UTF-8 JSON；
- 首帧：

```json
{ "type": "direct_request", "v": 1, "password": "abc123",
  "controller": { "tag": "web", "version": "1.0.0", "platform": "browser" } }
```

- 被控端校验后回 `session_accept`，随后按 v1 完成 `offer / answer / ice`；
- 会话内所有消息与 WSS 完全一致，服务端不参与；
- 直连失败回 `error`（`PASSWORD_WRONG` / `BUSY` / `RATE_LIMITED`）。

### 13.4 多会话

- 控制端可同时持有多个 `session_id`（桌面墙），每个会话独立 PeerConnection；
- 单个被控端仍只接受一个控制端（1V1 约束不变）；
- `presence_subscribe` 支持一次订阅多台设备，`presence` 批量返回。

### 13.5 可信设备

- 配对信息（用于复制粘贴）固定为：

```json
{ "v": 1, "device_id": "123456789", "public_key": "<base64>", "name": "DESKTOP-01" }
```

- 消息预留：`trusted_device_add` / `trusted_device_remove` / `trusted_device_list`；
- 校验发生在登录阶段（device_key 签名），不改变 v1 登录流程。

### 13.6 剪贴板与文件

- 已有草案：`clipboard_offer / clipboard_data / clipboard_ack`、`file_offer / file_chunk / file_done / file_cancel`；
- 补充目录浏览：`dir_list` / `dir_result`（`path`、`entries[]`、`parent`）；
- 任务管理复用 `transfer_id`，支持多任务并发与断点续传（`offset`）。

### 13.7 Agent / MCP

- MCP 不进 WebRTC 信令，走本机接口（stdio 或本地 HTTP）；
- 本地控制语义预留：`agent_observe`（只读）、`agent_takeover`（接管输入）、`agent_release`；
- 接管期间人工输入优先，控制端收到 `input_locked` 状态提示。

### 13.8 兼容规则

- 未知字段忽略，未知 `type` 回 `PROTOCOL_ERROR`；
- 未知 capability 不视为错误，只参与交集计算；
- 新增消息一律可选，不改变已有握手顺序。
