"""Stage 0.4.x metadata from an explicit backup. Never open old credentials or mutate the source."""
import argparse
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import stat
import tempfile
import unicodedata
from urllib.parse import urlsplit

PIN = re.compile(r"[a-f0-9]{64}")
ID = re.compile(r"[0-9]{9}")
HEADER = "OD04-1"


def check(condition):
    if not condition:
        raise ValueError("invalid legacy metadata")


def safe(path):
    info = path.lstat()
    check(not stat.S_ISLNK(info.st_mode) and not (getattr(info, "st_file_attributes", 0) & 1024))
    return info


def folder(path):
    check(stat.S_ISDIR(safe(path).st_mode))
    return path


def unique(pairs):
    result = dict(pairs)
    check(len(result) == len(pairs))
    return result


def read(path):
    info = safe(path)
    check(stat.S_ISREG(info.st_mode) and info.st_size <= 2**20)
    data = json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique)
    check(isinstance(data, dict))
    return data


def label(value):
    check(isinstance(value, str) and len(value.encode("utf-8")) <= 96 and
          not any(unicodedata.category(c) in ("Cc", "Cf", "Zp", "Zl") for c in value))
    return value or "-"


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def video_preferences(cache):
    # v1 stored explicit, accepted changes under JSON ["signal",host,port,id] keys.
    # LAN preferences use old device IDs, with no reliable address mapping.
    path = cache / "remote_display_resolutions.json"
    if not path.exists():
        return {}
    obj = read(path)
    check(obj.get("version") == 1 and isinstance(obj.get("video_settings", {}), dict))
    preferences = {}
    for key, setting in obj.get("video_settings", {}).items():
        try:
            origin = json.loads(key)
        except ValueError:
            continue
        if not isinstance(origin, list) or len(origin) != 4 or origin[0] != "signal":
            continue
        _, address, default, device = origin
        if not (isinstance(device, str) and ID.fullmatch(device) and isinstance(address, str) and
                type(default) is int and 0 < default <= 65535 and isinstance(setting, list) and
                len(setting) == 3 and all(type(n) is int for n in setting) and setting[0] in (0, 1, 2) and
                setting[1] in (30, 60, 120, 144) and setting[2] in (0, 1, 2)):
            continue
        try:
            parts = urlsplit(address if "://" in address else "wss://" + address)
            if (parts.scheme not in ("https", "wss") or not parts.hostname or parts.username is not None
                    or parts.fragment or parts.port == 0 or any(c.isspace() for c in address)):
                continue
            host = parts.hostname.lower().rstrip(".")
            if ":" in host:
                host = "[" + str(ipaddress.IPv6Address(host)) + "]"
            target = parts.path or "/"
            if parts.query:
                target += "?" + parts.query
            endpoint = f"{host}:{parts.port or default}" + (target if target != "/" else "")
        except ValueError:
            continue
        scope = (digest(endpoint), device)
        value = ("speed", "quality", "balanced")[setting[2]]
        preferences[scope] = value if scope not in preferences else "inherit"
    return preferences


def candidates(path, bucket, preferences):
    names = path / "recent_connection_aliases.json"
    aliases = read(names) if names.exists() else {}
    aliases = aliases.get("aliases", aliases)
    check(isinstance(aliases, dict))
    groups = {}
    wall = path / "deskhub.json"
    if wall.exists():
        for item in read(wall).get("members", []):
            check(isinstance(item, dict))
            groups.setdefault(item["id"], item["group"])
    thumbs = path / "thumbnails"
    if not thumbs.exists():
        return
    for file in sorted(folder(thumbs).glob("*.json")):
        row = read(file)
        key = row["remote_id"]
        check(key == file.stem and row.get("version", 0) in (1, 2, 3, 4))
        kind = row.get("kind", "cloud_id")
        port = 0
        if kind == "cloud_id":
            check(ID.fullmatch(key))
            locator = key
        elif kind == "lan_direct":
            lan = row["lan"]
            locator, port = lan["address"], lan["port"]
            check(type(port) is int and 1 <= port <= 65535)
            direct = digest(f"lan_endpoint/{locator}/{port}")
            old = lan.get("device_id", "")
            check(key == "lan-" + direct or (len(old) == 32 and key == "lan-" + digest("lan_direct/" + old)))
        elif kind in ("incoming_cloud", "incoming_lan"):
            locator = row["controller_id"]
            prefix = "lan_controller/" if kind == "incoming_lan" else "cloud_controller/"
            check(key == "incoming-" + digest(prefix + locator))
            # An incoming IP or anonymized controller is display history only.
            if kind == "incoming_lan" or not ID.fullmatch(locator):
                kind = "visitor"
        else:
            raise ValueError("unknown record")
        check(isinstance(locator, str) and re.fullmatch(r"[a-zA-Z0-9.:_-]{1,253}", locator))
        when = row.get("connected_at", int(safe(file).st_mtime))
        check(type(when) is int and 0 < when < 2**63)
        state = row.get("credential_store")
        # The vault is never queried. Even a system reference requires manual re-verification.
        marker = "rejected" if state == "rejected" else "verify" if state else "absent"
        picture = preferences.get((bucket, key), "inherit") if kind == "cloud_id" else "inherit"
        yield (bucket, kind, locator, port, when, label(aliases.get(key, row.get("host_name", ""))),
               label(groups.get(key, "")), marker, picture)


def records(cache, config=None):
    servers = folder(cache) / "recent_servers"
    preferences = video_preferences(cache)
    if servers.exists():
        for path in sorted(folder(servers).iterdir()):
            if PIN.fullmatch(path.name):
                yield from candidates(folder(path), path.name, preferences)
    # Unscoped history never inherits the currently selected deployment.
    yield from candidates(cache, "unscoped", {})
    if config is None:
        return
    trust = folder(config) / "trusted-devices"
    if trust.exists() and (folder(trust) / "devices.json").exists():
        document = read(trust / "devices.json")
        check(document.get("version") in (1, 2))
        for item in document["devices"]:
            key = item["public_key"].lower()
            check(PIN.fullmatch(key) and int(key, 16))
            yield ("unscoped", "compare_key", key, 0, 0, label(item.get("name", "")), "-", "verify", "inherit")


def stage(cache, output, config=None):
    for root in (cache, config):
        if root is not None:
            check(root.resolve() not in output.resolve().parents)
    # Publish only after the entire batch passed. A hard link cannot overwrite a previous export.
    fd, tmp = tempfile.mkstemp(dir=output.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as stream:
            stream.write(HEADER + "\n")
            count = 0
            for row in records(cache, config):
                count += 1
                check(count <= 4096)
                stream.write("\t".join(map(str, row)) + "\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.link(tmp, output)
        return count
    finally:
        os.unlink(tmp)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--config", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        print("04A staged for review:", stage(args.cache, args.output, args.config))
    except (OSError, ValueError, KeyError, AttributeError, TypeError, RecursionError, OverflowError):
        parser.exit(1, "Cannot stage backup. Check metadata, permissions and unused destination.\n")
