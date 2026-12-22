# -*- coding: utf-8 -*-
"""The small tank pictures for the tank filter (game_icons kind "tank"; python 3 or 2.7; the pack part is skipped without a game)."""
import os
import struct
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "package", "res", "scripts", "client"))
from statcollector import game_icons

GAME = os.environ.get("STATCOLLECTOR_GAME_DIR") or "D:/games/Tanki"


class TankIconTests(unittest.TestCase):
    def test_candidates(self):
        c = game_icons.candidates("tank", "ussr-R04_T-34.png")
        self.assertEqual(c[0], "gui/maps/icons/vehicle/small/ussr-R04_T-34.png")
        self.assertEqual(game_icons.candidates("tank", "../x.png"), [])

    def test_names(self):
        idx = [{"tank": "ussr:R04_T-34"}, {"tank": "usa:A01_T1_Cunningham"}, {"tank": "ussr:R04_T-34"}, {"tank": ""}, {}]
        self.assertEqual(game_icons.tank_icon_names(idx), ["usa-A01_T1_Cunningham", "ussr-R04_T-34"])

    @unittest.skipUnless(os.path.isfile(os.path.join(GAME, "res", "packages", "gui-part1.pkg")), "no game installed")
    def test_copy(self):
        d = tempfile.mkdtemp()
        done = game_icons.ensure_tankicons(d, ["ussr-R04_T-34"], [GAME])
        self.assertEqual(done, ["ussr-R04_T-34"])
        png = open(os.path.join(d, "tank_ussr-R04_T-34.png"), "rb").read()
        self.assertEqual(struct.unpack(">II", png[16:24]), (124, 31))


if __name__ == "__main__":
    unittest.main()
