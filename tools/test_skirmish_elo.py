# -*- coding: utf-8 -*-
"""The Вылазка data of the Бои list: the two sides in the index entry (storage._skirmish_fields), the damage counters of players_seen (sk),
the Elo of the clans (clan_elo.py: tag -> id -> Elo of division X, cache, queue). Python 2.7, no game and no network needed.

Run:  %LOCALAPPDATA%\\Python27\\python.exe tools\\test_skirmish_elo.py
"""
import json
import os
import shutil
import sys
import tempfile
import types
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PKG = os.path.join(os.path.dirname(HERE), "package", "res", "scripts", "client", "statcollector")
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


class Damage(unittest.TestCase):
    def test_counters_of_players_seen(self):
        seen = {}
        storage._apply_players_seen(seen, battle(), "1")
        # tier X, no light tanks, no SPGs: player 2 (2000) and player 5 (3000); not 3 (light), 4 (tier VIII), 6 (SPG)
        self.assertEqual(seen["2"]["sk"], {"d": 2000, "n": 1})
        self.assertEqual(seen["5"]["sk"], {"d": 3000, "n": 1})
        for aid in ("3", "4", "6"):
            self.assertNotIn("sk", seen[aid])
        storage._apply_players_seen(seen, battle(), "1")
        self.assertEqual(seen["2"]["sk"], {"d": 4000, "n": 2})

    def test_other_modes_do_not_count(self):
        seen = {}
        storage._apply_players_seen(seen, battle(mode="ctf"), "1")
        self.assertNotIn("sk", seen["2"])

    def test_a_deleted_battle_takes_its_damage_out(self):
        seen = {}
        b = battle()
        storage._apply_players_seen(seen, b, "1")
        storage._apply_players_seen(seen, b, "1")
        delta = {}
        storage._apply_players_seen(delta, b, "1")
        for aid, d in delta.items():
            storage._subtract(seen[aid], d)
        self.assertEqual(seen["2"]["sk"], {"d": 2000, "n": 1})

    def test_an_older_file_is_rebuilt_once(self):
        self.assertTrue(storage._seen_needs_types({"2": {"met": 1, "byType": {}, "tv": 2}}))
        self.assertFalse(storage._seen_needs_types({"2": {"met": 1, "byType": {}, "tv": 3}}))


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
