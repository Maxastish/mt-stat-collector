# -*- coding: utf-8 -*-
"""The Вылазка data of the Бои list: the two sides in the index entry (storage._skirmish_fields), the Elo of the clans (clan_elo.py: tag -> id -> Elo of division X, cache, queue). Python 2.7, no game and no network needed.

Run:  %LOCALAPPDATA%\\Python27\\python.exe tests\\python\\test_skirmish_elo.py
"""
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
paths.sub = lambda *parts: (lambda d: (os.path.isdir(d) or os.makedirs(d)) and d or d)(os.path.join(TMP, *parts))

from statcollector import storage  # noqa: E402
from statcollector import clan_elo  # noqa: E402
from statcollector import config  # noqa: E402
from statcollector import kttc_api  # noqa: E402


def pl(aid, clan, tier=10, cls="heavyTank", damage=1000):
    return {"accountId": aid, "name": "n" + str(aid), "clan": clan, "tier": tier, "class": cls, "damage": damage}


def battle(mode="assault2", my_team=1):
    return {"id": "1", "startedAt": 1000, "result": "win", "myTeam": my_team, "battleType": u"Вылазка",
            "map": {"name": "m", "mode": mode, "modeName": "x"}, "personal": {"accountId": 1},
            "teams": {"1": {"players": [pl(1, "AAA", damage=4000), pl(2, "AAA", damage=2000), pl(3, "AAA", cls="lightTank", damage=9000)]},
                      "2": {"players": [pl(4, "BBB", tier=8, damage=7000), pl(5, "BBB", damage=3000), pl(6, "BBB", cls="SPG", damage=500)]}}}


class Sides(unittest.TestCase):
    def test_index_fields(self):
        sk = storage._skirmish_fields(battle())["sk"]
        self.assertEqual(sk["c"], ["AAA", "BBB"])
        self.assertEqual(sk["m"], ["1", "2", "3"])
        self.assertEqual(sk["e"], ["4", "5", "6"])

    def test_my_side_is_the_team_of_the_owner(self):
        sk = storage._skirmish_fields(battle(my_team=2))["sk"]
        self.assertEqual(sk["c"], ["BBB", "AAA"])
        self.assertEqual(sk["m"], ["4", "5", "6"])

    def test_other_modes_have_none(self):
        self.assertEqual(storage._skirmish_fields(battle(mode="ctf")), {})
        self.assertEqual(storage._skirmish_fields({}), {})

    def test_the_index_entry_carries_it(self):
        e = storage._index_entry(battle(), "2026-11/1.json.gz")
        self.assertEqual(e["sk"]["c"], ["AAA", "BBB"])
        self.assertNotIn("sk", storage._index_entry(battle(mode="ctf"), "2026-11/1.json.gz"))


class LatestClan(unittest.TestCase):
    """The clan the sprint tables are read for at the start of the client: the newest Вылазка battle that is not old."""
    def setUp(self):
        self._read = storage.read_index

    def tearDown(self):
        storage.read_index = self._read

    def test_the_newest_skirmish_with_a_clan(self):
        import time as _t
        now = _t.time()
        idx = [{"id": "1", "mode": "assault2", "ts": now - 5 * 86400, "acc": "12", "sk": {"c": ["OLD", "X"]}},
               {"id": "2", "mode": "assault2", "ts": now - 3600, "acc": "12", "sk": {"c": ["AAA", "BBB"]}},
               {"id": "3", "mode": "ctf", "ts": now - 60, "acc": "12"}]
        storage.read_index = lambda: idx
        self.assertEqual(storage.latest_skirmish_clan(), ("12", "AAA"))

    def test_an_old_one_or_none_gives_nothing(self):
        import time as _t
        storage.read_index = lambda: [{"id": "1", "mode": "assault2", "ts": _t.time() - 30 * 86400, "acc": "12", "sk": {"c": ["OLD", "X"]}}]
        self.assertEqual(storage.latest_skirmish_clan(), (None, None))
        storage.read_index = lambda: []
        self.assertEqual(storage.latest_skirmish_clan(), (None, None))

    def test_a_battle_without_a_clan_is_skipped(self):
        import time as _t
        now = _t.time()
        storage.read_index = lambda: [{"id": "2", "mode": "assault2", "ts": now - 60, "acc": "12", "sk": {"c": [None, "BBB"]}},
                                      {"id": "1", "mode": "assault2", "ts": now - 600, "acc": "13", "sk": {"c": ["CCC", "BBB"]}}]
        self.assertEqual(storage.latest_skirmish_clan(), ("13", "CCC"))


class Elo(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.docs = {}
        shutil.rmtree(os.path.join(TMP, "cache"), True)

        def fake(url, timeout=10, extra_headers=None):
            self.calls.append(url)
            for key, doc in self.docs.items():
                if key in url:
                    return json.dumps(doc)
            return None
        self._orig = kttc_api._http_get
        kttc_api._http_get = fake
        self._cfg = config.get
        config.get = lambda k, d=None: {"clan_elo_enabled": True, "clan_elo_gap_seconds": 0.5}.get(k, d)
        self._sleep = clan_elo.time.sleep
        clan_elo.time.sleep = lambda s: None

    def tearDown(self):
        kttc_api._http_get = self._orig
        config.get = self._cfg
        clan_elo.time.sleep = self._sleep

    def test_tags_of_a_record(self):
        self.assertEqual(sorted(clan_elo.tags_of_record(battle())), ["AAA", "BBB"])

    def test_find_clan_id_takes_the_exact_tag(self):
        self.docs["autocomplete"] = {"search_autocomplete_result": [
            {"type": "clan", "tag": "ABLI", "id": 1}, {"type": "clan", "tag": "ABLII", "id": 538195}]}
        self.assertEqual(clan_elo.find_clan_id("ABLII"), 538195)
        self.assertEqual(clan_elo.find_clan_id("ablii"), 538195)
        self.assertIsNone(clan_elo.find_clan_id("ZZZ"))
        self.assertIn("search=ABLII", self.calls[0])

    def test_the_queue_keeps_the_order_of_the_caller(self):
        self.docs["autocomplete"] = {"search_autocomplete_result": []}
        clan_elo._pending.clear()
        self.assertEqual(clan_elo.enqueue(["ZZZ", "AAA", "ZZZ", "MMM"]), 3)
        self.assertEqual(clan_elo._q.get_nowait(), ["ZZZ", "AAA", "MMM"])
        clan_elo._pending.clear()

    def test_the_newest_battles_come_first(self):
        old = storage.read_index
        storage.read_index = lambda: [{"ts": 1, "sk": {"c": ["OLD", "X"]}}, {"ts": 9, "sk": {"c": ["NEW", "Y"]}}, {"ts": 5, "sk": {"c": ["MID", "X"]}}]
        try:
            self.assertEqual(storage.skirmish_clan_tags(), ["NEW", "Y", "MID", "X", "OLD"])
        finally:
            storage.read_index = old

    def test_a_failed_request_is_not_a_missing_clan(self):
        # no answer at all (a network error) must not mark the clan as unknown for a week
        clan_elo._process(["ABLII"])
        self.assertNotIn("ABLII", clan_elo.read_cache())
        self.assertEqual(clan_elo.enqueue(["ABLII"]), 1)
        clan_elo._q.get_nowait()
        clan_elo._pending.clear()

    def test_stronghold_numbers(self):
        self.docs["/538195/api/stronghold/"] = {"stronghold": {"esh_10": 1376, "esh_10_rank": 214, "esh_10_last_battle": "2026-11-02T19:01:22"}}
        self.assertEqual(clan_elo.fetch_stronghold(538195), {"esh10": 1376, "rank": 214, "last": "2026-11-02T19:01:22"})
        self.assertIsNone(clan_elo.fetch_stronghold(1))

    def test_a_batch_fills_the_cache_and_is_not_asked_again(self):
        self.docs["autocomplete"] = {"search_autocomplete_result": [{"type": "clan", "tag": "ABLII", "id": 538195}]}
        self.docs["/538195/api/stronghold/"] = {"stronghold": {"esh_10": 1376, "esh_10_rank": 214, "esh_10_last_battle": None}}
        clan_elo._process(["ABLII"])
        c = clan_elo.read_cache()["ABLII"]
        self.assertEqual((c["id"], c["esh10"], c["rank"]), (538195, 1376, 214))
        self.assertEqual(c["history"][0][1], 1376)
        n = len(self.calls)
        self.assertEqual(clan_elo.enqueue(["ABLII"]), 0)       # a reading of today is not asked again
        self.assertEqual(len(self.calls), n)

    def test_a_forced_reading_ignores_the_age_and_keeps_every_value(self):
        self.docs["autocomplete"] = {"search_autocomplete_result": [{"type": "clan", "tag": "ABLII", "id": 538195}]}
        self.docs["/538195/api/stronghold/"] = {"stronghold": {"esh_10": 1376, "esh_10_rank": 214, "esh_10_last_battle": None}}
        clan_elo._pending.clear()
        clan_elo._process(["ABLII"])
        self.assertEqual(clan_elo.enqueue(["ABLII"]), 0)                      # not forced: a reading of today is not asked again
        self.assertEqual(clan_elo.enqueue(["ABLII"], force=True), 1)          # forced: asked again at once
        self.assertEqual(clan_elo._q.get_nowait(), (["ABLII"], True))
        clan_elo._pending.clear()
        clan_elo._process(["ABLII"], True)                                    # the same value again: still a row of the history
        clan_elo._process(["ABLII"], True)
        h = clan_elo.read_cache()["ABLII"]["history"]
        self.assertEqual([r[1] for r in h], [1376, 1376, 1376])

    def test_after_battle_reads_now_and_again_later(self):
        self.docs["autocomplete"] = {"search_autocomplete_result": []}
        clan_elo._pending.clear()
        started = []
        real = clan_elo.threading.Timer

        class FakeTimer(object):
            def __init__(self, delay, fn, args=()):
                started.append((delay, fn, args))

            def setDaemon(self, v):
                pass

            def start(self):
                pass
        clan_elo.threading.Timer = FakeTimer
        try:
            clan_elo.after_battle(["AAA", "BBB"])
        finally:
            clan_elo.threading.Timer = real
        self.assertEqual(clan_elo._q.get_nowait(), (["AAA", "BBB"], True))     # now
        self.assertEqual(len(started), 1)                                       # and a second reading later
        self.assertEqual(started[0][0], clan_elo._AFTER_BATTLE_DELAY)
        self.assertEqual(started[0][2], (["AAA", "BBB"], True))
        clan_elo._pending.clear()
        clan_elo.after_battle([])                                               # no clans: nothing
        self.assertTrue(clan_elo._q.empty())

    def test_a_reading_carries_the_time_of_the_last_battle_of_the_portal(self):
        self.assertEqual(clan_elo._epoch("2026-11-21T19:03:11"), 1795287791)
        self.assertIsNone(clan_elo._epoch(None))
        self.assertIsNone(clan_elo._epoch("garbage"))
        self.docs["autocomplete"] = {"search_autocomplete_result": [{"type": "clan", "tag": "ABLII", "id": 538195}]}
        self.docs["/538195/api/stronghold/"] = {"stronghold": {"esh_10": 1376, "esh_10_rank": 214, "esh_10_last_battle": "2026-11-21T19:03:11"}}
        clan_elo._pending.clear()
        clan_elo._process(["ABLII"], True)
        row = clan_elo.read_cache()["ABLII"]["history"][-1]
        self.assertEqual((row[1], row[2]), (1376, 1795287791))

    def test_a_clan_that_is_not_found_is_kept_and_retried_after_a_week(self):
        self.docs["autocomplete"] = {"search_autocomplete_result": []}
        clan_elo._process(["NOPE"])
        c = clan_elo.read_cache()["NOPE"]
        self.assertIsNone(c["id"])
        self.assertEqual(clan_elo.enqueue(["NOPE"]), 0)
        data = clan_elo.read_cache()
        data["NOPE"]["fetchedAt"] -= 8 * 86400
        clan_elo._write_cache(data)
        self.assertEqual(clan_elo.enqueue(["NOPE"]), 1)
        clan_elo._q.get_nowait()

    def test_switched_off(self):
        config.get = lambda k, d=None: {"clan_elo_enabled": False}.get(k, d)
        self.assertEqual(clan_elo.enqueue(["ABLII"]), 0)


class Kttc(unittest.TestCase):
    def test_the_number_of_battles_is_kept(self):
        ov = kttc_api._extract({"success": True, "data": {"1000": {"BT": 1000, "WN8": 2000, "PW": 55.5, "DMG": 2500}}})
        self.assertEqual(ov["battles"], 1000)
        self.assertEqual(ov["wn8"], 2000)


if __name__ == "__main__":
    unittest.main()
