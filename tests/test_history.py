from datetime import UTC, datetime
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

from custom_components.device_timer.history import HistoryStore
from custom_components.device_timer.manager import Timer, TimerError


class HistoryTests(unittest.IsolatedAsyncioTestCase):
    async def test_bounded_terminal_history_persists_without_private_identity(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "history.json"
            store = HistoryStore(path)
            timer = Timer(str(uuid4()), "light.room", "turn_off", datetime.now(UTC), "admin", "reg")
            self.assertEqual(await store.list(), [])
            await store.record("started", timer, None)
            self.assertFalse(path.exists())
            with patch("custom_components.device_timer.history.MAX_HISTORY", 2):
                await store.record("completed", timer, None)
                await store.record("failed", timer, "dispatch_error")
                await store.record("cancelled", timer, None)
                records = await HistoryStore(path).list()
                self.assertEqual([entry["event"] for entry in records], ["cancelled", "failed"])
                self.assertEqual(records[1]["reason"], "dispatch_error")
                self.assertTrue(all("user_id" not in entry and "registry_id" not in entry for entry in records))

    async def test_malformed_history_not_overwritten(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "history.json"
            path.write_text("broken json")
            store = HistoryStore(path)
            timer = Timer(str(uuid4()), "light.room", "turn_off", datetime.now(UTC))
            with self.assertRaises(TimerError):
                await store.record("completed", timer, None)
            self.assertEqual(path.read_text(), "broken json")
