# -*- coding: utf-8 -*-
"""The data of the hangar widget (widget_data.build / lines). Python 2.7, no game needed.

Run:  %LOCALAPPDATA%\Python27\python.exe tests\python\test_widget_data.py
"""
import os
import sys
import time
import types
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PKG = os.path.join(os.path.dirname(os.path.dirname(HERE)), "package", "res", "scripts", "client", "statcollector")
sys.dont_write_bytecode = True
pkg = types.ModuleType("statcollector")
pkg.__path__ = [PKG]
sys.modules["statcollector"] = pkg

from statcollector import widget_data  # noqa: E402

NOW = time.mktime((2026, 11, 19, 15, 0, 0, 0, 0, -1))
DAY = time.mktime((2026, 11, 19, 0, 0, 0, 0, 0, -1))


def e(ts, result, dmg, acc="1", **kw):
    d = {"acc": acc, "ts": ts, "result": result, "dmg": dmg, "mapName": u"Карта", "tankName": u"Танк", "battleType": u"Случайный бой"}
    d.update(kw)
    return d


class Build(unittest.TestCase):
    def test_today_and_last(self):
        idx = [e(DAY - 3600, "win", 9000), e(DAY + 100, "win", 3000), e(DAY + 200, "lose", 1000), e(DAY + 300, "win", 2000, acc="2")]
        d = widget_data.build(idx, "1", NOW)
        self.assertEqual(d["recorded"], 3)
        self.assertEqual(d["today"]["battles"], 2)
        self.assertEqual(d["today"]["wins"], 1)
        self.assertEqual(d["today"]["winRate"], 50.0)
        self.assertEqual(d["today"]["avgDamage"], 2000.0)
        self.assertEqual(d["last"]["damage"], 1000)

    def test_no_battles_today(self):
        d = widget_data.build([e(DAY - 10, "win", 100)], "1", NOW)
        self.assertEqual(d["today"]["battles"], 0)
        self.assertIsNone(d["today"]["winRate"])
        self.assertIsNone(d["today"]["avgDamage"])
        self.assertEqual(widget_data.lines(d)[0], (u"Сегодня", u"боёв нет"))

    def test_empty_index(self):
        d = widget_data.build([], "1", NOW)
        self.assertEqual(d["recorded"], 0)
        self.assertIsNone(d["last"])
        self.assertEqual(widget_data.lines(d)[-1], (u"Записано", u"0 боёв"))

    def test_a_battle_left_early_has_no_damage_in_the_average(self):
        d = widget_data.build([e(DAY + 10, "lose", 0, partial=True), e(DAY + 20, "win", 4000)], "1", NOW)
        self.assertEqual(d["today"]["avgDamage"], 4000.0)

    def test_the_plural(self):
        w = widget_data.battles_word
        self.assertEqual([w(n) for n in (0, 1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 111)],
                         [u"боёв", u"бой", u"боя", u"боя", u"боёв", u"боёв", u"боёв", u"боёв", u"бой", u"боя", u"боёв", u"боёв"])

    def test_lines(self):
        idx = [e(DAY + 100, "win", 12345), e(DAY + 200, "lose", 12345)]
        rows = dict(widget_data.lines(widget_data.build(idx, "1", NOW)))
        self.assertEqual(rows[u"Сегодня"], u"2 боя, 50 % побед")
        self.assertEqual(rows[u"Средний урон"], u"12 345")
        self.assertIn(u"поражение", rows[u"Последний бой"])
        self.assertEqual(rows[u"Записано"], u"2 боя")


class ModeRowsTest(unittest.TestCase):
    def idx(self):
        return [
            e(1000, "win", 3000, tank="a:T30", tankName=u"T30", markBefore={"pct": 60.0, "marks": 1}, **{"class": "AT-SPG"}),
            e(2000, "lose", 1000, tank="a:T30", tankName=u"T30", markBefore={"pct": 62.5, "marks": 1}, **{"class": "AT-SPG"}),
            e(3000, "win", 2000, tank="b:X", tankName=u"X", markBefore={"pct": 40.0, "marks": 0}),
            e(1500, "win", 0, battleType=u"Натиск", pts=41),
            e(2500, "lose", 0, battleType=u"Натиск", pts=-26),
            e(2600, "win", 0, battleType=u"Вылазка", mode="assault2", sk={"c": ["PIK4Y", "XX"]}),
            e(2700, "win", 0, battleType=u"Линия фронта", credits=123456),
            e(2800, "win", 5, acc="2"),                          # another account
        ]

    def test_mode_of(self):
        self.assertEqual(widget_data.mode_of({"battleType": u"Случайный бой"}), "random")
        self.assertEqual(widget_data.mode_of({"battleType": u"Бой #5", "mode": "assault2"}), "skirmish")
        self.assertEqual(widget_data.mode_of({"battleType": u"Аркада"}), "other")

    def test_random_rows(self):
        rows = widget_data.last_battles(self.idx(), "1", "random", 5)
        self.assertEqual([r["ts"] for r in rows], [3000, 2000, 1000])               # newest first, only this account and mode
        r = dict(rows[1]["extra"])
        self.assertEqual(r[u"Урон"], u"1 000")
        self.assertEqual(r[u"Отметка"], u"62.5")                                     # no later battle on that tank: the mark before it
        first = dict(rows[2]["extra"])
        self.assertEqual(first[u"Отметка"], u"62.5 +2.5")                            # the next battle of the same tank carries the mark after
        self.assertEqual(rows[2]["tank"], u"T30")
        self.assertEqual(rows[2]["class"], "AT-SPG")

    def test_limit_and_empty(self):
        self.assertEqual(len(widget_data.last_battles(self.idx(), "1", "random", 2)), 2)
        self.assertEqual(widget_data.last_battles(self.idx(), "1", "other", 5), [])
        self.assertEqual(widget_data.last_battles(None, "1", "random", 5), [])
        self.assertEqual(widget_data.last_battles(self.idx(), "1", "random", 0), [])

    def test_comp7_points_signed(self):
        rows = widget_data.last_battles(self.idx(), "1", "comp7", 5)
        self.assertEqual([dict(r["extra"])[u"Очки"] for r in rows], [u"−26", u"+41"])

    def test_skirmish_elo_from_the_clan_cache(self):
        rows = widget_data.last_battles(self.idx(), "1", "skirmish", 5, clans={"PIK4Y": {"esh10": 1140.4}})
        self.assertEqual(dict(rows[0]["extra"])[u"Эло клана"], u"1 140")
        self.assertEqual(widget_data.last_battles(self.idx(), "1", "skirmish", 5)[0]["extra"], [])      # unknown Elo: nothing, not a zero

    def test_frontline_silver(self):
        rows = widget_data.last_battles(self.idx(), "1", "frontline", 5)
        self.assertEqual(dict(rows[0]["extra"])[u"Серебро"], u"123 456")

    def test_fields_are_configurable(self):
        rows = widget_data.last_battles(self.idx(), "1", "random", 5, fields=("damage",))
        self.assertEqual([t for t, _ in rows[0]["extra"]], [u"Урон"])
        rows = widget_data.last_battles(self.idx(), "1", "random", 5, fields=("damage", "points", "bogus"))   # a field of another mode / unknown is ignored
        self.assertEqual([t for t, _ in rows[0]["extra"]], [u"Урон"])
        self.assertEqual(widget_data.last_battles(self.idx(), "1", "random", 5, fields=())[0]["extra"], [])


if __name__ == "__main__":
    unittest.main()
