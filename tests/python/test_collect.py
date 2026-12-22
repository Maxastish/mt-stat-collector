# -*- coding: utf-8 -*-
"""Unit tests for statcollector/collect.py (what is collected, decided by the dashboard page) and for how a battle capture follows it.
Python 2.7, no game needed.

Run:  %LOCALAPPDATA%\Python27\python.exe tests\python\test_collect.py
"""
import os
import sys
import types
import json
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

from statcollector import config  # noqa: E402
from statcollector import collect  # noqa: E402
from statcollector import ui_prefs  # noqa: E402

PREFS = {}
ui_prefs.get_value = lambda k, d=None: PREFS.get(k, d)


class Collect(unittest.TestCase):
    def setUp(self):
        PREFS.clear()
        config._cfg = dict(config.DEFAULTS)

    def test_nothing_written_collects_everything(self):
        self.assertIsNone(collect.effective_ids())
        self.assertTrue(all(collect.battle_snapshot().values()))
        self.assertTrue(collect.enabled("players_seen"))

    def test_the_pages_list_decides(self):
        PREFS[collect.PREF_KEY] = json.dumps([u"route", u"kills", u"players_seen"])
        snap = collect.battle_snapshot()
        self.assertTrue(snap["route"] and snap["kills"])
        self.assertFalse(snap["ally_routes"])
        self.assertFalse(snap["enemy_spots"])
        self.assertFalse(snap["perf_1s"])
        self.assertTrue(collect.enabled("players_seen"))
        self.assertFalse(collect.enabled("heatmaps"))

    def test_an_item_the_page_does_not_know_yet_stays_on(self):
        # an older page wrote its list without the new item and no list of known items: the new item is not "switched off"
        PREFS[collect.PREF_KEY] = json.dumps([u"route"])
        self.assertTrue(collect.enabled("clan_elo"))
        self.assertFalse(collect.enabled("heatmaps"))
        # a page that writes the list of known items: what it knows and left out is off, what it does not know is on
        PREFS[collect.KNOWN_KEY] = json.dumps([u"route", u"heatmaps", u"clan_elo"])
        self.assertFalse(collect.enabled("clan_elo"))
        PREFS[collect.KNOWN_KEY] = json.dumps([u"route", u"heatmaps"])
        self.assertTrue(collect.enabled("clan_elo"))

    def test_the_old_config_switch_wins(self):
        PREFS[collect.PREF_KEY] = json.dumps([u"dmg_events", u"kttc_stats"])
        config._cfg["capture_damage_events"] = False
        config._cfg["kttc_enabled"] = False
        self.assertFalse(collect.enabled("dmg_events"))
        self.assertFalse(collect.enabled("kttc_stats"))
        self.assertFalse(collect.battle_snapshot()["dmg_events"])

    def test_tracking_off_turns_off_the_whole_battle(self):
        config._cfg["enable_battle_tracking"] = False
        self.assertFalse(any(collect.battle_snapshot().values()))

    def test_extras_off_turns_off_the_extras(self):
        config._cfg["capture_extras"] = False
        snap = collect.battle_snapshot()
        self.assertFalse(snap["dmg_events"] or snap["hp_series"] or snap["perf_1s"])
        self.assertTrue(snap["route"])

    def test_a_broken_list_collects_everything(self):
        PREFS[collect.PREF_KEY] = u"not json"
        self.assertIsNone(collect.effective_ids())
        PREFS[collect.PREF_KEY] = json.dumps({"a": 1})
        self.assertIsNone(collect.effective_ids())

    def test_items_outside_the_list_are_always_on(self):
        PREFS[collect.PREF_KEY] = json.dumps([])
        self.assertTrue(collect.enabled("core_summary"))

    def test_the_catalog_of_the_page_matches(self):
        """the dashboard's catalog (dashboard/tabs/collect.js) must name exactly these items"""
        path = os.path.join(os.path.dirname(os.path.dirname(HERE)), "dashboard", "tabs", "collect.js")
        if not os.path.isfile(path):
            self.skipTest("collect.js not written yet")
        import io
        import re
        src = io.open(path, encoding="utf-8").read()
        ids = set(re.findall(r"\{id:\"([a-z0-9_]+)\",group:", src))
        self.assertEqual(ids, set(collect.ITEMS.keys()), sorted(ids ^ set(collect.ITEMS.keys())))


class BatteleCapture(unittest.TestCase):
    def test_want(self):
        from statcollector import paths  # noqa: F401
        from statcollector import battle_capture
        cap = {"collect": {"route": False, "kills": True}}
        self.assertFalse(battle_capture.want(cap, "route"))
        self.assertTrue(battle_capture.want(cap, "kills"))
        self.assertTrue(battle_capture.want(cap, "shots"))        # not listed = on (an old checkpoint)
        self.assertTrue(battle_capture.want({}, "route"))
        self.assertTrue(battle_capture.want(None, "route"))


if __name__ == "__main__":
    unittest.main(verbosity=1)
