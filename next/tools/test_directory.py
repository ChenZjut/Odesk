"""Exercise native storage and migration with synthetic 0.4.x files only."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile

from migrate04 import stage

ROOT = Path(__file__).resolve().parents[1]


def check(ok, message):
    if not ok:
        raise RuntimeError("04A: " + message)


def document(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj), encoding="utf-8")


def history(folder, key, kind="cloud_id", **data):
    document(folder / "thumbnails" / (key + ".json"),
             dict(remote_id=key, version=4, kind=kind, connected_at=1200, **data))


def verify_native(binary, out):
    with tempfile.TemporaryDirectory(dir=out) as name:
        root = Path(name)
        run = subprocess.run([str(binary), "checkpoint"], cwd=root, capture_output=True, timeout=20)
        check(run.returncode == 0 and b"04A native passed" in run.stdout,
              "native directory checks failed " + run.stderr.decode("ascii", errors="ignore")[:80])
        cache, config = root / "cache", root / "config"
        a = cache / "recent_servers" / hashlib.sha256(b"desk.example:443/Prod").hexdigest()
        b = cache / "recent_servers" / ("b" * 64)
        outgoing = a / "thumbnails/001234567.json"
        document(outgoing,
                 dict(remote_id="001234567", kind="cloud_id", version=4, host_name="host",
                      password="old-private-password", credential_store="rejected", domain_credential="other-secret"))
        os.utime(outgoing, (1200, 1200))
        peer = "incoming-" + hashlib.sha256(b"cloud_controller/001234567").hexdigest()
        history(a, peer, "incoming_cloud", controller_id="001234567", host_name="Visitor")
        guest = "incoming-" + hashlib.sha256(b"lan_controller/192.0.2.18").hexdigest()
        history(a, guest, "incoming_lan", controller_id="192.0.2.18")
        history(b, "001234567", host_name="Studio", credential_store="system")
        history(cache, "001234567", host_name="old")
        key = "lan-" + hashlib.sha256(b"lan_endpoint/::1/5533").hexdigest()
        history(a, key, "lan_direct", lan=dict(address="::1", port=5533),
                spki_sha256="old-pin", credential_store="pending")
        document(a / "recent_connection_aliases.json", {"aliases": {"001234567": "Studio"}})
        document(a / "deskhub.json", dict(members=[dict(id="001234567", group="Lab")]))
        document(cache / "remote_display_resolutions.json",
                 dict(version=1, devices={}, video_settings={
                     '["signal","wss://DESK.example.:443/Prod",8000,"001234567"]': [1, 60, 1],
                     '["signal","desk.example/prod",443,"001234567"]': [0, 30, 0],
                     '["lan","unsupported"]': [2, 144, 0]}))
        document(config / "trusted-devices/devices.json",
                 dict(version=2, private_key="old-private-key",
                      devices=[dict(public_key="c" * 64, name="Studio", device_id="001234567")]))
        original = {p: p.read_bytes() for p in root.rglob("*.json")}
        output = root / "review.tsv"
        check(stage(cache, output, config) == 7, "candidate count")
        data = output.read_bytes()
        check(b"\tcloud_id\t001234567\t0\t1200\tStudio\tLab\t" in data, "metadata timestamp")
        check(b"\tvisitor\t192.0.2.18\t" in data and b"\tincoming_cloud\t001234567\t" in data,
              "incoming histories")
        check(all(word not in data for word in (b"old-private", b"other-secret", b"old-pin",
                                                b"credential_store", b"password")), "secret migrated")
        check(data.count(b"\tcloud_id\t") == 3 and b"\tcompare_key\t" in data, "namespace merge")
        check(data.count(b"\tquality\n") == 1 and b"\tspeed\n" not in data, "route case matters")
        imported = subprocess.run([str(binary), "--migration"], input=data, capture_output=True, timeout=20)
        check(imported.returncode == 0, "native legacy mapping")
        try:
            stage(cache, output, config)
        except FileExistsError:
            pass
        else:
            raise RuntimeError("04A: staging overwrote an existing export")
        check(output.read_bytes() == data and all(p.read_bytes() == old for p, old in original.items()),
              "source changed")
        bad = b / "thumbnails/001234567.json"
        for damaged in ('{"version":4,"version":4}', '{"password":"canary"', '{"remote_id":"foreign"}'):
            bad.write_text(damaged, encoding="utf-8")
            try:
                stage(cache, root / "broken.tsv", config)
            except (ValueError, KeyError):
                pass
            else:
                raise RuntimeError("04A: malformed batch accepted")
            check(not (root / "broken.tsv").exists(), "partial import")
        check(output.read_bytes() == data, "corruption changed a previous batch")


def verify(binary, out):
    verify_native(binary, out)
    result = subprocess.run(["node", str(ROOT / "tests/recent.mjs"), str(out)],
                            timeout=20, capture_output=True)
    check(result.returncode == 0 and b"04A web passed" in result.stdout, "browser history")
    summary = "04A passed: native directory, checkpoint, 0.4 metadata and browser history"
    (out / "directory.log").write_text(summary + "\n", encoding="utf-8")
    print(summary)
    return summary
