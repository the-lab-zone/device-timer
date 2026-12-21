"""Verify the shipped brand image headers and action icon mappings."""
import json
from pathlib import Path
import struct
import unittest

ROOT = Path(__file__).resolve().parents[1] / "custom_components/device_timer"


class BrandingTests(unittest.TestCase):
    def test_png_dimensions(self):
        for name, size in (("icon.png", 256), ("icon@2x.png", 512)):
            data = (ROOT / "brand" / name).read_bytes()
            self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n")
            self.assertEqual(data[12:16], b"IHDR")
            self.assertEqual(struct.unpack(">II", data[16:24]), (size, size))

    def test_icons_cover_all_actions(self):
        services = json.loads((ROOT / "strings.json").read_text())["services"]
        icons = json.loads((ROOT / "icons.json").read_text())["services"]
        self.assertEqual(set(icons), set(services))
        for item in icons.values():
            self.assertRegex(item["service"], r"^mdi:[a-z0-9-]+$")
