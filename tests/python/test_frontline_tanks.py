# -*- coding: utf-8 -*-
"""Linia fronta: every tank of the owner in a battle (results._my_vehicles), the short list in the index entry, the names of the
battle types 42 and 61. Python 2.7, no game needed.

Run:  %LOCALAPPDATA%\Python27\python.exe tests\python\test_frontline_tanks.py
"""
import os
import sys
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

from statcollector import results  # noqa: E402
from statcollector import storage  # noqa: E402


def tank(dmg, kills, xp):
    return {"damageDealt": dmg, "kills": kills, "xp": xp, "shots": 10, "directHits": 7, "piercings": 5, "spotted": 1, "damageBlockedByArmor": 50}


class MyVehicles(unittest.TestCase):
    def test_several_tanks(self):
        personal = {"avatar": {"team": 2}, 1537: tank(11862, 2, 5000), 3073: tank(4892, 0, 900)}
        vehicles = {111: [{"accountDBID": 7}], 112: [{"accountDBID": 7}], 113: [{"accountDBID": 8}]}
        r = results._my_vehicles(personal, vehicles, 7, {}, None, "win")
        self.assertEqual(len(r["vehicles"]), 2)
        self.assertEqual(sorted(v["damage"] for v in r["vehicles"]), [4892, 11862])
        self.assertEqual(r["lives"], 2)
        self.assertEqual(sorted(v["typeCompDescr"] for v in r["vehicles"]), [1537, 3073])

    def test_one_tank_writes_nothing(self):
        personal = {"avatar": {}, 1537: tank(1000, 1, 100)}
        r = results._my_vehicles(personal, {111: [{"accountDBID": 7}]}, 7, {}, None, "lose")
        self.assertEqual(r, {"vehicles": [], "lives": 0})


class Index(unittest.TestCase):
    def record(self, vehicles, lives):
        return {"id": "1", "startedAt": 5, "map": {"name": "m", "mode": "epic"}, "battleType": u"x", "result": "win",
                "personal": {"accountId": 7, "damage": 11862, "frags": 2, "xp": 5000, "vehicle": {"name": "a", "userName": "A", "tier": 8,
                                                                                               "class": "mediumTank"},
                             "vehicles": vehicles, "lives": lives},
                "teams": {}, "spawn": {}}

    def test_short_list_in_the_index(self):
        vs = [{"name": "a", "userName": "A", "class": "mediumTank", "tier": 8, "damage": 11862, "frags": 2, "xp": 5000},
              {"name": "b", "userName": "B", "class": "heavyTank", "tier": 8, "damage": 4892, "frags": 0, "xp": 900}]
        e = storage._index_entry(self.record(vs, 2), "2026-11/1.json.gz")
        self.assertEqual([t["tankName"] for t in e["tanks"]], ["A", "B"])
        self.assertEqual(e["lives"], 2)
        self.assertEqual(e["dmg"], 11862)

    def test_a_one_tank_battle_has_no_list(self):
        e = storage._index_entry(self.record([], 0), "2026-11/1.json.gz")
        self.assertNotIn("tanks", e)
        self.assertNotIn("lives", e)


class Names(unittest.TestCase):
    def test_new_types(self):
        self.assertEqual(results._BONUS_TYPE_RU[42], u"\u0410\u0440\u043a\u0430\u0434\u0430")
        self.assertEqual(results._BONUS_TYPE_RU[61], u"\u0420\u0430\u0437\u043b\u043e\u043c")
        self.assertEqual(results._BONUS_TYPE_RU[27], u"\u041b\u0438\u043d\u0438\u044f \u0444\u0440\u043e\u043d\u0442\u0430")


if __name__ == "__main__":
    unittest.main()
