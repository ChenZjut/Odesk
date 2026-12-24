# Deployment and build guide

[Project overview](../README_EN.md) · [AI deployment guide](AI_DEPLOYMENT_EN.md) · [中文](DEPLOYMENT.md)

[Windows x64](WINDOWS_EN.md) · [Linux without Docker](NATIVE_EN.md) · [Run with Docker Compose](#run-services) · [ICE endpoints](#ice) · [Certificates and clients](#clients) · [Status API](#stats) · [Build](#build)

## Run services

### 1. Prepare the deployment files

Use a Linux server with **Docker Engine and the Compose plugin** installed, and confirm that `docker compose version` works. Compose uses host networking; `INTERNAL_IP` must be an address the host can bind.

For a new source deployment, use [compose.yaml](../compose.yaml) and [.env.example](../.env.example) from the same revision. Run the next command from `server/` in a directory writable only by trusted administrators.

```bash
cp .env.example .env
```

Pin `ODESK_IMAGE` to the matching image before starting, or [build it locally](#build). The [release workflow](../../.github/workflows/server-build.yml) runs for `server-v*` tags and publishes `compose.yaml` and `env.example` as individual assets. If using those assets, copy `env.example` to `.env` and keep its pinned image. Run Compose in that deployment directory.

### 2. Edit `.env`

Complete these values in a text editor and replace every example address. Public and private IPs usually differ on cloud hosts behind NAT. They can be identical when the public IP is assigned directly to the host's interface.

| Variable | Purpose / default |
| --- | --- |
| `ODESK_IMAGE` | Fixed release tag matching the deployment files |
| `EXTERNAL_IP` | Public IP used for the default TURN endpoint and generated certificate |
| `INTERNAL_IP` | Local interface IP used by Coturn for listening and relaying |
| `ODESK_SERVER_PORT` | Shared WSS / HTTPS port; Compose defaults to `9099` |
| `COTURN_PORT` | STUN / TURN port; defaults to `3478` |
| `MIN_PORT` / `MAX_PORT` | TURN media port range; defaults to `50000`–`60000` |
| `COTURN_AUTH_SECRET` | Signing secret shared by signaling and Coturn; never enter it in clients |
| `COTURN_STATELESS_NONCE_SECRET` | Separately generated, persistent nonce secret |
| `ODESK_DATA_DIR` | Host data/certificate directory; defaults to `/var/lib/odesk` |
| `ODESK_LOG_DIR` | Host application-log directory; defaults to `/var/log/odesk` |

The optional [separate admin port](ADMIN_EN.md#separate-port) binds to loopback by default and requires no public firewall rule.

Run the following twice and use the two different outputs for the two secret fields above:

```bash
openssl rand -hex 32
openssl rand -hex 32
```

Optional `COTURN_PUBLIC_HOST` advertises a separate TURN hostname/IP; an empty value uses `EXTERNAL_IP`. `COTURN_CREDENTIAL_TTL_SECONDS` defaults to `3600` seconds, with a range of `60`–`86400`. `COTURN_LOG_LEVEL` defaults to `warning`, and `COTURN_MEMORY_LIMIT` to `512m`. See the [environment example](../.env.example) for all options.

The signaling server issues temporary TURN credentials to native clients. In Web sessions only the desktop host allocates a relay. Keep shared secrets on the signaling server and Coturn.

### 3. Open ports and start

Allow these ports through the host firewall and cloud security group:

| Port | Protocol | Purpose |
| --- | --- | --- |
| `ODESK_SERVER_PORT`, default `9099` | TCP | WSS, status API, and admin dashboard |
| `COTURN_PORT`, default `3478` | TCP / UDP | STUN / TURN |
| `MIN_PORT`–`MAX_PORT`, default `50000`–`60000` | UDP | TURN media relay |

After saving `.env`, run:

```bash
sudo docker compose config -q
sudo docker compose pull
sudo docker compose up -d --no-build
```

The commands above use a published image. For a local image follow [Build from source](#build) and skip the pull. The Compose setup does not register a host updater.

Use the `compose.yaml` shipped with the image version. Compose first runs the one-shot `odesk-init` task to prepare the data and log directories, generate or reuse certificates, and check that the certificate matches the private key. Both `odesk_server` and `odesk_coturn` wait for the task to exit successfully. The signaling service creates the database on first startup. Docker no longer polls the certificate files at runtime.

Run `sudo docker compose ps -a` to check status. `Exited (0)` indicates that `odesk-init` succeeded. If initialization fails, run `sudo docker compose logs odesk-init`, fix the reported issue, and retry with `sudo docker compose up -d --no-build`. Verify the status API below and an actual client connection.

All connection examples below use the Compose default, **9099**. If you change it, update subsequent URLs and client settings as well. Running the binary directly without a port argument defaults to **9090**.

### TURN relay destinations

The default configuration denies relay traffic to the three private IPv4 ranges (`10.0.0.0/8`, `172.16.0.0/12`, and `192.168.0.0/16`), the link-local range `169.254.0.0/16`, and the Alibaba Cloud instance metadata address `100.100.100.200`. Clients on a LAN can still connect to TURN and reach public peers.

If TURN must reach a specific private device, add an entry such as `--allowed-peer-ip=192.168.50.20` to `services.coturn.command` in the deployment's `compose.yaml`. Substitute the device's address and keep the five deny rules. The explicit allow takes precedence over the matching denied range. Run `sudo docker compose config -q` to validate, then `sudo docker compose up -d --no-deps coturn` to apply. Recreating the container interrupts its active relay sessions.

With an `--external-ip=EXTERNAL_IP/INTERNAL_IP` mapping, Coturn automatically allows the mapped `INTERNAL_IP`. If that address also hosts SSH, HTTP, or other services, the host firewall can restrict Coturn traffic to that address. Allow connections to relay ports within `MIN_PORT` through `MAX_PORT` that Coturn actually owns, along with their return traffic.

<a id="ice"></a>

### Session ICE endpoints

By default, signaling advertises STUN and UDP / TCP TURN endpoints using `COTURN_PUBLIC_HOST` (or `EXTERNAL_IP`) and `COTURN_PORT`. A single-node deployment needs no extra configuration.

**Optional relay budget in the working tree.** The matching signaling service reads `ODESK_RELAY_POOL_BPS` from Compose. Leave it at `0` to disable suggestions. For multiple hosts sharing one 3 Mbps TURN egress, try `2200000` bit/s. The supported range is 300000–20000000. Only clients that negotiate `relay_budget_version=1` receive suggestions. They cannot cap package downloads or other traffic.

To add a trusted STUN endpoint on an independent public IP, set `ODESK_EXTRA_STUN_URLS='["stun:stun2.example.net:3478"]'` in `.env` with the real hostname. Clients send binding requests that expose their public address to the endpoint. Supply a JSON array of `stun:` URLs with at most eight distinct endpoints including the default. Invalid settings prevent configuration loading. TURN credentials and endpoints stay unchanged. Recreate the signaling container and start a new session. Clear the setting to restore the default.

An ICE list saved in the admin console takes precedence over deployment defaults. A complete `ODESK_ICE_SERVERS` list in `.env` replaces the default list and takes precedence over `ODESK_EXTRA_STUN_URLS`.

```dotenv
ODESK_ICE_SERVERS='[{"urls":["stun:203.0.113.10:3478"]},{"urls":["turn:203.0.113.10:3478?transport=udp","turn:203.0.113.10:3478?transport=tcp"]}]'
```

Replace the documentation IP with your own endpoint. A TURN entry uses `COTURN_AUTH_SECRET` unless it supplies its own `shared_secret`, which must match that TURN service. Keep those secrets on the server. An unset or blank variable selects the default list; `[]` explicitly advertises no STUN / TURN servers and permits host candidates only.

The current parser accepts `stun:` and `turn:` URLs. TURN supports UDP / TCP; STUN URLs do not accept a `transport` parameter. `turns:` is not supported by the current native ICE path. It allows up to 16 entries, 32 URLs overall, and 8 distinct endpoints of each STUN / TURN kind. Invalid configuration prevents startup. See [the configuration issuer](../src/ice_server_config_issuer.cpp) for validation rules.

Clients advertising `ice_config_version: 1` receive an expiring session configuration that replaces their local ICE list. Older native clients can still receive legacy TURN credentials. Configure backup endpoints here too. Recreate the signaling container after changing `.env`. Existing media paths stay in place.

Web controllers (`web-*`) receive no TURN credentials at login or refresh. Their session configuration contains only STUN URLs, including those from mixed groups. The desktop host receives the full configuration. The browser needs UDP access to the host's relay address and port even when the host uses TURN/TCP.

<a id="clients"></a>

## Certificates and client setup

### Trust your server's certificate

Default files are stored under `${ODESK_DATA_DIR}/certs/`:

| File | Purpose |
| --- | --- |
| `signal.odesk.online_root.crt` | Root certificate distributed to clients |
| `signal.odesk.online_bundle.crt` | Server certificate chain |
| `signal.odesk.online.key` | Server private key, retained on the server |

These are **filenames expected by the program**; your server does not need the `signal.odesk.online` domain. The [certificate generator](../docker/generate_certs.sh) includes only `EXTERNAL_IP` as an IP subject alternative name. Use that IP in clients. For a custom domain, supply a valid certificate chain covering that domain and its private key at the `bundle.crt` and `.key` paths listed above.

The [initialization script](../docker/init.sh) generates certificates only when all three files above are absent. If the certificate chain or key is missing, empty or mismatched, initialization stops and preserves the existing files. Image upgrades and IP changes in `.env` reuse existing certificates. A certificate issued by a system-trusted CA can omit the local root certificate.

Copy your deployment's `signal.odesk.online_root.crt` to each client and import it into the system trust store:

```powershell
# Windows: administrator PowerShell; substitute the actual file path
certutil -addstore "Root" "C:\path\to\signal.odesk.online_root.crt"
```

```bash
# Ubuntu / Debian
sudo cp /path/to/signal.odesk.online_root.crt /usr/local/share/ca-certificates/
sudo update-ca-certificates
```

```bash
# macOS
sudo security add-trusted-cert -d -r trustRoot \
  -k /Library/Keychains/System.keychain /path/to/signal.odesk.online_root.crt
```

After manually installing the root certificate profile on an iPhone or iPad, open **Settings → General → About → Certificate Trust Settings** and enable full trust for that root.

<a id="certificate-rotation"></a>

### Replace certificates issued by the old generator

The old generator issued server certificates valid for 3650 days. iOS rejects them even when the device trusts the root. Run `openssl x509 -in signal.odesk.online_bundle.crt -noout -dates` to check the server certificate's validity dates. The updated generator issues server certificates valid for 825 days. Schedule replacement before expiry.

1. On the server, run the updated script with `bash docker/generate_certs.sh <EXTERNAL_IP> <absolute-path-to-new-empty-directory>`. Substitute the actual IP and directory. Each run creates a new root and server certificate.
2. Distribute the new directory's `signal.odesk.online_root.crt` to all clients and enable trust for it. Keep the old root trusted until the switch is complete.
3. In the deployment directory, run `sudo docker compose down`. Move `${ODESK_DATA_DIR}/certs` to a backup location, put the new directory at the original `certs` path, then run `sudo docker compose up -d --no-build`.
4. Reconnect using the configured IP. Once all clients connect, remove trust for the old root. To roll back, stop the services, restore the saved certificate directory, and start the services again.

### Configure the controller and host

1. In the desktop client, open **Settings → General → Self-Hosted Config**.
2. Enter the server IP/hostname and signaling port `9099`, then confirm. The address field takes no URL scheme, path, or port. Current clients receive TURN endpoints from the server; there is no separate TURN-port field.
3. Enable **Self-Hosted Config** and click **Save** in the parent settings window. Configure both clients to use the same server.
4. After trusting the certificate, reconnect the clients and wait for a server connection. Use the host's currently displayed ID and password.

The desktop client uses the **system trust store** and has no certificate-file picker in this dialog. Recheck the device ID after switching servers. Current desktop builds enable SRTP automatically for browser interoperability.

- **Web** uses the same-origin `/ws` endpoint on HTTPS. See [browser configuration](../../web/README.md). Both endpoints must use the same signaling server.
- **Other clients** should use the same signaling host and port. Check certificate trust on each platform.

<a id="stats"></a>

## Status API

`GET /stats` and `GET /api/stats` share the WSS HTTPS port, return aggregate statistics, allow cross-origin reads, and **do not require admin login**. Check from the server with the command below. Replace the example IP and adjust the root-certificate path if you changed the data directory:

```bash
curl --fail --cacert /var/lib/odesk/certs/signal.odesk.online_root.crt \
  https://203.0.113.10:9099/stats
```

For a domain with a trusted CA certificate:

```bash
curl --fail https://your-domain.example.com:9099/stats
```

| Field | Meaning |
| --- | --- |
| `online_device_count` | Total online native devices (PC + mobile), excluding `web-*`, `cli-*` and `C-*` |
| `online_pc_client_count` | Online PC clients, including native devices that have not reported a platform |
| `online_mobile_client_count` | Online iOS / Android clients, identified by their reported platform and excluding `web-*`, `cli-*` and `C-*` |
| `online_web_client_count` | Online `web-*` clients |
| `online_cli_client_count` | Online `cli-*` controllers |
| `active_connection_count` | Active remote-control connections, counted separately for each host–guest pair |
| `online_duration_seconds` | Sum of the current online periods of online devices |

Cumulative online, controlling, and controlled durations are no longer collected or returned. Legacy database columns remain unused for compatibility; new databases omit them. Current online and remote-session durations remain available.

Durations are in seconds. Detailed admin APIs use `/api/admin/*` and require admin login; the public status API does not return device details.

<a id="build"></a>

## Build from source

CI builds on **Ubuntu 22.04, amd64 / arm64**. Install Git, a C++17 toolchain, and [Xmake](https://xmake.io/guide/quick-start.html). Xmake downloads the C++ dependencies. These Linux dependency commands match the CI baseline:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates git curl unzip build-essential

git clone https://github.com/ChenZjut/Odesk.git
cd Odesk/server
xmake f -c -m release -y
xmake b -vy odesk_server
```

Ensure `xmake --version` works before the first build. See [xmake.lua](../xmake.lua) for other platform configurations. For Windows x64, see the [build and deployment instructions](WINDOWS_EN.md). Select Debug with `xmake f -m debug`; `xmake r -d odesk_server` runs through a debugger.

Credential queue regression and legacy WSS integration tests require Python 3, `websockets>=15` and the `openssl` command:

```bash
xmake b credential_queue_test credential_server_fixture
xmake r credential_queue_test
# Substitute the fixture path for your platform, architecture and build mode.
python3 tests/credential_server_integration.py \
  --fixture build/linux/x86_64/release/credential_server_fixture --clients 2100
```

The test creates isolated certificates and databases in a temporary directory. It checks source waits beyond 15 seconds, disconnect cancellation, expiry, burst login and another burst after restart. Every login performs real Argon2id verification with no client login retry. TCP/TLS handshake concurrency is capped at 64 to avoid overflowing the local listen queue first. The burst case raises the loopback source quota; separate cases enforce source limits. Results do not imply default admission of 2100 devices behind one IP or production-machine performance.

### Build a local runtime image

The Dockerfile **packages an already compiled Linux binary**. Complete a Release build on Ubuntu 22.04 with the same architecture as the target image, then run from the `server/` directory:

```bash
# amd64; replace x86_64 with arm64 for an arm64 build
install -Dm755 build/linux/x86_64/release/odesk_server dist/odesk_server
sudo docker build -f docker/dockerfile -t odesk-server:local .
```

Copy `.env.example` to `.env` in the `server/` directory, complete the deployment settings above, and set `ODESK_IMAGE=odesk-server:local`. Then run:

```bash
sudo docker compose config -q
sudo docker compose pull coturn
sudo docker compose up -d --no-build
```

Direct binary execution requires the certificate, database, and log paths defined in [main.cpp](../src/main.cpp), including `/var/lib/odesk/certs`. `ODESK_DATA_DIR` / `ODESK_LOG_DIR` configure Compose host mounts; they do not override paths in the binary. The binary does not generate certificates.

### CI test image

With Docker Hub credentials configured, [the server workflow](../../.github/workflows/server-build.yml) can publish a multi-architecture `<DOCKERHUB_USERNAME>/odesk-server:test` image on the default branch. A successful build alone does not establish that an image was published. Use a matching, pinned tag for deployment.
