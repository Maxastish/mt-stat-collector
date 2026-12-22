# -*- coding: utf-8 -*-
"""The per-battle numbers of the personal missions (ЛБЗ) in the index entry: places in the team (xp, damage, frags, blocked damage),
classes of the destroyed vehicles, capture points, medals; and the backfill that brings older entries to the current version.

Run:  %LOCALAPPDATA%\\Python27\\python.exe tests\\python\\test_mission_fields.py
"""
import gzip
import json
import os
import shutil
import sys
import tempfile
import types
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


def _sub(*parts):
    d = os.path.join(TMP, *parts)
    if not os.path.isdir(d):
        os.makedirs(d)
    return d


paths.sub = _sub
paths.index_file = lambda: os.path.join(TMP, "index.json")

from statcollector import storage  # noqa: E402


def pl(aid, cls="heavyTank", xp=0, damage=0, frags=0, blocked=0):
    return {"accountId": aid, "class": cls, "xp": xp, "damage": damage, "frags": frags, "blocked": blocked}


def battle(kills=None, frags=None, personal=None):
    mine = [pl(1, xp=900, damage=3000, frags=2, blocked=400), pl(2, xp=900, damage=5000, frags=2, blocked=900),
            pl(3, xp=1200, damage=3000, frags=5, blocked=100), pl(4, xp=300, damage=100, frags=0, blocked=0)]
    enemy = [pl(11, "lightTank"), pl(12, "mediumTank"), pl(13, "mediumTank"), pl(14, "SPG")]
    p = {"accountId": 1, "frags": 2 if frags is None else frags, "capturePoints": 40, "droppedCapturePoints": 12,
         "achievements": [{"name": "A", "icon": "shootToKill", "id": 1}, {"name": "B", "icon": "warrior", "id": 2}]}
    p.update(personal or {})
    rec = {"id": "1", "myTeam": 1, "personal": p, "teams": {"1": {"players": mine}, "2": {"players": enemy}}}
    if kills is not None:
        rec["stream"] = {"kills": kills}
    return rec


def kill(victim, mine=True):
    return {"victimAcc": str(victim), "attackerAcc": "1", "mine": mine, "iDied": False}


class Places(unittest.TestCase):
    def test_places_in_my_team_ties_share_the_better_place(self):
        f = storage._mission_fields(battle())
        self.assertEqual(f["xpPos"], 2)       # 1200 is better, 900 shared with the second player
        self.assertEqual(f["dmgPos"], 2)      # only 5000 is better (3000 is shared with the third player)
        self.assertEqual(f["fragsPos"], 2)    # 5 is better; my 2 is shared with player 2
        self.assertEqual(f["blockPos"], 2)    # 900 is better

    def test_version_and_capture_and_medals(self):
        f = storage._mission_fields(battle())
        self.assertEqual(f["mf"], storage._MISSION_FIELDS_VERSION)
        self.assertEqual((f["cap"], f["dcap"]), (40, 12))
        self.assertEqual(f["ach"], ["shootToKill", "warrior"])

    def test_no_medals_is_a_known_empty_list_and_a_missing_key_is_unknown(self):
        self.assertEqual(storage._mission_fields(battle(personal={"achievements": []}))["ach"], [])
        rec = battle()
        del rec["personal"]["achievements"]
        del rec["personal"]["capturePoints"]
        f = storage._mission_fields(rec)
        self.assertNotIn("ach", f)
        self.assertNotIn("cap", f)
        self.assertEqual(f["dcap"], 12)


class KilledClasses(unittest.TestCase):
    def test_distinct_classes_of_my_kills(self):
        k = [kill(11), kill(12), kill(13)]
        self.assertEqual(storage._killed_classes(battle(kills=k, frags=3)), 2)         # light + medium
        k.append(kill(14))
        self.assertEqual(storage._killed_classes(battle(kills=k, frags=4)), 3)

    def test_other_players_kills_and_allies_do_not_count(self):
        k = [kill(11), kill(12, mine=False), kill(2)]                                  # a kill of somebody else, a teamkill
        self.assertEqual(storage._killed_classes(battle(kills=k, frags=1)), 1)

    def test_a_kill_list_shorter_than_the_frags_is_unknown(self):
        self.assertIsNone(storage._killed_classes(battle(kills=[kill(11)], frags=3)))

    def test_no_kill_list_is_unknown_and_zero_kills_is_zero(self):
        self.assertIsNone(storage._killed_classes(battle(kills=None)))
        self.assertEqual(storage._killed_classes(battle(kills=[], frags=0)), 0)
        self.assertNotIn("kcls", storage._mission_fields(battle(kills=None)))
        self.assertEqual(storage._mission_fields(battle(kills=[kill(11), kill(14)], frags=2))["kcls"], 2)


class Backfill(unittest.TestCase):
    def setUp(self):
        shutil.rmtree(TMP, ignore_errors=True)
        os.makedirs(TMP)
        self.old_budget = storage._MISSION_BACKFILL_SECONDS

    def tearDown(self):
        storage._MISSION_BACKFILL_SECONDS = self.old_budget

    def _write(self, bid, ts, v, with_file=True):
        rel = "2026-11/%s.json.gz" % bid
        if with_file:
            d = _sub("battles", "2026-11")
            fh = gzip.open(os.path.join(d, "%s.json.gz" % bid), "wb")
            fh.write(json.dumps(battle(kills=[kill(11)], frags=1)).encode("utf-8"))
            fh.close()
        e = {"id": bid, "file": rel, "ts": ts}
        if v is not None:
            e["mf"] = v
            e["spot"] = 7
        return e

    def _index(self):
        return dict((e["id"], e) for e in json.load(open(paths.index_file(), "rb")))

    def test_older_entries_are_upgraded_newest_first_and_a_call_stops_at_the_budget(self):
        entries = [self._write("a", 100, 1), self._write("b", 300, 1), self._write("c", 200, None), self._write("d", 400, 2)]
        storage._write_json(paths.index_file(), entries)
        storage._MISSION_BACKFILL_SECONDS = -1          # the budget is over at once: every call does one entry
        self.assertEqual(storage.backfill_mission_fields(), 1)
        idx = self._index()
        self.assertEqual(idx["b"]["mf"], 2)             # the newest of the old ones went first
        self.assertEqual(idx["b"]["fragsPos"], 2)
        self.assertEqual(idx["b"]["kcls"], 1)
        self.assertEqual(idx["a"]["mf"], 1)
        self.assertEqual(idx["d"]["mf"], 2)             # already current: untouched
        self.assertNotIn("fragsPos", idx["d"])
        self.assertEqual(storage.backfill_mission_fields(), 1)
        self.assertEqual(storage.backfill_mission_fields(), 1)
        self.assertEqual(storage.backfill_mission_fields(), 0)    # nothing is waiting
        idx = self._index()
        self.assertTrue(all(idx[k]["mf"] == 2 for k in "abcd"))
        self.assertEqual(idx["a"]["spot"], 7)           # a number the new record does not carry is kept, never dropped

    def test_a_missing_file_still_reaches_the_current_version(self):
        storage._write_json(paths.index_file(), [self._write("x", 100, 1, with_file=False)])
        self.assertEqual(storage.backfill_mission_fields(), 1)
        e = self._index()["x"]
        self.assertEqual(e["mf"], 2)
        self.assertEqual(e["spot"], 7)                  # kept
        self.assertNotIn("fragsPos", e)

    def test_a_generous_budget_does_everything_in_one_call(self):
        storage._write_json(paths.index_file(), [self._write(str(i), 100 + i, 1) for i in range(5)])
        storage._MISSION_BACKFILL_SECONDS = 60
        self.assertEqual(storage.backfill_mission_fields(), 5)


if __name__ == "__main__":
    try:
        unittest.main(verbosity=1)
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
