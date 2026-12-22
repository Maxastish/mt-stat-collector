# -*- coding: utf-8 -*-
"""Unit tests for statcollector/battle_gate.py and for how report_export holds its rebuilds back during a battle (Python 2.7 and 3).

Run:  %LOCALAPPDATA%\\Python27\\python.exe tests\\python\\test_battle_gate.py
Why it exists: on 2026-11-27 every background rebuild of the report inside a battle froze the game for ~0.7 s (see battle_gate.py).
"""
import os
import sys
import threading
import time
import types
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PKG = os.path.join(os.path.dirname(os.path.dirname(HERE)), "package", "res", "scripts", "client", "statcollector")
sys.dont_write_bytecode = True

pkg = types.ModuleType("statcollector")
pkg.__path__ = [PKG]
pkg.CONFIG_DIRNAME = "StatCollectorTest"
pkg.VERSION = "0.0.test"
pkg.MOD_ID = "test"
sys.modules["statcollector"] = pkg

from statcollector import logs  # noqa: E402

logs.note = lambda *a, **k: None
logs.warn = lambda *a, **k: None
logs.exception = lambda *a, **k: sys.stderr.write("logs.exception: %r\n" % (a,))

from statcollector import battle_gate as bg  # noqa: E402
from statcollector import report_export as rx  # noqa: E402


def wait_for(cond, seconds=2.0):
    end = time.time() + seconds
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.01)
    return cond()


class GateTest(unittest.TestCase):
    def setUp(self):
        bg.remove()
        del bg._leave_listeners[:]

    def test_state_follows_the_avatar(self):
        self.assertFalse(bg.in_battle())
        bg.enter()
        self.assertTrue(bg.in_battle())
        bg.leave()
        self.assertFalse(bg.in_battle())

    def test_listeners_run_once_at_the_end_of_a_battle_only(self):
        calls = []
        bg.on_leave(lambda: calls.append(1))
        bg.on_leave(lambda: calls.append(2))
        bg.leave()                       # no battle was on: nothing to announce
        self.assertEqual(calls, [])
        bg.enter()
        bg.leave()
        self.assertEqual(calls, [1, 2])
        bg.leave()
        self.assertEqual(calls, [1, 2])

    def test_a_failing_listener_does_not_stop_the_others_and_registering_twice_is_a_noop(self):
        calls = []

        def bad():
            raise RuntimeError("x")

        def good():
            calls.append("g")
        bg.on_leave(bad)
        bg.on_leave(good)
        bg.on_leave(good)
        bg.enter()
        bg.leave()
        self.assertEqual(calls, ["g"])

    def test_a_lost_leave_event_cannot_hold_the_work_for_ever(self):
        real = bg.time.time
        try:
            now = [1000.0]
            bg.time.time = lambda: now[0]
            bg.enter()
            now[0] += bg.MAX_BATTLE_S - 1
            self.assertTrue(bg.in_battle())
            now[0] += 2
            self.assertFalse(bg.in_battle())
        finally:
            bg.time.time = real

    def test_remove_ends_the_state(self):
        bg.enter()
        bg.remove()
        self.assertFalse(bg.in_battle())


class HoldTest(unittest.TestCase):
    def setUp(self):
        bg.remove()
        self.runs = []
        self._real_write = rx.write_report
        rx.write_report = lambda background=True: self.runs.append(time.time())
        self._real_delay = rx._BATTLE_END_DELAY
        rx._BATTLE_END_DELAY = 0.05
        rx._held[0] = False
        old = rx._delayed[0]
        if old is not None:
            old.cancel()
            rx._delayed[0] = None
        # the module registered its listener at import time; a test of the gate may have cleared the list
        bg.on_leave(rx._after_battle)

    def tearDown(self):
        bg.remove()
        old = rx._delayed[0]
        if old is not None:
            old.cancel()
            rx._delayed[0] = None
        rx.write_report = self._real_write
        rx._BATTLE_END_DELAY = self._real_delay
        rx._held[0] = False

    def test_outside_a_battle_the_rebuild_runs_after_the_delay(self):
        rx.write_report_delayed(0.05)
        self.assertTrue(wait_for(lambda: len(self.runs) == 1))

    def test_calls_collapse_into_one(self):
        rx.write_report_delayed(0.2)
        rx.write_report_delayed(0.05)
        self.assertTrue(wait_for(lambda: len(self.runs) >= 1))
        time.sleep(0.3)
        self.assertEqual(len(self.runs), 1)

    def test_nothing_runs_during_a_battle_and_one_rebuild_follows_its_end(self):
        bg.enter()
        for _ in range(5):                       # the clan reading, the glory points, the notices, the saved battle ...
            rx.write_report_delayed(0.01)
        time.sleep(0.3)
        self.assertEqual(self.runs, [])
        self.assertTrue(rx._held[0])
        bg.leave()
        self.assertTrue(wait_for(lambda: len(self.runs) == 1))
        time.sleep(0.2)
        self.assertEqual(len(self.runs), 1)
        self.assertFalse(rx._held[0])

    def test_a_timer_that_fires_after_a_battle_began_holds_back_again(self):
        rx.write_report_delayed(0.1)
        bg.enter()                               # the battle starts while the timer is running
        time.sleep(0.35)
        self.assertEqual(self.runs, [])
        self.assertTrue(rx._held[0])
        bg.leave()
        self.assertTrue(wait_for(lambda: len(self.runs) == 1))

    def test_no_battle_asked_nothing_runs_after_it(self):
        bg.enter()
        bg.leave()
        time.sleep(0.2)
        self.assertEqual(self.runs, [])

    def test_the_flush_at_exit_runs_at_once_and_forgets_the_hold(self):
        bg.enter()
        rx.write_report_delayed(0.01)
        self.assertTrue(rx._held[0])
        rx.flush_report()
        self.assertEqual(len(self.runs), 1)
        self.assertFalse(rx._held[0])


class PaceTest(unittest.TestCase):
    def setUp(self):
        bg.remove()

    def tearDown(self):
        bg.remove()

    def run_pace(self, throttle):
        done = threading.Event()

        def work():
            rx._pace(throttle)
            done.set()
        th = threading.Thread(target=work)
        th.setDaemon(True)
        th.start()
        return th, done

    def test_the_background_generator_pauses_during_a_battle_and_goes_on_after_it(self):
        bg.enter()
        th, done = self.run_pace(True)
        self.assertFalse(done.wait(0.7))
        bg.leave()
        self.assertTrue(done.wait(2.0))

    def test_a_synchronous_run_never_waits(self):
        bg.enter()
        th, done = self.run_pace(False)
        self.assertTrue(done.wait(1.0))

    def test_stopping_the_mod_frees_a_waiting_generator(self):
        bg.enter()
        th, done = self.run_pace(True)
        self.assertFalse(done.wait(0.3))
        bg.remove()
        self.assertTrue(done.wait(2.0))

    def test_no_battle_no_wait(self):
        th, done = self.run_pace(True)
        self.assertTrue(done.wait(1.0))


if __name__ == "__main__":
    unittest.main()
