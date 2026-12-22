from datetime import UTC, datetime
from pathlib import Path
import tempfile
import unittest
from uuid import uuid4

from custom_components.device_timer.manager import Timer, TimerError
from custom_components.device_timer.storage import JsonStorage


class StorageTests(unittest.IsolatedAsyncioTestCase):
    async def test_round_trip(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "timers.json"
            storage = JsonStorage(path)
            self.assertEqual(await storage.load(), [])
            timer = Timer(str(uuid4()), "switch.socket", "turn_off", datetime.now(UTC), "actor", "registry")
            await storage.save([timer])
            self.assertEqual(await JsonStorage(path).load(), [timer])
            await storage.save([])
            self.assertEqual(await storage.load(), [])

    async def test_corrupt_registry_fails_without_overwrite(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "timers.json"
            for content in ("invalid JSON", '{"version":2,"timers":[]}', '{"version":1,"timers":[{}]}'):
                path.write_text(content)
                with self.assertRaises(TimerError):
                    await JsonStorage(path).load()
                self.assertEqual(path.read_text(), content)

    async def test_v1_registry_compatibility_and_paused_record(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "timers.json"
            storage = JsonStorage(path)
            old = Timer(str(uuid4()), "switch.socket", "turn_off", datetime.now(UTC))
            await storage.save([old])
            self.assertNotIn("paused_seconds", path.read_text())
            self.assertNotIn('"notify"', path.read_text())
            self.assertEqual(await storage.load(), [old])
            paused = Timer(str(uuid4()), "switch.socket", "turn_off", datetime.now(UTC),
                           paused_seconds=30, notify=True)
            await storage.save([paused])
            self.assertEqual(await storage.load(), [paused])
