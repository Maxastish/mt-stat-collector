# -*- coding: utf-8 -*-
"""The gun marks of Feuerbär / Wilk drawn from the client's 3D models (python 2.7; skipped when no game is installed)."""
import os
import struct
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "package", "res", "scripts", "client"))
from statcollector import game_icons

GAME = os.environ.get("STATCOLLECTOR_GAME_DIR") or "D:/games/Tanki"


def png_size(png):
    return struct.unpack(">II", png[16:24])


class GunMarkTests(unittest.TestCase):
    @unittest.skipUnless(os.path.isfile(os.path.join(GAME, "res", "packages", "gui-part1.pkg")), "no game installed")
    def test_markbox(self):
        import tempfile
        d = tempfile.mkdtemp()
        for name in game_icons.MARKBOX_NAMES:
            png = game_icons._read_markbox(name, d, [GAME])
            self.assertTrue(png and png_size(png) == (game_icons.BOX_W, game_icons.BOX_H), name)

    def test_only_listed_tanks(self):
        self.assertIsNone(game_icons.render_gun_marks("A1_T-34", [GAME]))
        self.assertIsNone(game_icons._read_gunmodel("../evil.png", os.path.join(os.path.dirname(__file__), "_nocache"), [GAME]))

    @unittest.skipUnless(os.path.isfile(os.path.join(GAME, "res", "packages", "particles.pkg")), "no game installed")
    def test_render_both(self):
        for tank in sorted(game_icons.GUN_MARK_TANKS):
            png = game_icons.render_gun_marks(tank, [GAME])
            self.assertTrue(png and png[:8] == b"\x89PNG\r\n\x1a\n", tank)
            w, h = png_size(png)
            self.assertEqual((w, h), (game_icons.BOX_W, game_icons.BOX_H), tank)        # fitted into the fixed 3 : 1 canvas


if __name__ == "__main__":
    unittest.main()
