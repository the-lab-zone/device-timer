"""Timer scheduling and lifecycle, independent of Home Assistant."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import asdict, dataclass, replace
from datetime import UTC, datetime, timedelta
import logging
import re
from typing import Protocol
from uuid import UUID, uuid4

MAX_DURATION = 7 * 24 * 60 * 60
MAX_TIMERS = 100
ENTITY_PATTERN = re.compile(r"(?:light|switch)\.[a-z0-9_]+\Z")
_LOGGER = logging.getLogger(__name__)


class TimerError(ValueError):
    """A timer request or registry is invalid."""


class RegistryUncertain(OSError):
    """A committed write could not be confirmed durable."""


def validate_duration(seconds: int) -> None:
    if type(seconds) is not int or not 1 <= seconds <= MAX_DURATION:
        raise TimerError(f"duration_seconds must be an integer between 1 and {MAX_DURATION}")


def validate_entity(entity_id: str) -> None:
    if not isinstance(entity_id, str) or not ENTITY_PATTERN.fullmatch(entity_id):
        raise TimerError("Select one light or switch entity ID")


@dataclass(frozen=True, slots=True)
class Timer:
    revision: str
    entity_id: str
    action: str
    execute_at: datetime
    user_id: str | None = None
    registry_id: str | None = None

    def __post_init__(self) -> None:
        validate_entity(self.entity_id)
        if self.action not in ("turn_on", "turn_off"):
            raise TimerError("action must be turn_on or turn_off")
        if not isinstance(self.execute_at, datetime) or self.execute_at.utcoffset() is None:
            raise TimerError("execute_at must be timezone-aware")
        if not isinstance(self.revision, str):
            raise TimerError("Invalid timer revision")
        try:
            UUID(self.revision)
        except ValueError as exc:
            raise TimerError("Invalid timer revision") from exc
        for value in (self.user_id, self.registry_id):
            if value is not None and (not isinstance(value, str) or not value):
                raise TimerError("Invalid timer identity")

    def to_json(self) -> dict:
        result = asdict(self)
        result["execute_at"] = self.execute_at.astimezone(UTC).isoformat()
        return result

    def public(self) -> dict:
        result = self.to_json()
        result.pop("user_id")
        result.pop("registry_id")
        return result

    @classmethod
    def from_json(cls, data: dict) -> Timer:
        if not isinstance(data, dict):
            raise TimerError("Invalid timer record")
        try:
            return cls(**{**data, "execute_at": datetime.fromisoformat(data["execute_at"])})
        except (KeyError, TypeError, ValueError) as exc:
            raise TimerError("Invalid timer record") from exc


class Storage(Protocol):
    async def load(self) -> list[Timer]: ...
    async def save(self, timers: list[Timer]) -> None: ...


class Scheduler(Protocol):
    def schedule(self, deadline: datetime, action: Callable[[], Awaitable[None]]) -> Callable[[], None]: ...


class TimerManager:
    """Serialize writes and attempts. All methods run on the same event loop."""

    def __init__(
        self,
        storage: Storage,
        scheduler: Scheduler,
        dispatch: Callable[[Timer], Awaitable[None]],
        emit: Callable[[str, Timer, str | None], None],
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self._storage = storage
        self._scheduler = scheduler
        self._dispatch = dispatch
        self._emit = emit
        self._now = now
        self._lock = asyncio.Lock()
        self._timers: dict[str, Timer] = {}
        self._handles: dict[str, Callable[[], None]] = {}
        self._running = False

    async def open(self) -> None:
        async with self._lock:
            if self._running:
                raise TimerError("Timer manager is already open")
            records = await self._storage.load()
            if len(records) > MAX_TIMERS or len({t.entity_id for t in records}) != len(records):
                raise TimerError("Invalid registry: duplicate entity or too many timers")
            now = self._now()
            future = {t.entity_id: t for t in records if t.execute_at > now}
            missed = [t for t in records if t.execute_at <= now]
            if missed:
                await self._storage.save(list(future.values()))
            self._timers = future
            self._running = True
            try:
                for timer in future.values():
                    self._arm(timer)
            except BaseException:
                self._disarm_all()
                self._running = False
                raise
            for timer in missed:
                self._publish("skipped", timer, "missed_deadline")

    async def close(self) -> None:
        async with self._lock:
            self._running = False
            self._disarm_all()
            self._timers.clear()

    def _disarm_all(self) -> None:
        for cancel in self._handles.values():
            cancel()
        self._handles.clear()

    def _require_open(self) -> None:
        if not self._running:
            raise TimerError("Timer manager is not running")

    async def list(self) -> list[Timer]:
        async with self._lock:
            self._require_open()
            return sorted(self._timers.values(), key=lambda t: (t.execute_at, t.entity_id))

    async def start(self, entity_id: str, action: str, seconds: int, *, replace_existing: bool = False,
                    user_id: str | None = None, registry_id: str | None = None) -> Timer:
        validate_duration(seconds)
        validate_entity(entity_id)
        async with self._lock:
            self._require_open()
            existing = self._timers.get(entity_id)
            if existing and not replace_existing:
                raise TimerError("Timer already exists; use replace explicitly")
            if not existing and len(self._timers) >= MAX_TIMERS:
                raise TimerError("Timer limit reached")
            timer = Timer(str(uuid4()), entity_id, action, self._now() + timedelta(seconds=seconds), user_id, registry_id)
            await self._set(timer)
            self._publish("replaced" if existing else "started", timer)
            return timer

    async def extend(self, entity_id: str, seconds: int) -> Timer:
        validate_duration(seconds)
        validate_entity(entity_id)
        async with self._lock:
            self._require_open()
            old = self._required_timer(entity_id)
            now = self._now()
            if old.execute_at <= now:
                raise TimerError("Timer has expired")
            deadline = old.execute_at + timedelta(seconds=seconds)
            if deadline - now > timedelta(seconds=MAX_DURATION):
                raise TimerError("Extended deadline exceeds 7 days")
            timer = replace(old, revision=str(uuid4()), execute_at=deadline)
            await self._set(timer)
            self._publish("extended", timer)
            return timer

    async def cancel(self, entity_id: str) -> Timer:
        validate_entity(entity_id)
        async with self._lock:
            self._require_open()
            old = self._required_timer(entity_id)
            await self._remove(old)
            self._publish("cancelled", old)
            return old

    def _required_timer(self, entity_id: str) -> Timer:
        try:
            return self._timers[entity_id]
        except KeyError as exc:
            raise TimerError("No timer exists for this entity") from exc

    async def _commit(self, proposed: dict[str, Timer]) -> None:
        write = asyncio.ensure_future(self._storage.save(list(proposed.values())))
        try:
            # An executor write cannot be interrupted by cancelling its caller.
            # Finish the transaction before updating callbacks or releasing the lock.
            try:
                await asyncio.shield(write)
            except asyncio.CancelledError:
                await write
        except RegistryUncertain:
            self._running = False
            self._disarm_all()
            raise
        self._timers = proposed

    async def _set(self, timer: Timer) -> None:
        # Schedule while locked. The callback cannot enter until commit finishes.
        # If persistence fails, preserve the old timer and cancel the new handle.
        handle = self._new_handle(timer)
        try:
            await self._commit({**self._timers, timer.entity_id: timer})
        except BaseException:
            handle()
            raise
        self._disarm(timer.entity_id)
        self._handles[timer.entity_id] = handle

    async def _remove(self, timer: Timer) -> None:
        proposed = dict(self._timers)
        del proposed[timer.entity_id]
        await self._commit(proposed)
        self._disarm(timer.entity_id)

    def _disarm(self, entity_id: str) -> None:
        if cancel := self._handles.pop(entity_id, None):
            cancel()

    def _new_handle(self, timer: Timer) -> Callable[[], None]:
        async def expire() -> None:
            await self._expire(timer)
        return self._scheduler.schedule(timer.execute_at, expire)

    def _arm(self, timer: Timer) -> None:
        self._handles[timer.entity_id] = self._new_handle(timer)

    def _publish(self, event: str, timer: Timer, reason: str | None = None) -> None:
        try:
            self._emit(event, timer, reason)
        except Exception:
            _LOGGER.exception("Failed to publish timer event %s", event)

    async def _expire(self, timer: Timer) -> None:
        async with self._lock:
            if not self._running or self._timers.get(timer.entity_id) != timer:
                return
            # The scheduled handle has fired; do not cancel it from within itself.
            self._handles.pop(timer.entity_id, None)
            if self._now() < timer.execute_at:
                self._arm(timer)
                return
            try:
                await self._remove(timer)
            except Exception:
                # Do not dispatch if we cannot consume the record durably.
                # Leave it visible for manual cancellation or replacement.
                _LOGGER.exception("Cannot consume timer %s", timer.revision)
                self._publish("failed", timer, "storage_error")
                return
            try:
                await self._dispatch(timer)
            except Exception:
                _LOGGER.exception("Timer dispatch failed: %s", timer.revision)
                self._publish("failed", timer, "dispatch_error")
                return
            self._publish("completed", timer)
