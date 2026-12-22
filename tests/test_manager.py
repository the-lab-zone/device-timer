from datetime import UTC, datetime, timedelta
import asyncio
import unittest

from custom_components.device_timer.manager import MAX_DURATION, MAX_TIMERS, RegistryUncertain, TimerError, TimerManager


class MemoryStorage:
    def __init__(self):
        self.records = []
        self.error = None

    async def load(self):
        return list(self.records)

    async def save(self, records):
        if self.error:
            raise self.error
        self.records = list(records)


class FakeClock:
    def __init__(self):
        self.now = datetime(2026, 1, 1, tzinfo=UTC)
        self.jobs = []

    def schedule(self, deadline, action):
        job = [deadline, action, False]
        self.jobs.append(job)

        def cancel():
            job[2] = True
        return cancel

    async def advance(self, seconds):
        self.now += timedelta(seconds=seconds)
        for job in list(self.jobs):
            if not job[2] and job[0] <= self.now:
                job[2] = True
                await job[1]()


class ManagerTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.storage = MemoryStorage()
        self.clock = FakeClock()
        self.dispatched = []
        self.events = []
        self.fail_dispatch = False
        self.manager = self.new_manager()
        await self.manager.open()

    def new_manager(self):
        async def dispatch(timer):
            if self.fail_dispatch:
                raise RuntimeError("device unavailable")
            self.dispatched.append(timer)
        return TimerManager(self.storage, self.clock, dispatch,
                            lambda event, timer, reason: self.events.append((event, timer, reason)),
                            lambda: self.clock.now)

    async def asyncTearDown(self):
        await self.manager.close()

    async def test_independent_timers(self):
        first = await self.manager.start("switch.socket", "turn_off", 10)
        second = await self.manager.start("light.room", "turn_on", 20)
        await self.clock.advance(10)
        self.assertEqual(self.dispatched, [first])
        self.assertEqual(await self.manager.list(), [second])
        await self.clock.advance(10)
        self.assertEqual(self.dispatched, [first, second])
        self.assertEqual(self.storage.records, [])

    async def test_replace_and_stale_callback(self):
        await self.manager.start("switch.socket", "turn_off", 10)
        stale = self.clock.jobs[-1][1]
        with self.assertRaises(TimerError):
            await self.manager.start("switch.socket", "turn_on", 20)
        replacement = await self.manager.start("switch.socket", "turn_on", 20, replace_existing=True)
        await self.clock.advance(10)
        await stale()
        self.assertEqual(self.dispatched, [])
        await self.clock.advance(10)
        self.assertEqual(self.dispatched, [replacement])

    async def test_cancel_and_stale_callback(self):
        record = await self.manager.start("switch.socket", "turn_off", 10)
        stale = self.clock.jobs[-1][1]
        self.assertEqual(await self.manager.cancel(record.entity_id), record)
        await self.clock.advance(100)
        await stale()
        self.assertEqual(self.dispatched, [])
        self.assertEqual(self.storage.records, [])

    async def test_extend_preserves_action_and_actor(self):
        original = await self.manager.start("light.room", "turn_off", 10, user_id="user", registry_id="reg")
        await self.clock.advance(5)
        new = await self.manager.extend("light.room", 10)
        self.assertEqual(new.execute_at, original.execute_at + timedelta(seconds=10))
        self.assertEqual(new.user_id, "user")
        self.assertNotEqual(new.revision, original.revision)
        await self.clock.advance(5)
        self.assertEqual(self.dispatched, [])
        await self.clock.advance(10)
        self.assertEqual(self.dispatched, [new])

    async def test_restart_future_and_missed(self):
        missed = await self.manager.start("switch.socket", "turn_on", 10)
        future = await self.manager.start("light.room", "turn_off", 20)
        await self.manager.close()
        await self.clock.advance(15)
        self.manager = self.new_manager()
        await self.manager.open()
        self.assertIn(("skipped", missed, "missed_deadline"), self.events)
        self.assertEqual(await self.manager.list(), [future])
        await self.clock.advance(5)
        self.assertEqual(self.dispatched, [future])

    async def test_concurrent_start_one_wins(self):
        outcomes = await asyncio.gather(*[self.manager.start("light.room", "turn_off", 10) for _ in range(2)], return_exceptions=True)
        self.assertEqual(sum(isinstance(x, TimerError) for x in outcomes), 1)
        self.assertEqual(len(await self.manager.list()), 1)

    async def test_save_failure_does_not_replace_existing(self):
        first = await self.manager.start("light.room", "turn_off", 10)
        self.storage.error = OSError("disk full")
        with self.assertRaises(OSError):
            await self.manager.start("light.room", "turn_on", 20, replace_existing=True)
        self.assertEqual(await self.manager.list(), [first])
        self.storage.error = None
        await self.clock.advance(10)
        self.assertEqual(self.dispatched, [first])

    async def test_failed_consumption_never_dispatches(self):
        timer = await self.manager.start("light.room", "turn_off", 10)
        self.storage.error = OSError("disk full")
        with self.assertLogs("custom_components.device_timer.manager", level="ERROR"):
            await self.clock.advance(10)
        self.assertEqual(self.dispatched, [])
        self.assertIn(("failed", timer, "storage_error"), self.events)
        self.assertEqual(await self.manager.list(), [timer])

    async def test_uncertain_registry_disarms_all(self):
        await self.manager.start("light.room", "turn_off", 10)
        self.storage.error = RegistryUncertain("fsync failed")
        with self.assertRaises(RegistryUncertain):
            await self.manager.start("switch.socket", "turn_on", 20)
        with self.assertRaises(TimerError):
            await self.manager.list()
        await self.clock.advance(30)
        self.assertEqual(self.dispatched, [])

    async def test_dispatch_failure_consumes_record(self):
        timer = await self.manager.start("light.room", "turn_off", 10)
        self.fail_dispatch = True
        with self.assertLogs("custom_components.device_timer.manager", level="ERROR"):
            await self.clock.advance(10)
        self.assertIn(("failed", timer, "dispatch_error"), self.events)
        self.assertEqual(self.storage.records, [])

    async def test_invalid_inputs(self):
        for args in [("climate.room", "turn_off", 10), ("light.room", "toggle", 1), ("light.room", "turn_off", True), ("light.room", "turn_off", 0), ("light.room", "turn_off", MAX_DURATION+1)]:
            with self.subTest(args=args), self.assertRaises(TimerError):
                await self.manager.start(*args)
        await self.manager.start("light.room", "turn_off", MAX_DURATION)
        with self.assertRaises(TimerError):
            await self.manager.extend("light.room", 1)

    async def test_limit(self):
        for i in range(MAX_TIMERS):
            await self.manager.start(f"light.room_{i}", "turn_off", 10)
        with self.assertRaises(TimerError):
            await self.manager.start("light.extra", "turn_off", 10)

    async def test_absolute_deadline_and_bounds(self):
        deadline = self.clock.now + timedelta(seconds=30)
        timer = await self.manager.start("light.room", "turn_off", execute_at=deadline)
        self.assertEqual(timer.execute_at, deadline)
        for bad in (self.clock.now, self.clock.now.replace(tzinfo=None),
                    self.clock.now + timedelta(seconds=MAX_DURATION + 1)):
            with self.assertRaises(TimerError):
                await self.manager.start("switch.socket", "turn_on", execute_at=bad)
        for args in ({"seconds": 10, "execute_at": deadline}, {}):
            with self.assertRaises(TimerError):
                await self.manager.start("switch.socket", "turn_on", **args)
        await self.clock.advance(30)
        self.assertEqual(self.dispatched, [timer])

    async def test_pause_persists_across_restart_and_stale_callback_is_inert(self):
        original = await self.manager.start("light.room", "turn_off", 30, notify=True, user_id="actor")
        stale = self.clock.jobs[-1][1]
        await self.clock.advance(7)
        paused = await self.manager.pause(original.entity_id)
        self.assertEqual(paused.paused_seconds, 23)
        self.assertNotEqual(paused.revision, original.revision)
        self.assertTrue(paused.notify)
        await stale()
        await self.manager.close()
        await self.clock.advance(100)
        self.manager = self.new_manager()
        await self.manager.open()
        self.assertEqual(await self.manager.list(), [paused])
        self.assertEqual(self.dispatched, [])
        with self.assertRaises(TimerError):
            await self.manager.pause(original.entity_id)
        extended = await self.manager.extend(original.entity_id, 12)
        self.assertEqual(extended.paused_seconds, 35)
        resumed = await self.manager.resume(original.entity_id)
        self.assertIsNone(resumed.paused_seconds)
        self.assertEqual(resumed.execute_at, self.clock.now + timedelta(seconds=35))
        self.assertEqual(resumed.user_id, "actor")
        self.assertTrue(resumed.notify)
        with self.assertRaises(TimerError):
            await self.manager.resume(original.entity_id)
        await self.clock.advance(34)
        self.assertEqual(self.dispatched, [])
        await self.clock.advance(1)
        self.assertEqual(self.dispatched, [resumed])

    async def test_batch_atomicity_and_same_deadline(self):
        old = await self.manager.start("light.room", "turn_on", 10)
        targets = {"light.room": None, "switch.socket": "identity"}
        with self.assertRaises(TimerError):
            await self.manager.start_many(targets, "turn_off", 20)
        self.assertEqual(await self.manager.list(), [old])
        self.storage.error = OSError("disk full")
        with self.assertRaises(OSError):
            await self.manager.start_many(targets, "turn_off", 20, replace_existing=True)
        self.assertEqual(await self.manager.list(), [old])
        self.storage.error = None
        new = await self.manager.start_many(targets, "turn_off", 20, replace_existing=True, notify=True)
        self.assertEqual(len(new), 2)
        self.assertEqual(new[0].execute_at, new[1].execute_at)
        self.assertEqual(new[1].registry_id, "identity")
        await self.clock.advance(10)
        self.assertEqual(self.dispatched, [])
        await self.clock.advance(10)
        self.assertEqual(self.dispatched, new)

    async def test_pause_save_failure_leaves_original_armed(self):
        old = await self.manager.start("light.room", "turn_off", 10)
        self.storage.error = OSError("disk full")
        with self.assertRaises(OSError):
            await self.manager.pause(old.entity_id)
        self.storage.error = None
        await self.clock.advance(10)
        self.assertEqual(self.dispatched, [old])

    async def test_paused_cancel_and_max_duration(self):
        record = await self.manager.start("light.room", "turn_off", MAX_DURATION)
        paused = await self.manager.pause(record.entity_id)
        with self.assertRaises(TimerError):
            await self.manager.extend(record.entity_id, 1)
        await self.manager.cancel(record.entity_id)
        await self.clock.advance(MAX_DURATION + 1)
        self.assertEqual(self.dispatched, [])
        self.assertEqual(await self.manager.list(), [])

    async def test_batch_limit_and_invalid_target_do_not_partially_commit(self):
        for i in range(MAX_TIMERS - 1):
            await self.manager.start(f"light.room_{i}", "turn_off", 30)
        before = await self.manager.list()
        with self.assertRaises(TimerError):
            await self.manager.start_many({"switch.a": None, "switch.b": None}, "turn_on", 10)
        with self.assertRaises(TimerError):
            await self.manager.start_many({"switch.a": None, "climate.b": None}, "turn_on", 10)
        self.assertEqual(await self.manager.list(), before)

    async def test_observer_failure_does_not_prevent_dispatch_or_lifecycle_event(self):
        await self.manager.close()
        async def observe(event, timer, reason):
            if event == "completed":
                raise OSError("history disk failure")
        async def dispatch(timer):
            self.dispatched.append(timer)
        self.manager = TimerManager(self.storage, self.clock, dispatch,
                                    lambda event, timer, reason: self.events.append((event, timer, reason)),
                                    lambda: self.clock.now, observe)
        await self.manager.open()
        record = await self.manager.start("light.room", "turn_off", 1)
        with self.assertLogs("custom_components.device_timer.manager", level="ERROR"):
            await self.clock.advance(1)
        self.assertEqual(self.dispatched, [record])
        self.assertIn(("completed", record, None), self.events)
        self.assertEqual(await self.manager.list(), [])
