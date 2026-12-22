"""Bounded terminal lifecycle history, separate from the live registry."""
from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
import json
from pathlib import Path
from typing import Any

from .manager import Timer, TimerError
from .storage import write_json

MAX_HISTORY = 200
TERMINAL_EVENTS = frozenset(("completed", "cancelled", "failed", "skipped"))


class HistoryStore:
    def __init__(self, path: Path, run_io: Callable[..., Awaitable[Any]] = asyncio.to_thread):
        self.path = path
        self.run_io = run_io
        self.lock = asyncio.Lock()

    def _load(self) -> list[dict]:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return []
        except (ValueError, UnicodeError) as exc:
            raise TimerError("Invalid history JSON") from exc
        if (not isinstance(data, dict) or type(data.get("version")) is not int
                or data["version"] != 1 or not isinstance(data.get("entries"), list)
                or len(data["entries"]) > MAX_HISTORY):
            raise TimerError("Invalid timer history")
        records = []
        for entry in data["entries"]:
            if not isinstance(entry, dict) or not isinstance(entry.get("event"), str) or entry.get("event") not in TERMINAL_EVENTS:
                raise TimerError("Invalid history event")
            timer_data = {key: entry[key] for key in ("revision", "entity_id", "action", "execute_at",
                                                      "paused_seconds", "notify") if key in entry}
            timer = Timer.from_json(timer_data)
            try:
                occurred = datetime.fromisoformat(entry["occurred_at"])
                if occurred.utcoffset() is None:
                    raise ValueError("Missing timezone")
            except (KeyError, TypeError, ValueError) as exc:
                raise TimerError("Invalid history timestamp") from exc
            reason = entry.get("reason")
            if reason is not None and reason not in ("storage_error", "dispatch_error", "missed_deadline"):
                raise TimerError("Invalid history reason")
            records.append({**timer.public(), "event": entry["event"],
                            "occurred_at": occurred.astimezone(UTC).isoformat(),
                            **({"reason": reason} if reason else {})})
        return records

    def _append(self, entry: dict) -> None:
        records = self._load()
        write_json(self.path, {"version": 1, "entries": [entry, *records][:MAX_HISTORY]})

    async def record(self, event: str, timer: Timer, reason: str | None) -> None:
        if event not in TERMINAL_EVENTS:
            return
        entry = {**timer.public(), "event": event, "occurred_at": datetime.now(UTC).isoformat()}
        if reason is not None:
            entry["reason"] = reason
        async with self.lock:
            await self.run_io(self._append, entry)

    async def list(self) -> list[dict]:
        async with self.lock:
            return await self.run_io(self._load)
