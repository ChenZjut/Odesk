#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Odesk 远程唤醒中心：独立于 Odesk 现有业务体系，仅依赖 Python 标准库。

职责：
  1) 给网页提供目标机管理（名称 / IP / MAC）与唤醒入口；
  2) 给局域网中继（Luckfox 板子）下发唤醒任务并回收回执；
  3) 接收中继探测上报，展示目标机是否真的在线。

唤醒本身由中继在目标所在局域网广播幻数据包完成，本服务不参与桌面会话。

运行：
  python server.py
环境变量：
  WOL_CENTER_ADDR          监听地址，默认 0.0.0.0:8090
  WOL_CENTER_DATA          数据文件，默认 ./data/wake.json
  WOL_CENTER_WEB           静态页面目录，默认 ./web
  WOL_CENTER_RELAY_TOKEN   中继鉴权 token；留空表示不校验（开发用）
  WOL_CENTER_WEB_TOKEN     网页访问口令（Basic 认证密码）；留空表示不校验
"""

import base64
import calendar
import hmac
import ipaddress
import json
import os
import re
import secrets
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from socketserver import ThreadingMixIn
from urllib.parse import parse_qs, unquote, urlparse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))


class ThreadingHTTPServer(ThreadingMixIn, HTTPServer):
    """兼容 Python 3.6：标准库的 ThreadingHTTPServer 从 3.7 才提供。"""

    daemon_threads = True

# 在线判定：中继每 30 秒探测一次，超过 90 秒没有命中就当作离线。
ONLINE_TTL = 90
# 任务下发后 45 秒没有回执就重新排队，避免中继重启导致任务卡死。
DISPATCH_TTL = 45
MAX_ATTEMPTS = 5
MAX_TASKS = 300


def iso_now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def iso_from_epoch(epoch):
    return datetime.fromtimestamp(epoch, timezone.utc).isoformat(timespec="seconds")


def parse_ts(value):
    if not value:
        return 0.0
    text = str(value)
    try:
        return datetime.fromisoformat(text).timestamp()
    except (AttributeError, TypeError, ValueError):
        pass
    # Python 3.6 没有 fromisoformat；服务端时间统一存 UTC，按 UTC 解析即可。
    try:
        return calendar.timegm(time.strptime(text[:19], "%Y-%m-%dT%H:%M:%S"))
    except (TypeError, ValueError):
        return 0.0


def valid_ipv4(value):
    try:
        return isinstance(ipaddress.ip_address((value or "").strip()), ipaddress.IPv4Address)
    except ValueError:
        return False


def normalize_mac(value):
    """统一成 aa:bb:cc:dd:ee:ff；空串合法（等待中继学习）。"""
    raw = re.sub(r"[:.\-\s]", "", (value or "").strip())
    if not raw:
        return ""
    if len(raw) != 12 or not re.fullmatch(r"[0-9a-fA-F]{12}", raw):
        raise ValueError("MAC 地址应为 12 位十六进制")
    raw = raw.lower()
    return ":".join(raw[i:i + 2] for i in range(0, 12, 2))


def new_id():
    return secrets.token_hex(6)


class State:
    """目标机、中继、任务用 JSON 快照持久化；在线状态只放内存，由探测上报刷新。"""

    def __init__(self, path):
        self.lock = threading.RLock()
        self.path = path
        self.targets = {}
        self.relays = {}
        self.tasks = {}
        self.online = {}
        directory = os.path.dirname(path)
        if directory:
            os.makedirs(directory, exist_ok=True)
        self._load()

    def _load(self):
        try:
            with open(self.path, "r", encoding="utf-8") as f:
                data = json.load(f)
        except FileNotFoundError:
            return
        except (OSError, ValueError) as exc:
            print("读取数据文件失败，按空数据启动: %s" % exc)
            return
        for key in ("targets", "relays", "tasks"):
            value = data.get(key)
            if isinstance(value, dict):
                setattr(self, key, value)

    def _save_locked(self):
        payload = {"targets": self.targets, "relays": self.relays, "tasks": self.tasks}
        tmp = self.path + ".tmp"
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False, indent=2)
            os.replace(tmp, self.path)
        except OSError as exc:
            print("写入数据文件失败: %s" % exc)

    def add_target(self, name, ip, mac, relay_id):
        ip = (ip or "").strip()
        if not valid_ipv4(ip):
            raise ValueError("IP 地址无效")
        name = (name or "").strip() or ip
        normalized_mac = normalize_mac(mac)
        with self.lock:
            for target in self.targets.values():
                if target["ip"] == ip:
                    raise ValueError("IP %s 已存在" % ip)
            target = {
                "id": new_id(),
                "name": name,
                "ip": ip,
                "mac": normalized_mac,
                "relay_id": (relay_id or "").strip(),
                "created_at": iso_now(),
                "last_wake_at": "",
            }
            self.targets[target["id"]] = target
            self._save_locked()
            return dict(target)

    def delete_target(self, target_id):
        with self.lock:
            target = self.targets.pop(target_id, None)
            if target is None:
                return False
            self.online.pop(target["ip"], None)
            for task_id in [tid for tid, task in self.tasks.items() if task["target_id"] == target_id]:
                self.tasks.pop(task_id, None)
            self._save_locked()
            return True

    def create_task(self, target_id):
        """生成唤醒任务；同一目标已有未完成任务时直接复用，避免重复点击。"""
        with self.lock:
            target = self.targets.get(target_id)
            if target is None:
                return None
            for task in self.tasks.values():
                if task["target_id"] == target_id and task["status"] in ("pending", "dispatched"):
                    return dict(task)
            task = {
                "id": new_id(),
                "target_id": target_id,
                "relay_id": target.get("relay_id", ""),
                "ip": target["ip"],
                "mac": target.get("mac", ""),
                "status": "pending",
                "detail": "",
                "attempts": 0,
                "created_at": iso_now(),
                "dispatched_at": "",
                "done_at": "",
            }
            self.tasks[task["id"]] = task
            self._prune_tasks_locked()
            self._save_locked()
            return dict(task)

    def _prune_tasks_locked(self):
        if len(self.tasks) <= MAX_TASKS:
            return
        ordered = sorted(self.tasks.values(), key=lambda task: parse_ts(task["created_at"]))
        for task in ordered:
            if len(self.tasks) <= MAX_TASKS:
                break
            if task["status"] in ("done", "failed"):
                self.tasks.pop(task["id"], None)

    def list_targets(self):
        now = time.time()
        targets = []
        relays = []
        with self.lock:
            for target in self.targets.values():
                online_at = self.online.get(target["ip"])
                online = bool(online_at) and now - online_at <= ONLINE_TTL
                waking = any(
                    task["target_id"] == target["id"] and task["status"] in ("pending", "dispatched")
                    for task in self.tasks.values()
                )
                targets.append({
                    "id": target["id"],
                    "name": target["name"],
                    "ip": target["ip"],
                    "mac": target.get("mac", ""),
                    "relay_id": target.get("relay_id", ""),
                    "online": online,
                    "online_at": iso_from_epoch(online_at) if online else "",
                    "waking": waking,
                    "created_at": target["created_at"],
                    "last_wake_at": target.get("last_wake_at", ""),
                })
            targets.sort(key=lambda item: parse_ts(item["created_at"]))
            for relay in self.relays.values():
                relays.append({
                    "id": relay["id"],
                    "online": now - parse_ts(relay.get("last_seen", "")) <= ONLINE_TTL,
                    "last_seen": relay.get("last_seen", ""),
                    "remote_ip": relay.get("remote_ip", ""),
                })
            relays.sort(key=lambda item: item["id"])
        return targets, relays

    def relay_seen(self, relay_id, remote_ip):
        """只刷新中继心跳，不派发任务。"""
        if not relay_id:
            return
        with self.lock:
            relay = self.relays.get(relay_id, {"id": relay_id})
            relay["last_seen"] = iso_now()
            if remote_ip:
                relay["remote_ip"] = remote_ip
            self.relays[relay_id] = relay
            self._save_locked()

    def fetch_tasks(self, relay_id, remote_ip):
        """派发待执行任务并刷新心跳；超时未回执的任务重新排队。"""
        now = time.time()
        now_text = iso_now()
        with self.lock:
            if relay_id:
                relay = self.relays.get(relay_id, {"id": relay_id})
                relay["last_seen"] = now_text
                if remote_ip:
                    relay["remote_ip"] = remote_ip
                self.relays[relay_id] = relay

            changed = bool(relay_id)
            for task in self.tasks.values():
                if task["status"] != "dispatched":
                    continue
                if now - parse_ts(task.get("dispatched_at", "")) <= DISPATCH_TTL:
                    continue
                if task.get("attempts", 0) >= MAX_ATTEMPTS:
                    task["status"] = "failed"
                    task["done_at"] = now_text
                    task["detail"] = "中继超时未回执"
                else:
                    task["status"] = "pending"
                    task["detail"] = "等待重试"
                changed = True

            pending = []
            for task in self.tasks.values():
                if task["status"] != "pending":
                    continue
                if task.get("relay_id") and task["relay_id"] != relay_id:
                    continue
                task["status"] = "dispatched"
                task["dispatched_at"] = now_text
                task["attempts"] = task.get("attempts", 0) + 1
                pending.append(dict(task))
                changed = True
            pending.sort(key=lambda task: parse_ts(task["created_at"]))

            targets = [
                dict(target) for target in self.targets.values()
                if not target.get("relay_id") or target["relay_id"] == relay_id
            ]
            targets.sort(key=lambda target: parse_ts(target["created_at"]))

            if changed:
                self._save_locked()
        return pending, targets

    def ack_task(self, task_id, relay_id, status, detail, mac):
        now_text = iso_now()
        with self.lock:
            task = self.tasks.get(task_id)
            if task is None:
                return False
            if relay_id and task.get("relay_id") and task["relay_id"] != relay_id:
                return False
            try:
                learned_mac = normalize_mac(mac)
            except ValueError:
                learned_mac = ""
            if status in ("ok", "done", "sent"):
                task["status"] = "done"
                task["detail"] = ""
            else:
                task["status"] = "failed"
                task["detail"] = detail
            task["done_at"] = now_text
            if learned_mac:
                task["mac"] = learned_mac
            if task["status"] == "done":
                target = self.targets.get(task["target_id"])
                if target is not None:
                    target["last_wake_at"] = now_text
                    if learned_mac:
                        target["mac"] = learned_mac
            self._save_locked()
            return True

    def record_probe(self, relay_id, remote_ip, online_ips, macs):
        now = time.time()
        now_text = iso_now()
        with self.lock:
            if relay_id:
                relay = self.relays.get(relay_id, {"id": relay_id})
                relay["last_seen"] = now_text
                if remote_ip:
                    relay["remote_ip"] = remote_ip
                self.relays[relay_id] = relay
            for ip in online_ips:
                ip = (ip or "").strip()
                if valid_ipv4(ip):
                    self.online[ip] = now
            for ip, mac in (macs or {}).items():
                ip = (ip or "").strip()
                if not valid_ipv4(ip):
                    continue
                try:
                    normalized = normalize_mac(mac)
                except ValueError:
                    continue
                if not normalized:
                    continue
                # 能看到 ARP 说明设备网卡在线，即使 ICMP 不回。
                self.online[ip] = now
                for target in self.targets.values():
                    if target["ip"] == ip:
                        target["mac"] = normalized
            self._save_locked()


class Handler(BaseHTTPRequestHandler):
    server_version = "WolCenter/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        print("%s %s" % (self.address_string(), fmt % args))

    # ---- 基础工具 ----

    def _json(self, status, payload):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _body(self):
        if not self._raw_body:
            return {}
        if len(self._raw_body) > 64 * 1024:
            raise ValueError("请求体过大")
        try:
            data = json.loads(self._raw_body.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise ValueError("invalid_json")
        if not isinstance(data, dict):
            raise ValueError("invalid_json")
        return data

    def _drain_body(self):
        """先把请求体读完，避免 keep-alive 连接里残留字节影响下一次请求。"""
        length = int(self.headers.get("Content-Length") or 0)
        self._raw_body = self.rfile.read(length) if length > 0 else b""

    def _relay_ok(self):
        token = getattr(self.server, "relay_token", "")
        if not token:
            return True
        if self.headers.get("X-Wol-Relay-Token") == token:
            return True
        return self.headers.get("Authorization") == "Bearer " + token

    def _web_authorized(self):
        """网页访问口令：HTTP Basic，用户名任意，密码即 token。"""
        token = getattr(self.server, "web_token", "")
        if not token:
            return True
        header = self.headers.get("Authorization") or ""
        if not header.startswith("Basic "):
            return False
        try:
            decoded = base64.b64decode(header[6:].strip()).decode("utf-8")
        except (ValueError, UnicodeDecodeError):
            return False
        _, _, password = decoded.partition(":")
        return hmac.compare_digest(password, token)

    def _unauthorized(self):
        self.send_response(401)
        self.send_header("WWW-Authenticate", 'Basic realm="Odesk WOL", charset="UTF-8"')
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _client_ip(self):
        return self.client_address[0]

    # ---- 路由 ----

    def do_GET(self):
        self._raw_body = b""
        self._handle("GET")

    def do_POST(self):
        self._drain_body()
        self._handle("POST")

    def do_DELETE(self):
        self._drain_body()
        self._handle("DELETE")

    def _handle(self, method):
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)
        try:
            # 健康检查放行给中继探活；中继接口走 relay token；其余网页与 Web 接口走访问口令。
            public = path in ("/healthz", "/api/health")
            relay_api = path.startswith("/api/wake/relay/")
            if not public and not relay_api and not self._web_authorized():
                return self._unauthorized()

            if method == "GET" and path in ("/healthz", "/api/health"):
                return self._json(200, {"ok": True, "service": "wol-center"})

            if path == "/api/wake/targets":
                if method == "GET":
                    return self._list_targets()
                if method == "POST":
                    return self._create_target()

            match = re.fullmatch(r"/api/wake/targets/([0-9a-zA-Z]+)", path)
            if match and method == "DELETE":
                return self._delete_target(match.group(1))

            match = re.fullmatch(r"/api/wake/targets/([0-9a-zA-Z]+)/wake", path)
            if match and method == "POST":
                return self._wake_target(match.group(1))

            if method == "POST" and path == "/api/wake/relay/hello":
                return self._relay_hello()
            if method == "GET" and path == "/api/wake/relay/tasks":
                return self._relay_tasks(query)
            match = re.fullmatch(r"/api/wake/relay/tasks/([0-9a-zA-Z]+)/ack", path)
            if match and method == "POST":
                return self._relay_ack(match.group(1))
            if method == "POST" and path == "/api/wake/relay/probe":
                return self._relay_probe()

            if path == "/api" or path.startswith("/api/"):
                return self._json(404, {"ok": False, "error": "not_found"})
            if method in ("GET", "HEAD"):
                return self._static(path)
            return self._json(405, {"ok": False, "error": "method_not_allowed"})
        except ValueError as exc:
            return self._json(400, {"ok": False, "error": str(exc)})
        except Exception as exc:  # 兜底，避免单个请求打断服务
            print("request failed: %s" % exc)
            return self._json(500, {"ok": False, "error": "server_error"})

    # ---- Web 接口 ----

    def _list_targets(self):
        targets, relays = self.server.state.list_targets()
        self._json(200, {
            "ok": True,
            "targets": targets,
            "relays": relays,
            "server_time": iso_now(),
        })

    def _create_target(self):
        body = self._body()
        target = self.server.state.add_target(
            body.get("name", ""), body.get("ip", ""),
            body.get("mac", ""), body.get("relay_id", ""),
        )
        self._json(200, {"ok": True, "target": target})

    def _delete_target(self, target_id):
        if not self.server.state.delete_target(target_id):
            return self._json(404, {"ok": False, "error": "设备不存在"})
        self._json(200, {"ok": True})

    def _wake_target(self, target_id):
        task = self.server.state.create_task(target_id)
        if task is None:
            return self._json(404, {"ok": False, "error": "设备不存在"})
        self._json(200, {"ok": True, "task": task})

    # ---- 中继接口 ----

    def _relay_hello(self):
        if not self._relay_ok():
            return self._json(401, {"ok": False, "error": "unauthorized"})
        body = self._body()
        self.server.state.relay_seen(str(body.get("relay_id") or "").strip(), self._client_ip())
        self._json(200, {"ok": True})

    def _relay_tasks(self, query):
        if not self._relay_ok():
            return self._json(401, {"ok": False, "error": "unauthorized"})
        relay_id = (query.get("relay_id") or [""])[0].strip()
        if not relay_id:
            return self._json(400, {"ok": False, "error": "relay_id_required"})
        tasks, targets = self.server.state.fetch_tasks(relay_id, self._client_ip())
        probe_targets = [
            {"id": target["id"], "name": target["name"],
             "ip": target["ip"], "mac": target.get("mac", "")}
            for target in targets
        ]
        self._json(200, {"ok": True, "tasks": tasks, "probe_targets": probe_targets})

    def _relay_ack(self, task_id):
        if not self._relay_ok():
            return self._json(401, {"ok": False, "error": "unauthorized"})
        body = self._body()
        ok = self.server.state.ack_task(
            task_id,
            str(body.get("relay_id") or "").strip(),
            str(body.get("status") or ""),
            str(body.get("detail") or ""),
            str(body.get("mac") or ""),
        )
        if not ok:
            return self._json(404, {"ok": False, "error": "任务不存在"})
        self._json(200, {"ok": True})

    def _relay_probe(self):
        if not self._relay_ok():
            return self._json(401, {"ok": False, "error": "unauthorized"})
        body = self._body()
        online = body.get("online") or []
        macs = body.get("macs") or {}
        if not isinstance(online, list) or not isinstance(macs, dict):
            raise ValueError("invalid_json")
        self.server.state.record_probe(
            str(body.get("relay_id") or "").strip(),
            self._client_ip(),
            [str(ip) for ip in online],
            {str(ip): str(mac) for ip, mac in macs.items()},
        )
        self._json(200, {"ok": True})

    # ---- 静态页面 ----

    def _static(self, path):
        root = os.path.abspath(self.server.web_root)
        rel = unquote(path).lstrip("/") or "index.html"
        full = os.path.abspath(os.path.join(root, rel))
        if full != root and not full.startswith(root + os.sep):
            return self._json(403, {"ok": False, "error": "forbidden"})
        if os.path.isdir(full):
            full = os.path.join(full, "index.html")
        if not os.path.isfile(full):
            return self._json(404, {"ok": False, "error": "not_found"})
        content_types = {
            ".html": "text/html; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".js": "application/javascript; charset=utf-8",
            ".json": "application/json; charset=utf-8",
            ".svg": "image/svg+xml",
            ".png": "image/png",
            ".ico": "image/x-icon",
        }
        content_type = content_types.get(os.path.splitext(full)[1].lower(), "application/octet-stream")
        with open(full, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)


def main():
    address = os.environ.get("WOL_CENTER_ADDR", "0.0.0.0:8090")
    host, sep, port_text = address.rpartition(":")
    if not sep:
        host, port_text = "0.0.0.0", address
    data_path = os.environ.get("WOL_CENTER_DATA") or os.path.join(BASE_DIR, "data", "wake.json")
    web_root = os.environ.get("WOL_CENTER_WEB") or os.path.join(BASE_DIR, "web")
    relay_token = (os.environ.get("WOL_CENTER_RELAY_TOKEN") or "").strip()
    web_token = (os.environ.get("WOL_CENTER_WEB_TOKEN") or "").strip()

    state = State(data_path)
    httpd = ThreadingHTTPServer((host or "0.0.0.0", int(port_text)), Handler)
    httpd.state = state
    httpd.relay_token = relay_token
    httpd.web_token = web_token
    httpd.web_root = web_root
    print("wol-center listening on %s (data=%s, web=%s, relay_auth=%s, web_auth=%s)"
          % (address, data_path, web_root, bool(relay_token), bool(web_token)), flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nwol-center stopped")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
