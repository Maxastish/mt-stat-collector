# -*- coding: utf-8 -*-
"""Unit tests for the checkpoint of the live capture (battle_capture.py) and the numbers a battle left early gets from it
(results.live_stats). Python 2.7, no game needed.

Run:  %LOCALAPPDATA%\Python27\python.exe tests\python\test_partial_live.py
"""
import os
import sys
import types
import json
import shutil
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PKG = os.path.join(os.path.dirname(os.path.dirname(HERE)), "package", "res", "scripts", "client", "statcollector")
sys.dont_write_bytecode = True

pkg = types.ModuleType("statcollector")
pkg.__path__ = [PKG]
pkg.CONFIG_DIRNAME = "StatCollectorTest"
sys.modules["statcollector"] = pkg

from statcollector import logs  # noqa: E402

logs.note = lambda *a, **k: None
logs.warn = lambda *a, **k: None
logs.exception = lambda *a, **k: sys.stderr.write("logs.exception: %r\n" % (a,))

from statcollector import paths  # noqa: E402
TMP = tempfile.mkdtemp()
paths.sub = lambda *parts: (lambda d: (os.path.isdir(d) or os.makedirs(d)) and d or d)(os.path.join(TMP, *parts))

from statcollector import battle_capture  # noqa: E402
from statcollector import results  # noqa: E402


def sample_capture():
    return {
        "arenaUniqueID": 14658338626977432, "startedAt": 1792786072, "playerVehicleID": 77, "team": 1,
        "vehicleIdToAccount": {77: "12002063", 78: "5"}, "vehicleIdToTeam": {77: 1, 78: 2},
        "route": [[1.0, 10.0, 20.0, 1.0], [95.5, 12.0, 25.0, 0.8]], "kills": [], "shots": [[5.0, 1, 2]], "deathAt": None,
        "extras": {
            "feat": {"dmg": 1, "perf": 1},
            "dmg": [[10.0, "d", 78, 300], [20.0, "d", 79, 120, 0, None, 2], [30.0, "b", 78, 90], [31.0, "ra", 78, 55],
                    [40.0, "sp", 78, 0], [41.0, "h", 78, "pen"], [50.0, "h", 78, "ric"], [60.0, "d", 78, 200]],
            "shotShells": [[5.0, 1], [20.0, 1], [41.0, 1]],
            "perf": [[100.0, 90, 120, 20, 30, 50, 0]],
            "fps1": [0, [100] * 120],
        },
    }


class Checkpoint(unittest.TestCase):
    def test_round_trip(self):
        cap = sample_capture()
        battle_capture.save_checkpoint(cap, force=True)
        back = battle_capture.get_exact(14658338626977432)
        self.assertIsNotNone(back)
        self.assertEqual(back["route"][-1][0], 95.5)
        self.assertEqual(back["extras"]["dmg"][0][3], 300)
        self.assertTrue(back["fromCheckpoint"] > 0)
        battle_capture.forget(14658338626977432)
        self.assertIsNone(battle_capture.get_exact(14658338626977432))

    def test_not_written_twice_in_a_row(self):
        cap = sample_capture()
        battle_capture.save_checkpoint(cap, force=True)
        p = os.path.join(TMP, "live", "%s.json" % cap["arenaUniqueID"])
        os.remove(p)
        battle_capture.save_checkpoint(cap)            # inside the interval: no write
        self.assertFalse(os.path.isfile(p))

    def test_unknown_arena(self):
        self.assertIsNone(battle_capture.get_exact(999))


class LiveStats(unittest.TestCase):
    def test_numbers(self):
        st = results.live_stats(sample_capture())
        self.assertEqual(st["damage"], 500)          # 300 + 200; the ally hit (flag 2) is not counted
        self.assertEqual(st["blocked"], 90)
        self.assertEqual(st["assistRadio"], 55)
        self.assertEqual(st["spotted"], 1)
        self.assertEqual(st["hits"], 1)              # the ricochet is not a hit
        self.assertEqual(st["pens"], 1)
        self.assertEqual(st["shots"], 3)
        self.assertEqual(st["duration"], 120)        # the longest series (fps1: 120 s)
        self.assertNotIn("diedAt", st)

    def test_death(self):
        cap = sample_capture()
        cap["deathAt"] = 88.0
        self.assertEqual(results.live_stats(cap)["diedAt"], 88.0)

    def test_nothing_known(self):
        self.assertEqual(results.live_stats(None), {})
        self.assertEqual(results.live_stats({}), {})

    def test_no_damage_feature_leaves_damage_unknown(self):
        cap = sample_capture()
        cap["extras"]["feat"] = {"perf": 1}
        st = results.live_stats(cap)
        self.assertNotIn("damage", st)
        self.assertIn("duration", st)


if __name__ == "__main__":
    try:
        unittest.main(verbosity=1)
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
