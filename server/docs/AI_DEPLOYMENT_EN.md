# Odesk Server AI deployment guide

[Prompt for users](../README_EN.md#ai-deployment) · [中文](AI_DEPLOYMENT.md) · [Official releases](https://github.com/ChenZjut/Odesk/releases)

**For the AI assistant** — Identify the target host and its current state before choosing a deployment path. The default goal is to install signaling and Coturn and give the user working settings for both clients. If you cannot run commands on the target, provide commands tailored to the host and mark them as unexecuted.

## 1. Identify the target and choose a deployment path

Work only on the host the user selected. Use the current connection, host details and authorized cloud settings to fill in the table. Ask for any remaining required information together. Do not assume the development machine is the target. Keep passwords, private keys and TURN secrets out of chat.

| Input | How to decide |
| --- | --- |
| Target and scope | Verify the hostname, OS, architecture, administrator access and permission to change network rules. List any cloud security group or router changes outside your access as pending. |
| Client address | `PUBLIC_IP` is the IPv4 address clients can reach. `LOCAL_IP` is the interface IPv4 address Coturn can bind. These can match when the public IP is on the interface. Behind NAT, verify the inbound mapping independently of the outbound IP. |
| Certificate | Use automatic IP certificates by default. For a domain, record `DOMAIN`, check DNS and locate the certificate chain and key on the server. Coturn still needs both IP addresses. |
| Release and dashboard | Use the requested release or the official stable release. Leave the dashboard disabled on fresh installs unless requested. |

Check for services, containers, scheduled tasks, certificates and database directories. **If you find an existing or partial install, go to [existing deployments and recovery](#existing).** For fresh installs, choose one row. Native installs need a separate TURN setup. Follow the linked platform guide and proceed directly to [verification](#verify).

| Platform | Package and entry point | Default signaling port |
| --- | --- | --- |
| Linux amd64 / arm64 with systemd, Docker Engine and Compose | Use matching `compose.yaml` and `env.example` from a server release, steps 2–4 | 9099/TCP |
| Linux without Docker | Check the [native guide](NATIVE_EN.md) against the available binary and deployment files | Check the configured port |
| Windows x64 | Check the [Windows guide](WINDOWS_EN.md) and matching build artifacts first | Check the configured port |

The [repository workflow](../../.github/workflows/server-build.yml) publishes separate Compose assets and Linux binaries on `server-v*` tags. Check availability before proceeding. If there is no matching release, use [the source build](DEPLOYMENT_EN.md#build) and its own configuration, then go to step 5.

During the `21a614d` review there were no remote `server-v*` tags. Recheck before using the release path. The desktop `latest` tag does not select a server build.

## 2. Check the Linux Compose host

Use one dedicated root Bash session on the target for all steps. Start with read-only checks. Keep command tracing off and avoid printing the full environment or rendered Compose configuration.

```bash
set +x
hostname
uname -sm
python3 --version
command -v curl sha256sum openssl ip ss
systemctl show -p LoadState odesk-server.service odesk-updater.service
docker info --format '{{.OSType}}/{{.Architecture}}'
docker compose version
docker ps -a --filter name=odesk --format '{{.Names}} {{.Image}} {{.Status}}'
ip -br -4 address
ss -lntu
for path in /opt/odesk /etc/odesk /var/lib/odesk /var/log/odesk /var/lib/odesk-updater; do
  if [[ -e "$path" || -L "$path" ]]; then printf 'Check existing path: %s\n' "$path"; fi
done
```

Confirm Python 3.8+, systemd, a working local Docker Engine and all listed tools. Check for matching containers, services, paths and port conflicts. Install missing dependencies within the user's authorization. Identify conflicts before proceeding and leave unrelated services running. Use a clean session without inherited `COMPOSE_FILE` or variables that override values in `.env`.

Compose uses host networking. Check each port at the host firewall, cloud security group and NAT gateway. Allow the sources clients need and preserve existing rules, including SSH. Keep configuration, port mappings and verification commands in sync when changing ports.

| Default inbound port | Setting | Purpose |
| --- | --- | --- |
| 9099/TCP | `ODESK_SERVER_PORT` | WSS signaling and HTTPS status |
| 3478/TCP and UDP | `COTURN_PORT` | STUN / TURN |
| 50000–60000/UDP | `MIN_PORT` through `MAX_PORT` | TURN relay. Preserve each port number across NAT. |

## 3. Download and configure a fresh instance

Set `PUBLIC_IP`, `LOCAL_IP` and, for domain certificates, `DOMAIN`. Set `TAG` to the selected stable server release (`server-vX.Y.Z`). Verify both SHA-256 digests, the pinned version and the image publisher. Stop on any mismatch.

```bash
set -euo pipefail
umask 077
: "${PUBLIC_IP:?}" "${LOCAL_IP:?}" "${TAG:?server-v tag required}"
assets=$(python3 - "$TAG" <<'PY'
import json, re, sys, urllib.request
tag = sys.argv[1]
if not re.fullmatch(r"server-v[0-9]+(?:\.[0-9]+){2}", tag):
    raise SystemExit("Expected a stable server-vX.Y.Z tag")
url = "https://api.github.com/repos/ChenZjut/Odesk/releases/tags/" + tag
with urllib.request.urlopen(url, timeout=30) as response:
    release = json.load(response)
if release["draft"] or release["prerelease"] or release["tag_name"] != tag:
    raise SystemExit("Check server release tag and status")
for name in ("compose.yaml", "env.example"):
    files = [a for a in release["assets"] if a["name"] == name]
    digest = files[0].get("digest") if len(files) == 1 else None
    if not re.fullmatch(r"sha256:[a-f0-9]{64}", digest or ""):
        raise SystemExit("Missing asset or checksum for " + name)
    print(digest[7:], name)
PY
)
mkdir -m 0700 /opt/odesk
cd /opt/odesk
for name in compose.yaml env.example; do
  curl -fsSL --retry 3 -o "$name" "https://github.com/ChenZjut/Odesk/releases/download/$TAG/$name"
done
printf '%s\n' "$assets" | sha256sum -c -
python3 - "$TAG" <<'PY'
import pathlib, re, sys
images = re.findall(r"^ODESK_IMAGE=(.*)$", pathlib.Path("env.example").read_text(), re.M)
if len(images) != 1 or not re.fullmatch(r"[a-z0-9_-]+/odesk-server:" + re.escape(sys.argv[1]), images[0]):
    raise SystemExit("Unexpected server image or version")
print("Verify image publisher before starting:", images[0])
PY
```

Use the package's `env.example`. The following block creates a new file with two independent secrets without printing them. Skip this block if `.env` exists. Never run `source .env`.

```bash
python3 - "$PUBLIC_IP" "$LOCAL_IP" <<'PY'
import ipaddress, pathlib, re, secrets, sys
values = {
    "EXTERNAL_IP": str(ipaddress.IPv4Address(sys.argv[1])),
    "INTERNAL_IP": str(ipaddress.IPv4Address(sys.argv[2])),
    "COTURN_AUTH_SECRET": secrets.token_hex(32),
    "COTURN_STATELESS_NONCE_SECRET": secrets.token_hex(32),
}
config = pathlib.Path("env.example").read_text()
for key, value in values.items():
    config, count = re.subn("^" + key + "=.*$", key + "=" + value, config, flags=re.M)
    if count != 1:
        raise SystemExit("Check env.example: " + key)
with open(".env", "x") as f:
    f.write(config)
PY
chmod 0600 .env
```

Apply the relevant options before starting the service.

- **IP certificate** — Leave `/var/lib/odesk/certs/` empty or absent. Startup generates a certificate for `EXTERNAL_IP`.
- **Domain certificate** — Install the PEM chain covering the domain at `/var/lib/odesk/certs/signal.odesk.online_bundle.crt` and the matching unencrypted PEM key at `/var/lib/odesk/certs/signal.odesk.online.key`. Set the key mode to `0600`. Document how to replace the files and restart after renewal.
- **Dashboard** — Only when requested, set both `ADMIN_USERNAME` and `ADMIN_PASSWORD` using a secret manager or restricted editor on the server. Prefer `ODESK_ADMIN_PORT=9100` and `ODESK_ADMIN_BIND=127.0.0.1` with a private access channel. Keep 9100 closed to the public. An empty admin port shares the signaling listener. See [separate admin port](ADMIN_EN.md#separate-port).
- **Custom TURN** — Leave `COTURN_PUBLIC_HOST` and `ODESK_ICE_SERVERS` empty for the defaults. See [ICE configuration](DEPLOYMENT_EN.md#ice) for other nodes. An explicit `[]` disables STUN / TURN distribution.

## 4. Start and inspect the services

```bash
docker compose --env-file .env config -q
docker compose --env-file .env config --services
docker compose pull
docker compose up -d --no-build
docker compose ps -a --format 'table {{.Service}}\t{{.State}}\t{{.ExitCode}}'
```

Check that `odesk-init` exits with status 0 and `odesk_server` and `odesk_coturn` stay running. This workflow does not register the optional host updater.

<a id="verify"></a>

## 5. Verify each layer

**Local HTTPS** — Run this check in the deployment directory containing `.env`. Connecting to loopback while retaining the certificate name avoids relying on NAT loopback. The domain case uses the system CA store. Supply the appropriate root explicitly for a private CA. For native deployments, use the equivalent commands from the platform guide.

```bash
host=${DOMAIN:-$PUBLIC_IP}
port=$(sed -n 's/^ODESK_SERVER_PORT=//p' .env)
tls=()
if [[ -z ${DOMAIN:-} ]]; then
  root=/var/lib/odesk/certs/signal.odesk.online_root.crt
  openssl x509 -in "$root" -noout -fingerprint -sha256
  tls=(--cacert "$root")
fi
curl -fsS --noproxy '*' --max-time 10 "${tls[@]}" \
  --connect-to "$host:$port:127.0.0.1:$port" \
  -w '\nHTTP %{http_code}\n' "https://$host:$port/stats"
```

Require successful TLS validation, HTTP 200 and a JSON response with `server_version` matching the selected tag and a nonnegative integer `online_device_count`. Never bypass verification with `-k`. After the checks below, proceed to step 7. Use step 6 for troubleshooting.

| Check | Pass criteria |
| --- | --- |
| External network | Request the same `/stats` URL from the client network. Remove `--connect-to` and use the client's path to the root certificate if needed. Verify the same HTTP status and version. |
| Certificate trust and remote control | For generated certificates, distribute only `signal.odesk.online_root.crt`. Verify its SHA-256 fingerprint over a trusted channel before [importing it](DEPLOYMENT_EN.md#clients). On both clients, open **Settings → General → Self-Hosted Config**. Enter the same host without a scheme, port or path. Enter the signaling port separately. Enable and save. Establish a session between two authorized devices and verify video and input. |
| TURN relay | On networks that prevent direct connections, confirm that the selected ICE pair includes a `relay` candidate or verify matching relay traffic records. Mark TURN as unverified if only direct connections succeeded. |
| Dashboard | If enabled, verify login over HTTPS at `/admin`. With a dedicated admin port, the signaling port should return 404 for `/admin` and 200 for `/stats`. |

<a id="existing"></a>

## 6. Existing deployments and recovery

- **Existing instance** — Identify the project directory, version, ports, mounts, overrides and service ownership. Reuse and verify a healthy instance when deployment is the only request. For an upgrade or migration, confirm the downtime window, [back up](OPERATIONS_EN.md#backups-and-migration) the configuration, certificates and entire database, then follow the [update guide](UPDATES.md#english). Restore the prior version with its pre-upgrade backup if rolling back.
- **Interrupted installation** — Keep existing files and secrets. Resume at the failed step. If `/var/lib/odesk-updater/transaction.json` exists, resolve the pending update or recovery first. Preserve the transaction file, data directory and certificates.
- **Startup failure** — If applicable, check `docker compose logs --tail=50 odesk-init`. Inspect `/var/log/odesk/odesk-server_*.log` and `/var/log/odesk/coturn/turn_*.log`. For the updater, use `journalctl -u odesk-updater -n 50 --no-pager`. Share only redacted errors. After fixing the cause, validate the configuration and apply it with `docker compose up -d --no-build`. Rerun the installer if it did not finish and repeat verification.
- **Local success, external failure** — Check DNS, certificate names, trust and inbound mappings. An IP change preserves the existing certificate. See [certificate rotation](DEPLOYMENT_EN.md#certificate-rotation). If login succeeds but remote control fails, check Coturn's bind and advertised addresses, both transport protocols and the UDP relay range.

## 7. Report to the user

Respond in the user's language. For any check blocked by missing external access or devices, give the exact next command or client action. Report only observed results.

```text
Target host / method / running version
Client host / signaling port / trust steps and root fingerprint if needed
Dashboard status and access / installation, data and log paths
Services and optional updater / local HTTPS / external HTTPS / remote control / TURN / dashboard login
For each check, record passed, failed, unverified or not applicable with brief evidence
Network rule changes / outstanding work, reasons and next steps / backup location if any
```
