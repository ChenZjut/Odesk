#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Odesk 远程唤醒中继：反向轮询 wol-center，在所在局域网广播唤醒幻数据包。

定位：
  中继只负责远程开机，不参与远程桌面画面/键鼠。目标机被唤醒后，
  Odesk 被控端按自身配置上线，再由控制端发起桌面会话。

用法：
  python3 wol_relay.py                  # 常驻：轮询 wol-center 并执行唤醒
  python3 wol_relay.py --wol MAC        # 本地测试：发一次幻数据包后退出

后端候选：conf 里的 servers 是列表，依次探活（/api/health），谁通用谁；
换教室/换网段不用改程序，只改配置里的地址列表。
"""

import concurrent.futures
import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime

CONF_PATH = "/root/wol-relay/wol_relay.conf"

DEFAULT_CONF = {
    "servers": [],                      # wol-center 候选列表，如 ["http://172.18.68.86:8090"]
    "server": "",                       # 兼容旧配置：写单个地址时自动插到候选首位
    "token": "",                        # 与 wol-center 约定的 token（X-Wol-Relay-Token）
    "relay_id": "luckfox-office",       # 中继设备号，需与网页上填写的一致
    "iface": "eth0",                    # 有线网口，WOL 与探测都走它
    "poll_interval": 5,                 # 轮询间隔（秒）
    "wol_ports": [9, 7],                # 幻数据包目标端口
    "probe_interval": 30,               # 探测本网段终端的间隔（秒）
    "probe_timeout": 1,                 # 单台 ping 超时（秒）
    "probe_workers": 6,                 # 探测并发数：板子单核，并发过高会把 load 顶到 10+
    "log_file": "/userdata/wol_relay.log",
    "queue_file": "/userdata/wol_queue.json",
}

PICK_INTERVAL = 10  # 探活失败后，隔多久再试一轮（秒）


def now_str():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def log(cfg, msg):
    line = "%s %s" % (now_str(), msg)
    print(line, flush=True)
    path = cfg["log_file"]
    try:
        if os.path.exists(path) and os.path.getsize(path) > 1024 * 1024:
            os.replace(path, path + ".1")
        with open(path, "a") as f:
            f.write(line + "\n")
    except Exception:
        pass


def load_conf():
    cfg = dict(DEFAULT_CONF)
    try:
        with open(CONF_PATH) as f:
            cfg.update(json.load(f))
    except Exception:
        pass
    return cfg


def candidate_servers(cfg):
    """候选后端地址：servers 列表去重，旧的 server 字段插到首位。"""
    out = []
    for item in cfg.get("servers") or []:
        url = (item or "").strip().rstrip("/")
        if url and url not in out:
            out.append(url)
    legacy = (cfg.get("server") or "").strip().rstrip("/")
    if legacy and legacy not in out:
        out.insert(0, legacy)
    return out


def mac_bytes(mac):
    h = mac.replace(":", "").replace("-", "").strip()
    if len(h) != 12:
        raise ValueError("invalid mac: %s" % mac)
    return bytes(int(h[i:i + 2], 16) for i in range(0, 12, 2))


def send_wol(cfg, mac):
    """向本网段广播标准幻数据包：6 字节 FF + 目标 MAC 重复 16 次。"""
    payload = b"\xff" * 6 + mac_bytes(mac) * 16
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
    iface = cfg.get("iface", "eth0")
    try:
        # 双网卡（有线发唤醒 + WiFi 出网）时默认路由在 WiFi 上，
        # 必须把广播固定到有线网口，否则幻数据包会从 WiFi 发出去。
        s.setsockopt(socket.SOL_SOCKET, socket.SO_BINDTODEVICE, iface.encode())
    except OSError:
        pass
    try:
        for port in cfg.get("wol_ports", [9, 7]):
            for _ in range(3):
                s.sendto(payload, ("255.255.255.255", port))
                time.sleep(0.02)
    finally:
        s.close()
    return payload


def load_queue(cfg):
    try:
        with open(cfg["queue_file"]) as f:
            q = json.load(f)
        if not isinstance(q.get("tasks"), list):
            return {"tasks": []}
        return q
    except Exception:
        return {"tasks": []}


def save_queue(cfg, q):
    tmp = cfg["queue_file"] + ".tmp"
    with open(tmp, "w") as f:
        json.dump(q, f)
    os.replace(tmp, cfg["queue_file"])


def http_json(cfg, method, path, body=None, timeout=8):
    url = cfg["server"].rstrip("/") + path
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if cfg.get("token"):
        req.add_header("X-Wol-Relay-Token", cfg["token"])
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        return json.loads(raw.decode()) if raw else {}


def probe_server(cfg, url):
    cfg["server"] = url
    try:
        http_json(cfg, "GET", "/api/health", timeout=4)
        return True
    except Exception:
        return False


def choose_server(cfg, servers, current=""):
    """从 current 开始轮询候选，返回第一个探活成功的地址；全失败返回空串。"""
    order = list(servers)
    if current in order:
        i = order.index(current)
        order = order[i:] + order[:i]
    for url in order:
        if probe_server(cfg, url):
            return url
    cfg["server"] = ""
    return ""


def say_hello(cfg):
    """向 wol-center 登记中继，便于网页显示中继在线状态。"""
    http_json(cfg, "POST", "/api/wake/relay/hello",
              {"relay_id": cfg["relay_id"], "iface": cfg.get("iface", "eth0")}, timeout=5)


def ping_host(ip, timeout):
    try:
        result = subprocess.run(
            ["ping", "-c", "1", "-W", str(timeout), ip],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            timeout=timeout + 2,
        )
        return result.returncode == 0
    except Exception:
        return False


def probe_one(ip, timeout, iface):
    """返回 (是否 ping 通, ARP 看到的 MAC)。

    有的机器休眠阶段不回 ICMP，但网卡在线会回 ARP。先删邻居表项再 ping，
    避免用到过期表项把已关机的机器误判成在线。
    """
    try:
        subprocess.run(["ip", "neigh", "del", ip, "dev", iface],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3)
    except Exception:
        pass

    ok = ping_host(ip, timeout)

    mac = ""
    try:
        out = subprocess.run(["ip", "neigh", "show", ip], stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, timeout=3).stdout.decode()
        if "lladdr" in out and "FAILED" not in out:
            mac = out.split("lladdr")[1].split()[0]
    except Exception:
        pass
    return ok, mac


def probe_hosts(cfg, targets):
    """并发探测目标机，返回 (ping 通的 IP 列表, {IP: ARP MAC})。"""
    online, macs = [], {}
    ips = [t.get("ip") for t in targets if t.get("ip")]
    if not ips:
        return online, macs
    workers = int(cfg.get("probe_workers", 6))
    timeout = int(cfg.get("probe_timeout", 1))
    iface = cfg.get("iface", "eth0")
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(probe_one, ip, timeout, iface): ip for ip in ips}
        for future in concurrent.futures.as_completed(futures):
            ip = futures[future]
            try:
                ok, mac = future.result()
            except Exception:
                continue
            if ok:
                online.append(ip)
            if mac:
                macs[ip] = mac
    return online, macs


def probe_loop(cfg, state):
    """后台探测线程：一轮探测几十台机器，放主循环会阻塞指令下发，故独立成线程。"""
    last = 0
    while True:
        try:
            now = time.time()
            targets = state.get("targets") or []
            interval = int(cfg.get("probe_interval", 30))
            if targets and cfg.get("server") and now - last >= interval:
                last = now
                online, macs = probe_hosts(cfg, targets)
                http_json(cfg, "POST", "/api/wake/relay/probe",
                          {"relay_id": cfg["relay_id"],
                           "online": online, "macs": macs}, timeout=10)
                log(cfg, "probe: %d/%d ping, %d/%d arp"
                    % (len(online), len(targets), len(macs), len(targets)))
        except Exception as e:
            log(cfg, "probe failed: %s" % e)
        time.sleep(1)


def ack_task(cfg, task, status, detail=""):
    http_json(cfg, "POST", "/api/wake/relay/tasks/%s/ack" % task["id"],
              {"relay_id": cfg["relay_id"], "status": status,
               "detail": detail, "mac": task.get("mac", "")})


def execute_tasks(cfg, q):
    """执行队列：未发送的取 MAC 并发包；已发送的补回执。"""
    timeout = int(cfg.get("probe_timeout", 1))
    iface = cfg.get("iface", "eth0")
    for task in list(q["tasks"]):
        try:
            if not task.get("sent"):
                mac = (task.get("mac") or "").strip()
                if not mac and task.get("ip"):
                    # MAC 未填写时，用 ARP 现场学习；目标机必须曾经在线过。
                    _, mac = probe_one(task["ip"], timeout, iface)
                if not mac:
                    try:
                        ack_task(cfg, task, "failed", "未获取到 MAC，请先让目标机上线一次或在网页填写")
                        q["tasks"].remove(task)
                        save_queue(cfg, q)
                    except Exception as e:
                        task["attempts"] = task.get("attempts", 0) + 1
                        task["detail"] = str(e)
                        if task["attempts"] >= 5:
                            q["tasks"].remove(task)
                        save_queue(cfg, q)
                    log(cfg, "task failed, no mac: id=%s ip=%s" % (task["id"], task.get("ip")))
                    continue
                task["mac"] = mac
                send_wol(cfg, mac)
                task["sent"] = True
                save_queue(cfg, q)
                log(cfg, "wol sent: id=%s mac=%s" % (task["id"], mac))

            ack_task(cfg, task, "ok")
            q["tasks"].remove(task)
            save_queue(cfg, q)
            log(cfg, "ack ok: id=%s" % task["id"])
        except Exception as e:
            task["attempts"] = task.get("attempts", 0) + 1
            task["detail"] = str(e)
            if task["attempts"] >= 5:
                q["tasks"].remove(task)
                log(cfg, "drop task id=%s after 5 failures: %s" % (task["id"], e))
            save_queue(cfg, q)


def daemon(cfg):
    servers = candidate_servers(cfg)
    active = servers[0] if len(servers) == 1 else ""
    cfg["server"] = active
    log(cfg, "relay start: relay_id=%s iface=%s servers=%s"
        % (cfg["relay_id"], cfg.get("iface", "eth0"), servers or "(none)"))

    last_fail_log = 0
    last_pick = 0
    hello_server = ""
    probe_state = {"targets": []}
    threading.Thread(target=probe_loop, args=(cfg, probe_state), daemon=True).start()

    while True:
        try:
            q = load_queue(cfg)
            now = time.time()

            # 0) 没有可用后端（或刚启动）时先探活一次
            if servers and not active and now - last_pick > PICK_INTERVAL:
                last_pick = now
                active = choose_server(cfg, servers)
                log(cfg, "server up: %s" % active if active else "server down: no candidate reachable")

            # 1) 拉取新指令（后端不可达时只记录日志，不中断循环）
            if active:
                if hello_server != active:
                    try:
                        say_hello(cfg)
                        hello_server = active
                    except Exception as e:
                        log(cfg, "hello failed: %s" % e)
                try:
                    resp = http_json(
                        cfg, "GET",
                        "/api/wake/relay/tasks?relay_id=%s" % urllib.parse.quote(cfg["relay_id"]))
                    probe_state["targets"] = resp.get("probe_targets") or probe_state["targets"]
                    for t in resp.get("tasks") or []:
                        tid = str(t.get("id", ""))
                        if tid and all(str(x.get("id")) != tid for x in q["tasks"]):
                            q["tasks"].append({
                                "id": tid,
                                "ip": t.get("ip", ""),
                                "mac": t.get("mac", ""),
                                "sent": False,
                                "attempts": 0,
                                "detail": "",
                            })
                            save_queue(cfg, q)
                except Exception as e:
                    if time.time() - last_fail_log > 60:
                        log(cfg, "poll failed: %s" % e)
                        last_fail_log = time.time()
                    if time.time() - last_pick > PICK_INTERVAL:
                        last_pick = time.time()
                        new = choose_server(cfg, servers, active)
                        if new and new != active:
                            log(cfg, "server switch: %s -> %s" % (active, new))
                        elif not new:
                            log(cfg, "all servers unreachable, keep queue")
                        active = new

            # 2) 执行队列：发包 -> 回执；回执失败保留在队列，下轮只补回执不重发
            if cfg.get("server"):
                execute_tasks(cfg, q)

            time.sleep(cfg.get("poll_interval", 5))
        except Exception as e:
            log(cfg, "loop error: %s" % e)
            time.sleep(5)


def main():
    cfg = load_conf()
    if len(sys.argv) >= 3 and sys.argv[1] == "--wol":
        payload = send_wol(cfg, sys.argv[2])
        print("sent magic packet to %s: %d bytes, ports=%s"
              % (sys.argv[2], len(payload), cfg.get("wol_ports")))
        return
    daemon(cfg)


if __name__ == "__main__":
    main()
