# 05 BilldDesk 参考分析（服务端 + 管理端）

> 状态：分析报告（2026-11-20）
> 参考对象：`billd-desk-server-main`（完整源码，MIT）、`billd-desk-admin-main`（只有文档与截图，无 `src/`）
> 一句话结论：**借"连接凭据 + 在线判定 + 状态可视化 + 屏幕墙"，不借"代码与架构、密码方案、多人并发、Electron 客户端"**

---

## 1. 参考范围与可信度

| 仓库 | 实际内容 | 可信度 |
|---|---|---|
| `billd-desk-server-main` | Koa 完整源码；但大量模块是直播业务（`liveRoom`/`gift`/`order`/`wallet`/`bilibili`），远程桌面部分集中在 `src/config/websocket/` + `desk_user` | 中高：能读实现，但业务混杂 |
| `billd-desk-admin-main` | 只有 README、截图、几篇 md，**没有前端源码** | 低：只能看能力与交互，无法评审实现 |
| `billd-desk-main`（客户端） | Electron 客户端，此前已单独分析 | 中 |

补充：管理端的 `性能测试.md` 是空模板（表格无数据），不能作为性能依据。

---

## 2. 服务端

### 2.1 技术栈与结构

- Koa + Sequelize(MySQL) + Redis + Socket.IO（`@socket.io/redis-adapter`）+ RabbitMQ + Joi
- 依赖容器：MySQL / Redis / SRS / coturn，`src/init/docker/*` 可从代码拉起
- Router 自动扫描 `src/router/*` 加载；中间件链 `auth → role → user`
- 工程规范：eslint/prettier、commitlint、husky、standard-version
- 环境通过 `NODE_APP_RELEASE_PROJECT_*` 注入（`package.json` scripts）

**借鉴**：错误码分层、参数校验、请求日志落库、依赖一键启动；**不借鉴**语言与框架（我们是 Python/Flask）。

### 2.2 连接模型：设备码 + 密码 + 在线 socket（最有价值）

`desk_user` 只有三个业务字段（`src/model/deskUser.model.ts`）：

| 字段 | 含义 |
|---|---|
| `uuid` | 设备码（无用户名，纯凭据） |
| `password` | 连接密码 |
| `status` | 启用/禁用 |

连接流程（`src/config/websocket/handleMsg.ts#L663`、`#L707`）：

```
被控端启动 → billdDeskJoin{uuid,password}
  → Redis deskUserUuid:<uuid> = socket_id（TTL 10s）
  → Redis deskUserSocketId:<socket> = uuid（反向索引）

主控发起 → billdDeskStartRemote{本方 uuid/密码, 被控 uuid/密码, roomId, 码率/帧率/分辨率}
  → 校验双方密码
  → 查被控 uuid 是否在线（Redis key 是否存在）
  → billdDeskStartRemoteResult{code,msg}   // 1 参数缺失 / 2 主控密码错 / 3 被控密码错 / 4 不在线
  → 通过后中继 offer / answer / candidate
```

输入事件用枚举统一定义（`src/types/websocket.ts#L299`）：`mouseMove / mouseDrag / pressButtonLeft / pressButtonRight / releaseButtonLeft / releaseButtonRight / setPosition / doubleClick / leftClick / rightClick / scrollUp / scrollDown / scrollLeft / scrollRight / keyboardType`。

**价值**：把"设备身份 + 授权 + 在线寻址 + 失败原因回执"收敛成一条消息链，前端只处理 `code`。

**映射到我们**：`rd.start` 增加设备码/临时密码字段，失败用 `rd.error{code,message}` 明确区分（当前只有字符串）。单观看者拒绝也可以复用同一套 code。

### 2.3 在线判定：Redis TTL + 过期事件

- 在线关系靠 Redis TTL（10s）维持，被控端需持续刷新
- 监听 `__keyevent@<db>__:expired`，过期即清理房间成员关系（`src/config/redis/handleRedisKeyExpired.ts`）
- 另有定时任务对账 SRS / 云直播，清理"假在线"（`src/config/schedule/liveRoomIsLive/index.ts`）

**评价**：TTL 10s 偏短，网络抖动就会误判离线；但"过期即清理 + 定时对账"双保险值得学。
**映射**：我们 04 §4.2 的 5s 心跳 / 15s 租约方向一致，补一条：**设备离线要主动通知前端**，现在只是把 `busy` 置 false，界面看不出"设备掉线"。

### 2.4 工程化细节

| 点 | 做法 | 证据 |
|---|---|---|
| 统一错误处理 | 全局中间件捕获异常，非 2xx 与异常请求写入 `log` 表（ip/ua/body/耗时/错误码） | `src/app/app.middleware.ts` |
| 参数校验 | Joi schema，`abortEarly:false`、`allowUnknown:false` | `src/app/verify.middleware.ts` |
| 权限 | `auth.middleware` / `role.middleware` / `user.middleware` 分层复用 | `src/middleware/` |
| 部署 | `docker:dev` / `docker:prod` 一条命令拉起 MySQL/Redis/SRS/RabbitMQ | `src/init/docker.ts`、`src/init/docker/*` |
| 版本 | standard-version + commitlint + husky | `package.json`、`.versionrc.js` |

### 2.5 明显不足（不要照搬）

| 问题 | 证据 | 影响 |
|---|---|---|
| 密码明文存储、明文比对 | `deskUser.service.ts#L85-L96` 直接 `where: {uuid, password}` | 库泄露即全部设备失守 |
| `billdDeskJoin` 不鉴权 | `handleMsg.ts#L663` 只要有 `roomId` 就 `socket.join` | 任何人可进任意房间 |
| WS 消息无 schema 校验、无频率限制 | `websocket/index.ts` 直接用 `data.data` | 可被构造消息刷爆 |
| "master 当 dev" | README 自述 | 破坏性更新频繁 |
| 直播业务与远程桌面强耦合 | `live_room_id` 既当直播间又当会话 id | 模型语义混乱 |

---

## 3. 管理端（只能看文档与截图）

### 3.1 官方能力清单（README）

Web 控 PC / 安卓 / Web（仅观看）、多设备互控、多屏操作、连接鉴权、自定义设备码与密码、自定义接口（WSS/API/中继）、按键组合、文件传输、开机自启、锁屏保活、屏幕墙、macOS/Windows/Android 支持、后台管理、Docker 一键部署、私有化部署。

### 3.2 从截图读到的交互（`readme_img/`）

**控制页（111.png）**
- 顶部常驻一行指标：连接率、码率 353Kbps、帧率 29.39fps、分辨率 1671×1080、延迟 10ms、丢包 0.0%
- 同行右侧：观看模式、显示鼠标、显示画质、只读、释放鼠标、红色「结束连接」
- 左侧可收起「显示设置」浮层：声音开关+音量、显示鼠标、浮窗显示、码率档位（1/10/20/30/60/120M）、帧率档位、画质档位、视频/音频 contentHint、显示更多信息
- 右侧竖排工具条：全屏、音视频、键盘、屏幕、剪贴板、文件、设置、返回
- 画面中央是连接凭据卡片：设备码 + 临时密码 + 复制 + 刷新、被控设备名

**屏幕墙（444.png）**
- 左侧导航：远程控制 / 设备列表 / 屏幕墙（管理端）/ 高级设置 / 客户端下载
- 顶部：分组筛选项（带「beta 版」「测试设备」标签）、「一行 N 个」视图大小、「刷新频率 2s」
- 网格缩略图 + 左下设备名 + 在线圆点，底部「管理设备」入口

**移动端（888.png）**
- 顶部设备码 + 状态 + 红色结束连接；左侧竖排工具条；被控信息卡；仅观看模式

### 3.3 可借鉴到我们 Web 端

| 借鉴点 | 我们的现状 | 建议 |
|---|---|---|
| 顶部/工具栏常驻关键指标 | 只有「详情」浮层 | 工具栏右侧放延迟 / 帧率 / 码率三个小指标，可点击展开详情 |
| 码率/帧率/画质档位 | 只有「流畅/标准」规划 | 用 `rd.config` 实现 3 档（2/4/8 Mbps、30/60fps），不要 120M 这种无效档位 |
| 连接凭据卡（设备码 + 临时密码 + 复制 + 刷新） | 规划的是 6 位观看码 | 改成「设备码 + 临时密码」，临时密码可刷新、可设有效期 |
| 屏幕墙 | 无 | 二期教室版：网格 + 一行 N 个 + 刷新频率 + 在线圆点；缩略图用低码率 WHEP 或定时截图 |
| 移动端控制 | 无 | 先做触屏点按映射（坐标已归一化，改造成本低），再做虚拟键盘 |
| 结束连接视觉 | 已有红色「结束会话」 | 保持高对比、常驻，不放折叠菜单 |

### 3.4 不借鉴

- 120Mbps 档位、contentHint（对"客户端硬编 + MediaMTX 中继"无意义）
- 多设备同时观看同一台（我们是 1V1，只允许接手）
- 浮窗/多屏/剪贴板/文件（阶段未到，且剪贴板在浏览器侧限制多）

---

## 4. 落地清单（对应我们的模块）

| 优先级 | 事项 | 落到哪 | 说明 |
|---|---|---|---|
| P0 | `rd.start` 增加设备码/临时密码 + `rd.error` 结果码 | `gateway/main.py`、`client/src/session.cpp` | 对应 §2.2 的连接模型 |
| P0 | 单观看者拒绝（`busy` 直接拒绝） | `gateway/main.py` | 04 §8 已确认 |
| P0 | 会话租约 + 设备离线通知前端 | `gateway/`、`backend/`、`web/` | 04 §4.2；参考 Redis 过期事件思路，Python 侧用内存表 + 心跳即可 |
| P1 | 画质 3 档 `rd.config` | 客户端 + 网关 + 前端 | 对应 §3.3 档位 |
| P1 | 工具栏常驻指标 | `web/src/pages/RemoteDialog.tsx` | 延迟/帧率/码率，复用现有 `rd.stats` |
| P2 | 设备码 + 临时密码 + 复制/刷新 | `web/`、`backend/` | 替代 02 中的 6 位观看码 |
| P2 | 屏幕墙（教室版） | `web/`、`backend/` | 只读缩略图，进入后再开 1V1 会话 |
| P3 | 文件传输、剪贴板、组合键 | 客户端 + 网关 + 前端 | 分块 + 断点续传；特殊键走 `rd.input` |

---

## 5. 明确不照搬

| 项 | 原因 |
|---|---|
| Node/Koa/Sequelize 技术栈 | 我们 Python/Flask + WSS 已跑通，重写收益低 |
| 明文密码与无鉴权 join | 安全问题，必须避免 |
| 直播域模型（`live_room`/礼物/订单/钱包） | 与 1V1 远程桌面无关，纯负担 |
| Electron 客户端 | 体积 200MB+，Windows 用 C++、macOS 用 Swift 已定 |
| 多人广播 / 多设备并发查看 | 本期 1V1，媒体仍走 MediaMTX 中继 |
| 120Mbps / contentHint 档位 | 1080p30 + 中继场景无意义 |

---

## 6. 证据索引

- 信令协议枚举：`billd-desk-server-main/src/types/websocket.ts#L27-L90`、`#L299-L342`
- 设备加入 / 发起远控：`src/config/websocket/handleMsg.ts#L663-L705`、`#L707-L800`
- 设备模型：`src/model/deskUser.model.ts`
- 在线与过期清理：`src/config/redis/handleRedisKeyExpired.ts`、`src/config/schedule/liveRoomIsLive/index.ts`
- 统一错误与日志落库：`src/app/app.middleware.ts`
- 参数校验：`src/app/verify.middleware.ts`
- 分层中间件：`src/middleware/auth.middleware.ts`、`role.middleware.ts`、`user.middleware.ts`
- 依赖容器：`src/init/docker.ts`、`src/init/docker/{Mysql,Redis,SRS,RabbitMQ}.ts`、`docker/coturn`
- 管理端能力与截图：`billd-desk-admin-main/README.md#L46-L119`、`readme_img/{111,444,888}.png`
