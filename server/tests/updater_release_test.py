"""Offline checks for the release contract. Never run binaries or contact a deployment."""
import hashlib
import io
import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import Mock, patch
import zipfile


ROOT = Path(__file__).resolve().parents[1]
worker = runpy.run_path(str(ROOT / "updater/odesk-update.py"))
api = worker["release_info"].__globals__


class ReleaseTests(unittest.TestCase):
    def test_stable_server_only(self):
        self.assertEqual(worker["version"]("v1.2.3"), worker["version"]("server-v1.2.3"))
        for tag in ("server-v1.2.3-beta", "server-v1.02.3", "v1.2.3-20261224", "dev"):
            with self.assertRaises(ValueError):
                worker["version"](tag)
        items = [dict(tag_name=x, draft=False, prerelease=False) for x in
                 ("v90.0.0", "server-v1.9.0", "server-v2.1.0", "server-v1.10.0", "server-v9.9.9")]
        items[2]["draft"] = True
        items[-1]["prerelease"] = True
        pages = [io.BytesIO(json.dumps(page).encode()) for page in ([items[0]] * 20, items)]
        with patch.dict(api, urlopen=Mock(side_effect=pages)):
            self.assertEqual(worker["release_info"]()["tag_name"], "server-v1.10.0")

    def test_compose_pins_repository_and_platform(self):
        repo = "example/odesk-server"
        current = "server-v1.2.3"
        digest = "sha256:" + "e" * 64
        self.assertEqual(worker["image_repository"](repo + ":" + current + "@" + digest, current), repo)
        for bad in ("other:server-v1.2.3", repo + ":latest", repo + ":server-v1.2.4"):
            with self.assertRaises(ValueError):
                worker["image_repository"](bad, current)
        tags = {"name": repo, "tags": ["latest", "v8.0.0", "server-v1.3.0-amd64", "server-v1.3.0"]}
        index = {"schemaVersion": 2, "manifests": [
            {"platform": {"os": "linux", "architecture": "amd64"}, "digest": digest}]}
        with patch.dict(api, registry_json=Mock(side_effect=[(tags, {}), (index, {})])):
            release, image = worker["registry_release"]("https://example.invalid", "linux/amd64", repo)
        self.assertEqual(release["tag_name"], "server-v1.3.0")
        self.assertEqual(image, {"platform": "linux/amd64", "digest": digest, "repository": repo})

    def test_replaced_asset_cancels_install(self):
        deploy = Mock(mode="systemd")
        deploy.running.return_value = "server-v1.0.0"
        name = worker["native_package"]()
        asset = {"name": name, "size": 3, "digest": "sha256:" + hashlib.sha256(b"abc").hexdigest()}
        release = {"tag_name": "server-v1.1.0", "assets": [asset]}
        with tempfile.TemporaryDirectory() as folder, patch.dict(api, release_info=lambda: release):
            job = worker["Worker"](deploy, Path(folder))
            job.publish("idle")
            job.install = Mock()
            job.execute("check")
            self.assertEqual(job.status["phase"], "available")
            asset["digest"] = "sha256:" + "a" * 64
            job.execute("install")
            self.assertEqual(job.status["phase"], "failed")
            job.install.assert_not_called()
        with patch.dict(api, urlopen=lambda *a, **kw: io.BytesIO(b"abc")):
            with self.assertRaises(ValueError):
                worker["download_asset"]("unused", asset, io.BytesIO())
        with self.assertRaises(ValueError):
            worker["asset_info"]({"assets": [asset, asset]}, name)

    def test_incomplete_dashboard_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            stage = Path(folder)
            bundle = stage / "update.zip"
            with zipfile.ZipFile(bundle, "w") as z:
                for name in ("odesk_server", "admin/index.html", "admin/admin.css", "admin/admin.js"):
                    z.writestr(name, "fixture")
            with self.assertRaises(ValueError):
                worker["unpack"](bundle, stage, "odesk_server")


if __name__ == "__main__":
    unittest.main()
