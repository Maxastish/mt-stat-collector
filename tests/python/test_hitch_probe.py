# -*- coding: utf-8 -*-
"""Unit tests for statcollector/hitch_probe.py (Python 2.7 and 3, no game needed).

Run:  %LOCALAPPDATA%\\Python27\\python.exe tests\\python\\test_hitch_probe.py
BigWorld is stubbed; the frame clock is replaced by a fake one so that the gaps are exact.
"""
import json
import os
import shutil
import sys
import tempfile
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
sys.modules["statcollector"] = pkg

from statcollector import config  # noqa: E402
from statcollector import logs  # noqa: E402
from statcollector import paths  # noqa: E402

logs.note = lambda *a, **k: None
logs.warn = lambda *a, **k: None
logs.exception = lambda *a, **k: sys.stderr.write("logs.exception: %r\n" % (a,))

TMP = tempfile.mkdtemp(prefix="sc_hitch_")
DEBUG = os.path.join(TMP, "debug")
os.makedirs(DEBUG)
paths.sub = lambda *parts: os.path.join(TMP, *parts)

bw = types.ModuleType("BigWorld")
bw.entities = {}
bw.callbacks = []
bw.callback = lambda d, f: bw.callbacks.append((d, f))
bw.player = lambda: type("P", (object,), {"arena": type("A", (object,), {"period": 3})})
sys.modules["BigWorld"] = bw

from statcollector import hitch_probe as hp  # noqa: E402

CFG = {"hitch_probe": True, "hitch_probe_stacks": False}
config.get = lambda key, default=None: CFG.get(key, default)


class Clock(object):
    """A fake frame clock: tick(dt) moves it."""
    def __init__(self, t=100.0):
        self.t = t

    def __call__(self):
        return self.t

    def tick(self, dt):
        self.t += dt


class RecorderTest(unittest.TestCase):
    def test_frames_and_longest_gap_per_second(self):
        r = hp.Recorder()
        for t, gap in ((10.1, 0.005), (10.5, 0.006), (10.9, 0.020), (11.2, 0.005)):
            r.add(t, gap)
        d = r.dump()
        self.assertEqual(d["t0"], 10)
        self.assertEqual(d["frames"], [3, 1])
        self.assertEqual(d["maxms"], [20, 5])
        self.assertEqual(d["lostms"], [0, 0])
        self.assertEqual(d["hitches"], [])

    def test_hitch_threshold_and_lost_time(self):
        r = hp.Recorder()
        r.add(5.0, 0.0299)
        r.add(5.1, 0.030)
        r.add(5.2, 0.105)
        d = r.dump()
        self.assertEqual([h[1] for h in d["hitches"]], [30, 105])
        self.assertEqual(d["hitches"][1][0], 5.2)
        # lost time = the part of every gap over 25 ms, rounded per gap: 4.9 -> 5, 5, 80
        self.assertEqual(d["lostms"][0], 5 + 5 + 80)

    def test_seconds_without_frames_are_zero(self):
        r = hp.Recorder()
        r.add(20.0, 0.005)
        r.add(23.5, 0.005)
        self.assertEqual(r.dump()["frames"], [1, 0, 0, 1])

    def test_caps(self):
        r = hp.Recorder(max_hitches=3, max_seconds=5)
        for i in range(10):
            r.add(1.0 + i * 0.01, 0.05)
        self.assertEqual(len(r.hitches), 3)
        self.assertEqual(r.hitches_over, 7)
        r.add(60.0, 0.005)                      # beyond max_seconds: ignored, nothing grows
        self.assertEqual(len(r.frames), 1)
        r.add(0.5, 0.005)                       # before the first second: ignored
        self.assertEqual(r.frames[0], 10)

    def test_entities_sample(self):
        r = hp.Recorder()
        r.add(3.0, 0.005)
        r.sample_entities(3.2, 41)
        r.sample_entities(5.1, 44)
        self.assertEqual(r.dump()["ents"], [41, None, 44])


class StackTest(unittest.TestCase):
    def test_short_name(self):
        self.assertEqual(hp.short_name("scripts/client/Vehicle.py"), "client/Vehicle.py")
        self.assertEqual(hp.short_name("D:\\games\\Tanki\\res\\scripts\\client\\Avatar.py"), "client/Avatar.py")
        self.assertEqual(hp.short_name("one.py"), "one.py")

    def test_frame_lines_innermost_first_and_depth(self):
        def c():
            return hp.frame_lines(sys._getframe(), 3)

        def b():
            return c()

        def a():
            return b()
        lines = a()
        self.assertEqual(len(lines), 3)
        self.assertTrue(lines[0].endswith(" c"))
        self.assertTrue(lines[1].endswith(" b"))
        self.assertTrue(lines[2].endswith(" a"))

    def test_thread_stacks_marks_main_and_mod_threads(self):
        gate = threading.Event()
        ready = threading.Event()
        ns = {"gate": gate, "ready": ready}
        code = compile("def background_job():\n    ready.set()\n    gate.wait(5)\n", "D:/game/mods/statcollector/fake_job.py", "exec")
        exec(code, ns)
        th = threading.Thread(target=ns["background_job"], name="StatCollectorFake")
        th.setDaemon(True)
        th.start()
        try:
            self.assertTrue(ready.wait(2))
            time.sleep(0.05)
            me = threading.current_thread().ident
            names = dict((t.ident, t.name) for t in threading.enumerate())
            res = hp.thread_stacks((), me, names)
            by = dict((r["n"], r) for r in res)
            self.assertEqual(by["StatCollectorFake"]["mod"], 1)
            self.assertEqual(by["StatCollectorFake"]["main"], 0)
            self.assertTrue(any("background_job" in s for s in by["StatCollectorFake"]["st"]))
            main = [r for r in res if r["main"]]
            self.assertEqual(len(main), 1)
            self.assertEqual(res[0]["main"], 1)                      # the main thread is listed first
            skipped = hp.thread_stacks((th.ident,), me, names)
            self.assertFalse(any(r["n"] == "StatCollectorFake" for r in skipped))
        finally:
            gate.set()
            th.join(2)


class LiveTest(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self._real_clock = hp._clock
        hp._clock = self.clock
        del bw.callbacks[:]
        bw.entities.clear()
        for n in os.listdir(DEBUG):
            os.remove(os.path.join(DEBUG, n))
        CFG["hitch_probe_stacks"] = False
        hp._S["st"] = None

    def tearDown(self):
        hp._stop()
        hp._clock = self._real_clock

    def run_frames(self, gaps):
        """Run the registered frame callback once per gap (the callback re-registers itself like BigWorld.callback would)."""
        for g in gaps:
            self.assertTrue(bw.callbacks, "the frame callback did not re-register")
            d, f = bw.callbacks.pop()
            self.clock.tick(g)
            f()

    def test_start_registers_a_frame_callback_and_records_gaps(self):
        hp._start()
        self.assertEqual(len(bw.callbacks), 1)
        self.assertEqual(bw.callbacks[0][0], 0)
        bw.entities.update({1: 1, 2: 2})
        self.run_frames([0.005, 0.005, 0.120, 0.005])
        st = hp._S["st"]
        self.assertEqual(st["beats"], 4)
        self.assertEqual([h[1] for h in st["rec"].hitches], [120])
        self.assertEqual(sum(st["rec"].frames), 4)
        self.assertIn(2, st["rec"].ents)

    def test_a_stopped_probe_stops_the_callback_chain(self):
        hp._start()
        d, f = bw.callbacks.pop()
        hp._stop()
        f()
        self.assertEqual(bw.callbacks, [])

    def test_a_new_battle_replaces_the_old_one(self):
        hp._start()
        first = bw.callbacks.pop()
        hp._start()
        self.assertEqual(len(bw.callbacks), 1)
        first[1]()                                  # the stale chain of the first battle ends here
        self.assertEqual(len(bw.callbacks), 1)

    def test_runaway_callback_falls_back_to_a_delay(self):
        hp._start()
        delays = []
        for _ in range(80):
            d, f = bw.callbacks.pop()
            delays.append(d)
            self.clock.tick(0.00001)               # a callback that comes back at once, every time
            f()
        self.assertEqual(delays[0], 0)
        self.assertTrue(any(d == 0.004 for d in delays), delays[-5:])

    def test_file_written_at_stop_and_old_files_pruned(self):
        for i in range(15):
            open(os.path.join(DEBUG, "hitches_2020010%02d_000000_live.json" % i), "w").write("{}")
        hp._start()
        self.run_frames([0.005, 0.2, 0.005])
        hp._on_period()
        hp._stop()
        names = sorted(n for n in os.listdir(DEBUG) if n.startswith("hitches_"))
        self.assertEqual(len(names), hp.MAX_FILES)
        newest = names[-1]
        self.assertTrue(newest.endswith("_live.json"))
        doc = json.loads(open(os.path.join(DEBUG, newest), "rb").read().decode("utf-8"))
        self.assertEqual(doc["v"], 1)
        self.assertEqual(doc["beats"], 3)
        self.assertEqual(doc["frame"]["hitches"][0][1], 200)
        self.assertEqual(doc["version"], "0.0.test")
        self.assertEqual(doc["periods"][0][1], 3)
        self.assertEqual(doc["kind"], "live")

    def test_off_by_default_nothing_starts(self):
        CFG["hitch_probe"] = False
        try:
            hp._on_ready()
            self.assertEqual(bw.callbacks, [])
            self.assertIsNone(hp._S["st"])
        finally:
            CFG["hitch_probe"] = True

    def test_watchdog_takes_stacks_when_the_frame_callback_is_late(self):
        CFG["hitch_probe_stacks"] = True
        hp._clock = time.time                         # the watchdog sleeps for real: it needs a real clock
        hp._start()
        d, f = bw.callbacks.pop()                      # never called: the "main thread" is stuck
        time.sleep(0.4)
        st = hp._S["st"]
        stalls = list(st["stalls"])
        hp._stop()
        self.assertTrue(stalls, "no stall captured")
        self.assertEqual(stalls[0]["lvl"], 1)
        self.assertTrue(any(s["lvl"] == 2 for s in stalls))
        self.assertTrue(any(t["main"] for t in stalls[0]["th"]))
        self.assertFalse(any(t["n"] == "StatCollectorHitchWatch" for t in stalls[0]["th"]))   # the watchdog does not list itself
        self.assertLess(len(stalls), 5)                # one capture per level, not one per wake-up

    def test_watchdog_stays_quiet_while_frames_come(self):
        CFG["hitch_probe_stacks"] = True
        hp._clock = time.time
        hp._start()
        end = time.time() + 0.3
        while time.time() < end:
            if bw.callbacks:
                d, f = bw.callbacks.pop()
                f()
            time.sleep(0.004)
        stalls = list(hp._S["st"]["stalls"])
        hp._stop()
        self.assertEqual(stalls, [])


def tearDownModule():
    shutil.rmtree(TMP, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
