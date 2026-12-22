# -*- coding: utf-8 -*-
"""The points a battle result carries besides experience and credits (results._points_block): the battle-pass points of the account,
the points of the base fight, the piggy bank. The values are those of a real sprint battle (Вылазка, 2026-11-23 21:16, arena
102203378578519287; data/debug/event_onBattleResultsReceived.json). Python 2.7, no game needed.

Run:  %LOCALAPPDATA%\\Python27\\python.exe tests\\python\\test_points_block.py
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

# the avatar part and the tank of that battle, only the keys that matter here
AVATAR = {"accountDBID": 12002063, "sumPoints": 6426, "availablePoints": 3426, "bpTopPoints": 11, "bpNonChapterPointsDiff": 46,
          "battlePassPoints": 35, "bpBonusPoints": 0, "paragonCoins": 465, "paragonChapter": 2, "crystal": 0, "team": 2,
          "fortClanDBIDs": [458295, 571481], "clanDBID": 571481}
TANK = {"capturePoints": 100, "capturingBase": 1, "droppedCapturePoints": 0, "winPoints": 0, "resourceAbsorbed": 0, "numDefended": 0,
        "flagCapture": 0, "piggyBank": 9103, "damageDealt": 833, "xp": 1124}


class Points(unittest.TestCase):
    def test_a_real_sprint_battle(self):
        p = results._points_block(AVATAR, TANK)
        self.assertEqual(p["bp"], {"sum": 6426, "avail": 3426, "top": 11, "diff": 46, "quest": 35, "bonus": 0, "paragon": 465,
                                   "paragonChapter": 2})
        self.assertEqual(p["fort"], {"capture": 100})              # only what is not zero
        self.assertEqual(p["piggy"], 9103)

    def test_the_points_of_a_battle_are_the_top_and_the_task(self):
        # the numbers of the real results: 11 for the battle + 35 from the daily task = 46 in all
        p = results._points_block(AVATAR, TANK)["bp"]
        self.assertEqual(p["top"] + p["quest"], p["diff"])
        self.assertEqual(p["sum"] - 3000, p["avail"])

    def test_nothing_to_keep(self):
        self.assertIsNone(results._points_block({}, {}))
        self.assertIsNone(results._points_block(None, None))
        self.assertIsNone(results._points_block({"team": 1}, {"damageDealt": 5}))

    def test_booleans_and_text_are_not_numbers(self):
        self.assertIsNone(results._points_block({"sumPoints": True, "bpTopPoints": "11"}, {"capturePoints": False}))

    def test_the_service_channel_form_of_the_task_points(self):
        # the summary message has battlePassPoints as {"vehicles": {"0": 35}}
        p = results._points_block({"battlePassPoints": {"vehicles": {"0": 35}}, "sumPoints": 6426}, {})
        self.assertEqual(p["bp"], {"sum": 6426, "quest": 35})

    def test_the_block_comes_with_the_personal_block(self):
        block, _, _ = results._personal_block(dict(TANK, typeCompDescr=19009, team=2), 12002063, 1, {}, {}, {}, "win", _Expected(),
                                              avatar=AVATAR)
        self.assertEqual(block["points"]["bp"]["sum"], 6426)
        self.assertEqual(block["points"]["fort"]["capture"], 100)
        self.assertEqual(block["points"]["piggy"], 9103)
        block, _, _ = results._personal_block(dict(damageDealt=1, typeCompDescr=19009), 1, 1, {}, {}, {}, "lose", _Expected(), avatar={})
        self.assertNotIn("points", block)                            # a result without any of it has no block

    def test_a_summary_only_battle_keeps_the_points_of_the_message(self):
        data = {"arenaUniqueID": 5, "bonusType": 20, "team": 2, "isWinner": 1, "xp": 1124, "freeXP": 1207, "credits": 91025,
                "sumPoints": 6426, "bpTopPoints": 11, "bpNonChapterPointsDiff": 46, "battlePassPoints": {"vehicles": {"0": 35}},
                "piggyBank": 9103, "playerVehicles": {"19009": {"xp": 1124, "credits": 91025}}}
        payload = results.payload_from_service_channel(data, {})
        av = payload["personal"]["avatar"]
        self.assertEqual(av["sumPoints"], 6426)
        self.assertEqual(av["bpNonChapterPointsDiff"], 46)
        me = payload["personal"][19009]
        self.assertEqual(me["piggyBank"], 9103)
        block, _, _ = results._personal_block(me, 12002063, 1, {}, {}, {}, "win", _Expected(), avatar=av)
        self.assertEqual(block["points"]["bp"]["quest"], 35)
        self.assertEqual(block["points"]["piggy"], 9103)


class _Expected(object):
    """wn8.ExpectedValues stand-in: nothing is covered, so no WN8 is computed."""
    def has(self, tcd):
        return False

    def get(self, tcd):
        return None


if __name__ == "__main__":
    unittest.main()
