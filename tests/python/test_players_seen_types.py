# -*- coding: utf-8 -*-
"""players_seen: the counters per battle type (``byType``) that the Игроки tab follows the type tabs with, their removal when a
battle is deleted, and the rebuild of a file that predates them. Python 2.7, no game needed.

Run:  %LOCALAPPDATA%\\Python27\\python.exe tests\\python\\test_players_seen_types.py
"""
import os
import sys
import types
import json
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

from statcollector import storage  # noqa: E402


def battle(bid, btype, result, mode=None, team=1, others=((1, "100", "ally"), (2, "200", "enemy"))):
    teams = {}
    for t, aid, _side in others:
        teams.setdefault(str(t), {"players": []})["players"].append({"accountId": aid, "name": "n" + aid})
    teams.setdefault("1", {"players": []})["players"].append({"accountId": "1", "name": "me"})
    m = {"name": "map"}
    if mode:
        m["mode"] = mode
        m["modeName"] = u"Штурм"
    return {"id": bid, "startedAt": 1000 + int(bid), "result": result, "myTeam": team, "battleType": btype, "map": m,
            "personal": {"accountId": "1"}, "teams": teams}


class ByType(unittest.TestCase):
    def test_counters_per_type(self):
        seen = {}
        storage._apply_players_seen(seen, battle("1", u"A", "win"), "1")
        storage._apply_players_seen(seen, battle("2", u"A", "lose"), "1")
        storage._apply_players_seen(seen, battle("3", u"B", "win"), "1")
        a, e = seen["100"], seen["200"]
        self.assertEqual(a["met"], 3)
        self.assertEqual(a["byType"]["A"], {"met": 2, "ally": 2, "enemy": 0, "wins": 1, "losses": 1, "draws": 0})
        self.assertEqual(a["byType"]["B"]["met"], 1)
        # the enemy of a won battle lost it
        self.assertEqual(e["byType"]["A"], {"met": 2, "ally": 0, "enemy": 2, "wins": 1, "losses": 1, "draws": 0})
        self.assertEqual(e["byType"]["B"]["losses"], 1)
        # the per-type numbers add up to the lifetime ones
        for p in (a, e):
            self.assertEqual(sum(t["met"] for t in p["byType"].values()), p["met"])
            self.assertEqual(sum(t["wins"] for t in p["byType"].values()), p["wins"])

    def test_the_key_is_the_combined_type_like_types(self):
        seen = {}
        storage._apply_players_seen(seen, battle("4", u"A", "win", mode="assault"), "1")
        self.assertEqual(list(seen["100"]["types"].keys()), list(seen["100"]["byType"].keys()))

    def test_unapply_takes_a_battle_out(self):
        tmp = tempfile.mkdtemp()
        seen = {}
        b1, b2 = battle("1", u"A", "win"), battle("2", u"B", "lose")
        storage._apply_players_seen(seen, b1, "1")
        storage._apply_players_seen(seen, b2, "1")
        delta = {}
        storage._apply_players_seen(delta, b2, "1")
        for aid, d in delta.items():
            storage._subtract(seen[aid], d)
        self.assertEqual(seen["100"]["met"], 1)
        self.assertEqual(seen["100"]["byType"]["A"]["met"], 1)
        self.assertEqual(seen["100"]["byType"].get("B", {}).get("met", 0), 0)

    def test_old_labels_become_the_current_ones(self):
        # a record written by an older version says "Бой #29" / "Ваффентрагер. Резонанс"; the index (and the type tabs) say the current name
        seen = {}
        storage._apply_players_seen(seen, battle("1", u"Бой #29", "win"), "1")
        storage._apply_players_seen(seen, battle("2", u"Ваффентрагер. Резонанс", "win"), "1")
        keys = sorted(seen["100"]["byType"].keys())
        self.assertEqual(keys, [u"Ваффентрагер", u"Стальной охотник"])
        self.assertEqual(sorted(seen["100"]["types"].keys()), keys)

    def test_marker_survives_a_deleted_battle(self):
        seen = {}
        b1 = battle("1", u"A", "win")
        storage._apply_players_seen(seen, b1, "1")
        delta = {}
        storage._apply_players_seen(delta, b1, "1")
        for aid, d in delta.items():
            storage._subtract(seen[aid], d)
        self.assertEqual(seen["100"]["tv"], 2)

    def test_old_file_needs_a_rebuild(self):
        self.assertTrue(storage._seen_needs_types({"100": {"met": 1, "types": {"A": 1}}}))
        self.assertTrue(storage._seen_needs_types({"100": {"met": 1, "byType": {}}}))        # per-type counters under the raw labels (tv missing)
        self.assertFalse(storage._seen_needs_types({"100": {"met": 1, "byType": {}, "tv": 2}}))
        self.assertFalse(storage._seen_needs_types({}))
        seen = {}
        storage._apply_players_seen(seen, battle("1", u"A", "win"), "1")
        self.assertFalse(storage._seen_needs_types(seen))


if __name__ == "__main__":
    unittest.main()
