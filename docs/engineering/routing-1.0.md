# 07A · 自建服务与首次选路

[排期](plan-1.0.md#07a-status) · [本地回放](../../next/README.md#routing07a) · [04C 对照](path-1.0.md) · [用户入口](flows-1.0.md#lan) · [网络验收](../testing/acceptance-1.0.md#network)

**范围**　1.0 开发工具现在能在预登记的两台桌面设备间建立一次会话。Windows 提供本机审批和画面，Mac 可请求控制，Windows 可请求观看。Linux 可运行信令和合成回放。原生进程持有媒体、控制与本机审批。Web 仍走 [06A 站点](browser-1.0.md)及浏览器网络配置，未开放网页任意 IP 监听、代理凭据或公网 TURN 配置。0.4.x 的客户端、数据库、证书、容器和线上端口都保持原状。

## 入口和信任边界

| 动作 | 实际路径 | 失败处理 |
| --- | --- | --- |
| ID 连接 | 两端各自向[自建信令](../../next/tools/rendezvous.mjs)发起 TLS 1.3 连接。服务按设备 ID、两端公钥、角色、请求权限配对，无需公网访问被控端的监听端口 | 地址变化仍校验服务公钥。换服务、同号异机、未登记、权限不一致、重入、登录失败均终止，不能自动改走 IP |
| 手动 IP | [本地监听](../../next/tools/path.mjs)与点对点双向 TLS。地址支持 IPv4、裸 IPv6、`[IPv6]:端口` 和域名，默认 52888。域名需要本地可用的解析器，双方按实际数值地址绑定 | 不请求目录、代理、STUN 或 TURN。服务中断不撤销 IP 会话。需要完全离线时用数值地址。连接失败留在本入口 |
| 网络设置 | `both`、`id`、`ip` 控制入口。仅 IP 不读取服务或代理。仅 ID 禁用本地监听、主动 IP 和发现。可只发起 IP 连接。每接口可单设端口，UDP 可限范围 | [配置对象](../../next/tools/network.mjs)先验证后生效，旧探测结果不能覆盖新配置。批量监听失败只关闭本次新增项。设置窗口持久化和切换时的会话确认归 14A |
| 附近设备 | [按需 IPv4 组播](../../next/tools/nearby.mjs)选一个受信接口。查询和公开分别授权，公开默认关闭。TTL 1，查询窗口 850 ms，最多 32 条，响应限频且只带随机查询标识与监听端口 | 许可失效丢弃结果，退出即关闭。返回地址仅用于填表，不能登录、写信任或推断在线。未授权、组播被禁、仅 IPv6 网络均可手输地址 |

[桌面发起端](../../next/tools/connect.mjs)和服务独立校验登录范围。双方各出一个随机数，绑定服务、ID、两端身份、角色、权限、路径和本次 SDP。服务和各端只为预期范围签名，原生端验证三方证明。握手只得到可提交 Join 的通道。现场批准前不得开采集、发送画面或执行输入。用户取消、拒绝或撤权后不换路重试。用 04C 的局域网目录仍可复跑旧对照。

## 首次选路

1. [取双方策略交集](../../next/tools/routes.mjs)。代理或强制中继的一侧不发布直接候选。可直连时先尝试共同 IPv6，再 IPv4。优先到达本部署的接口，每族最多两对。初次登录前每次更换候选都释放旧进程和转接套接字，最多四次直连和三个中继传输。各次都在业务登录之前。
2. 无 STUN 的地址族可直接用主机候选。配置 STUN 时最多等 1250 ms 收集，普通同网仍可使用已取得的主机地址。两侧私网 IPv4 且信令出口不同时，若部署提供 IPv4 STUN，仅用映射候选，避免探测另一侧的重叠内网。复杂 NAT、多出口、IPv6 防火墙、地址变化仍需现场核实。手动地址不接受歧义数字、组播、未指定地址和带区域号的链路本地 IPv6。
3. [原生 ICE](../../next/adapters/channel/channel.cpp)检查实际选中地址和端口。普通路径允许 host、srflx，prflx 只能对应已通告的同一元组。中继要求两端均为 relay 且分配 IP 在部署清单内。默认直连等待 2500 ms，中继 4500 ms，均为交换 SDP 后的就绪等待，另计收集和信令。两端同步收到失败才试下一路径，双方同时就绪才登录。
4. 直连建不起来时才签发中继票据，依次考虑 UDP、TCP、TLS。只走双方许可且部署提供的方式。`forceRelay` 禁止直连，`allow: []` 禁用中继。配置 HTTP CONNECT 或 [SOCKS5](https://www.rfc-editor.org/rfc/rfc1928) 后，信令和中继流都经过代理，不经本机解析目标域名，不另发直达 UDP。代理认证、证书或签名错误终止。TCP/TLS 适配由[端侧转接](../../next/tools/turn-link.mjs)完成，按 [TURN 帧格式](https://www.rfc-editor.org/rfc/rfc8656.html#section-12.4)处理拆包和填充，端侧积压超过 64 KiB 关闭。两端到 TURN 使用同一种传输，TURN 到对端仍是 UDP。没有实现 TCP allocation。
   代理回复可能分片抵达。每次先消耗已收到的短前缀，凑满当前字段再解析，留给 TLS 的后续字节保留在套接字中。测试覆盖首字节单独到达、字段截断、后续数据合并和真实回环分片。
5. 首次选路日志只输出尝试方式、地址族、阶段、实际候选类型与对端传输。排查时区分 `proxy-auth`、`tcp-connect`、`tls-identity`、`offline`、`identity`、`gather`、`no-mapping`、`ice`、`candidate-policy`、`relay-busy`、`no-route` 和 `authentication`。路径详情中的 connected 表示登录成功，首帧、控制就绪和首次可见反馈仍要另记。[07B](recovery-1.0.md) 在同一进程内处理会话中的换路，[07C](metering-1.0.md) 按准入、实际呈现和关闭计量。

## 双机联调

使用隔离的 1.0 实验目录。以下命令在 `next/` 下执行，`$out` 由[构建说明](../../next/README.md)给出。信令机只需 Node 22+、这些工具和输出目录内的 `web/login.mjs`。Windows 和 Mac 还需要各自构建的 `screen`。在每台设备本地分别生成一个 P-256 身份，私钥留在生成它的机器上。开发用的 [fixture](../../next/tools/fixture.mjs) 证书有效期只有一天，勿用于长期服务。

```sh
node tools/screen.mjs "$out" --prepare lab
```

Linux 信令机也使用同一条准备命令。各机用独立的 `lab` 目录，保存本机 `private.pem`、`public.crt` 和自己的 JSON 配置。通过可信渠道核对公钥指纹，只分发公有证书。

| 文件位置 | 需放入同目录的其他证书 |
| --- | --- |
| 信令端 `lab/server.json` | Windows 的 `host.crt` 和 Mac 的 `client.crt` |
| Windows `lab/host.json` | `service.crt`、`client.crt` |
| Mac `lab/client.json` | `service.crt`、`host.crt` |
| 独立手动 IP | 两台设备分别把对端公有证书存为 `peer.crt`，不需要信令端文件 |

下例中的文档地址必须改成自己的实际地址。先在隔离网络用独立端口测 ID。阿里云有公网映射时，bind 填本机实际网卡地址，STUN、TURN 和 relayIPs 按可达地址填写。双栈部署可使用 `bind` 数组和 `stun` 的 `"6"` 项。只有直连时可去掉 `turn`、`relayIPs` 和 `secretFile`。服务注册多台设备时用 `devices` 数组，每项包括 id、actor、viewOnly 和两端证书文件名主干 host、client。本轮每个 ID 预登记一对设备，单次接入。

```json
{
  "bind": "192.0.2.10", "port": 52990, "id": "001234567",
  "actor": "darwin", "viewOnly": false,
  "stun": {"4": "192.0.2.10:3478"},
  "turn": {"udp": "192.0.2.10:3478"},
  "relayIPs": ["192.0.2.10"], "secretFile": "turn.secret", "maxRelays": 1
}
```

中继按 [coturn 的临时凭据配置](https://github.com/coturn/coturn/wiki/turnserver)启用 `use-auth-secret`，用权限受限的 secretFile 存与该实例一致的随机密钥，至少 32 个字符。只在服务端读取，票据各端独立、有效 600 秒。校准系统时间。隔离配置、限额和中继端口范围，禁用无认证转发。要测流传输，在 turn 对象里分别加入实际监听的 `tcp` 和 `tls` 地址，TLS 使用证书覆盖的域名，可在两端配置 `turnCA` 文件。测试用 Node 转接夹具和 libjuice 节点不能对公网部署。

Windows 端用下例，Mac 端把 role 改成 client。设备 ID 必须是 9 位字符串，三份配置保持 actor 和 viewOnly 一致。未指定 viewOnly 默认仅看。省略 addresses 自动选择本机接口，手选时填本机数值地址列表。代理配置可用 `"proxy":{"type":"http","at":"proxy.example:8080","user":"lab","passwordFile":"proxy.pass"}`，也支持 socks5。凭据文件仅保存在本机，代理本身应位于可信网络。

```json
{
  "role": "host", "network": "both", "server": "desk.example:52990",
  "id": "001234567", "actor": "darwin", "viewOnly": false,
  "udpPorts": [40000, 46000]
}
```

```sh
node tools/route.mjs "$out" server lab/server.json
node tools/route.mjs "$out" check lab/host.json
node tools/route.mjs "$out" check lab/client.json
node tools/route.mjs "$out" connect lab/host.json
node tools/route.mjs "$out" connect lab/client.json
```

第一条在信令机持续运行。后四条分别在对应设备执行，check 只检验注册和信令。被控端先等候，90 秒内从 Mac 发起，等待 Windows 本机批准。控制端先发起只等待 8 秒。拒绝、终止和正常退出都需要重新显式发起。信令进程不接收画面。两端只开启已验证的 TURN 传输。

**先验网络时**，为三台机器各用独立实验配置，在三份 JSON 顶层都加 `"synthetic":true` 并启动实验信令。两端把最后两条命令的 `connect` 改成 `replay`。此模式只运行 `screen_test`，经过同样的身份和路径检查，传 7 帧合成图像并校验 4 次尺寸变化。配置混用时终止。输出的 setupMs 是该端发起到登录完成的毫秒数，被控端包含等候时间，不能当作首帧。可逐项验证运营商网络和自己的 TURN，无需采集桌面或注入系统输入。

手动 IP 用相同的 actor 和 viewOnly。Windows 配 `"network":"ip","listeners":[{"address":"192.0.2.20","port":52888}]`，Mac 配 `"network":"ip","destination":"192.0.2.20:52888"`。分别用 `ip-host`、`ip-client` 替换 connect。仅在已确认的受信局域网为本次联调填 `trustedAddress` 为本机 IPv4，接收端另设 `publish:true`，查询端单独执行 `find`。重换网络需重新确认。设置 UI 和 OS 网络类别联动另在 14A 实施。

## 3 Mbps、2 GB、2 核验收

- [08A 共享额度](resources-1.0.md)默认保留一对中继，可配置 0–4 对，直连不占名额。无容量返回 relay-busy。中继的两端共用一份额度。真实 ID 服务用节点本机 SQLite 记录未归还额度，多个进程需指向同一文件。旧联调回放独占隔离测试池。真实 TURN allocation 的生命周期及出口仍须在 coturn 和节点独立验证。
- 本地节点共用 2.2 Mbps 模拟出站，保留 0.8 Mbps 给协议开销、抖动、信令和系统流量。真实 coturn 还须独立配置节点限额。按 [06C](integration-1.0.md) 的逐秒测法，测 CPU、可用内存、出口、排队、丢包及首次操作反馈。扩容先核实带宽与余量，再调并发上限。
- 本地自动化覆盖数值双栈、离线 IP、域名、端口冲突、许可与取消、服务隔离、拒绝审批、代理认证、映射直连和断路回退。流式测试用本地 TCP/TLS 夹具转接真实 UDP TURN。尚未在实际 coturn、运营商 NAT、目标 ECS、Mac 实机或公网 Web 上验收。
- 真机按 N0、N1、N2、N3 分组，各做 20 次冷连接。同网必须直连。N2 先保留备用中继，核对首个有效媒体路径。N3 阻断直连后先看自动回退，再分别用 `forceRelay:true` 和 `allow:["udp"]`、`["tcp"]`、`["tls"]` 核对部署。每次只计一个用户意图。分开记录提交至首帧、首次点击至回执及可见反馈、是否弹过多次审批、换路次数和失败阶段。另取同一宽带和 VPN 条件的 0.4.x 对照，不能从本机回环推算公网直连率。

<a id="proxy-fragments"></a>

## 代理分片回归

[首轮联测](https://github.com/ChenZjut/Odesk/actions/runs/52169485075)中，Linux x64、ARM64 都在 TCP 中继通过后停留于 SOCKS5 经 TLS 的场景。可独立复现的情况是 SOCKS5 的两字节答复只到一字节时，重复等待读事件会让同一个字节持续触发回调，后续数据和超时都得不到处理。

[代理读取](../../next/tools/network.mjs)现在先取走已到的前缀，只读到目标长度，下一段握手数据留给 TLS。[单测](../../next/tests/network.mjs)覆盖缺字节、提前关闭和紧接的 TLS 数据。[回环代理](../../next/tests/streams.mjs)把首字节和其余答复分开发送。CI 对整个 07A 步骤设 5 分钟上限，超时判失败。
