"""Atomic file persistence for the timer registry."""

from __future__ import annotations

from collections.abc import Callable, Awaitable
import asyncio
import json
import os
from pathlib import Path
import tempfile
from typing import Any

from .manager import RegistryUncertain, Timer, TimerError


class JsonStorage:
    """Keep a versioned registry in the persistent config directory."""

    def __init__(self, path: Path, run_io: Callable[..., Awaitable[Any]] = asyncio.to_thread) -> None:
        self._path = path
        self._run_io = run_io

    async def load(self) -> list[Timer]:
        return await self._run_io(self._load)

    async def save(self, timers: list[Timer]) -> None:
        await self._run_io(self._save, timers)

    def _load(self) -> list[Timer]:
        try:
            with self._path.open(encoding="utf-8") as file:
                data = json.load(file)
        except FileNotFoundError:
            return []
        except (ValueError, UnicodeError) as exc:
            raise TimerError("Invalid timer registry JSON") from exc
        if (not isinstance(data, dict) or type(data.get("version")) is not int
                or data["version"] != 1 or not isinstance(data.get("timers"), list)):
            raise TimerError("Unknown or invalid timer registry format")
        return [Timer.from_json(item) for item in data["timers"]]

    def _save(self, timers: list[Timer]) -> None:
        write_json(self._path, {"version": 1, "timers": [timer.to_json() for timer in timers]})


def write_json(path: Path, data: dict) -> None:
    """Atomically replace a versioned JSON file and confirm its durability."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=".device_timer-", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as file:
            json.dump(data, file)
            file.flush()
            os.fsync(file.fileno())
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)
    # Persist the directory entry on Linux. Failure is visible to the caller.
    try:
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    except OSError as exc:
        raise RegistryUncertain("Cannot confirm registry durability; reload the integration") from exc
