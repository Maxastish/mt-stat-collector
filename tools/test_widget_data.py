# -*- coding: utf-8 -*-
"""The data of the hangar widget (widget_data.build / lines). Python 2.7, no game needed.

Run:  %LOCALAPPDATA%\Python27\python.exe tools\test_widget_data.py
"""
import os
import sys
import time
import types
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PKG = os.path.join(os.path.dirname(HERE), "package", "res", "scripts", "client", "statcollector")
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


if __name__ == "__main__":
    unittest.main()
