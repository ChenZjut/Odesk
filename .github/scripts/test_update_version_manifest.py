"""Regression coverage for release metadata."""

import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import update_version_manifest as manifest


class ManifestTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="odesk-manifest-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.artifacts = self.root / "release"
        self.artifacts.mkdir()
        self.current = {
            "version": "1.6.0-20260930", "latest_version": "1.6.0-20260930",
            "releaseDate": "2026-09-30", "releaseNotes": "Desktop notes", "patch": 0,
            "downloads": {"windows-x64": {"url": "https://download.odesk.online/existing.exe"}},
            "custom": {"keep": True},
        }

    def files(self, *names):
        for path in self.artifacts.iterdir():
            path.unlink()
        for name in names:
            (self.artifacts / name).write_bytes(b"release fixture")
        return manifest.artifact_downloads(self.artifacts)

    def merge(self, tag, downloads, current=None):
        return manifest.merge_release(current or self.current, tag, tag, "Release notes", downloads)

    def test_release_updates_desktop_metadata_and_downloads(self):
        downloads = self.files("odesk-win-x64-v1.6.1-20261002.exe")
        original = copy.deepcopy(self.current)
        result = self.merge("v1.6.1-20261002", downloads)
        self.assertEqual(result["version"], "1.6.1-20261002")
        self.assertEqual(result["releaseName"], "v1.6.1-20261002")
        self.assertEqual(result["downloads"]["windows-x64"]["url"],
                         "https://download.odesk.online/odesk-win-x64-v1.6.1-20261002.exe")
        self.assertEqual(result["downloads"]["windows-x64"]["version"], "1.6.1-20261002")
        self.assertEqual(result["downloads"]["windows-x64"]["releaseDate"], "2026-10-02")
        self.assertNotIn("platforms", result)
        self.assertEqual(self.current, original)

    def test_multiple_desktop_platforms_are_recorded_together(self):
        downloads = self.files("odesk-win-x64-v1.6.1-20261002.exe",
                               "odesk-win-x64-portable-v1.6.1-20261002.zip",
                               "odesk-linux-amd64-v1.6.1-20261002.deb")
        result = self.merge("v1.6.1-20261002", downloads)
        self.assertEqual(result["version"], "1.6.1-20261002")
        self.assertTrue({"windows-x64", "windows-x64-portable", "linux-amd64"} <= result["downloads"].keys())
        self.assertEqual(result["downloads"]["linux-amd64"]["version"], "1.6.1-20261002")
        self.assertNotIn("platforms", result)

    def test_obsolete_platforms_are_removed_on_release(self):
        downloads = self.files("odesk-win-x64-v1.6.1-20261002.exe")
        expected = self.merge("v1.6.1-20261002", downloads)
        for obsolete in ({"ios": {"version": "0.0.1"}}, []):
            current = {**copy.deepcopy(self.current), "platforms": obsolete}
            original = copy.deepcopy(current)
            self.assertEqual(self.merge("v1.6.1-20261002", downloads, current), expected)
            self.assertEqual(current, original)

    def test_mobile_tags_are_rejected(self):
        downloads = self.files("odesk-win-x64-v1.6.0-20261002.exe")
        for tag in ("android-v1.6.0-20261002", "ios-v1.6.0-20261002"):
            with self.assertRaises(ValueError):
                self.merge(tag, downloads)

    def test_invalid_current_manifest_is_rejected(self):
        downloads = self.files("odesk-win-x64-v1.6.0-20261002.exe")
        for current in ([], {}, {"downloads": []}):
            with self.assertRaises(ValueError):
                manifest.merge_release(current, "v1.6.0-20261002", "Release", "", downloads)

    def test_missing_duplicate_and_invalid_artifacts_are_rejected(self):
        for names in ((), ("odesk-win-x64-v1.6.0-20260230.exe",),
                      ("odesk-win-x64-v1.6.0-20261001.exe",
                       "odesk-win-x64-v1.6.0-20261002.exe"),
                      ("odesk-android-arm64-unsigned-v1.6.0-20261002.apk",)):
            with self.assertRaises(ValueError):
                self.files(*names)

    def test_hotfix_version_and_date_formats(self):
        for value in ("v1.6.0-2-20261002", "v1.6.0-20261002-2"):
            info = manifest.version_info(value)
            self.assertEqual(info["patch"], 2)
            self.assertEqual(info["releaseDate"], "2026-10-02")

    def test_cli_preserves_literal_notes_and_release_metadata(self):
        self.files("odesk-win-x64-v1.6.1-20261002.exe")
        notes = '中文 release notes\n"quoted" $(not-a-command) $HOME `literal`'
        release = {"tagName": "v1.6.1-20261002", "name": "Desktop release", "body": notes}
        (self.root / "current.json").write_text(json.dumps(self.current))
        (self.root / "release.json").write_text(json.dumps(release))
        output = self.root / "version.json"
        subprocess.run([sys.executable, str(Path(manifest.__file__)),
                        "--current", str(self.root / "current.json"), "--output", str(output),
                        "--artifacts", str(self.artifacts), "--release-json", str(self.root / "release.json")],
                       check=True, capture_output=True, text=True)
        result = json.loads(output.read_text())
        self.assertEqual(result["releaseNotes"], notes)
        self.assertEqual(result["releaseName"], "Desktop release")
        self.assertEqual(result["tagName"], "v1.6.1-20261002")
        self.assertNotIn("platforms", result)


if __name__ == "__main__":
    unittest.main()
