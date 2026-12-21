"""Release archive checks run without Home Assistant or Node."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

from scripts.package_release import ARCHIVE, CHECKSUM, REQUIRED, check_version, package


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        for path in REQUIRED:
            full = self.root / path
            full.parent.mkdir(parents=True, exist_ok=True)
            full.write_text("example\n")
        (self.root / "device-timer-card.js").write_bytes((self.root / "custom_components/device_timer/www/device-timer-card.js").read_bytes())
        self.write_json("custom_components/device_timer/manifest.json", {"domain": "device_timer", "version": "0.1.0"})
        self.write_json("frontend/package.json", {"version": "0.1.0"})
        self.write_json("frontend/package-lock.json", {"version": "0.1.0", "packages": {"": {"version": "0.1.0"}}})

    def write_json(self, relative, payload):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(payload))

    def test_version_match(self):
        self.assertEqual(check_version(self.root, "v0.1.0"), "0.1.0")
        with self.assertRaises(ValueError):
            check_version(self.root, "v0.2.0")
        self.write_json("frontend/package.json", {"version": "0.1.1"})
        with self.assertRaises(ValueError):
            check_version(self.root)

    def test_archive_reproducible_and_checksum(self):
        cache = self.root / "custom_components/device_timer/__pycache__"
        cache.mkdir()
        (cache / "cached.pyc").write_bytes(b"cache")
        (self.root / "frontend/example.txt").write_text("not distributable")
        a, digest = package(self.root, self.root / "out-a", "v0.1.0")
        b, _ = package(self.root, self.root / "out-b")
        self.assertEqual(a.name, ARCHIVE)
        self.assertEqual(digest.name, CHECKSUM)
        self.assertEqual(a.read_bytes(), b.read_bytes())
        self.assertEqual(digest.read_text(), f"{hashlib.sha256(a.read_bytes()).hexdigest()}  {ARCHIVE}\n")
        with ZipFile(a) as result:
            self.assertEqual(set(result.namelist()), {p.as_posix() for p in REQUIRED})

    def test_missing_asset(self):
        (self.root / "custom_components/device_timer/www/device-timer-card.js").unlink()
        with self.assertRaises(ValueError):
            package(self.root, self.root / "out")

    def test_symlink_rejected(self):
        (self.root / "custom_components/device_timer/unexpected").symlink_to(self.root / "LICENSE")
        with self.assertRaises(ValueError):
            package(self.root, self.root / "out")

    def test_invalid_version_format(self):
        self.write_json("custom_components/device_timer/manifest.json", {"domain": "device_timer", "version": "01.0.0"})
        with self.assertRaises(ValueError):
            check_version(self.root)

    def test_operator_plugin_must_match(self):
        (self.root / "device-timer-card.js").write_text("stale")
        with self.assertRaisesRegex(ValueError, "Operator plugin differs"):
            package(self.root, self.root / "out")

    def test_operator_plugin_must_be_unambiguous(self):
        (self.root / "unexpected.js").write_text("extra")
        with self.assertRaisesRegex(ValueError, "exactly one root JS"):
            package(self.root, self.root / "out")
