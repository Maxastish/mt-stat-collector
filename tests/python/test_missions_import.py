# -*- coding: utf-8 -*-
"""missions.py must keep the name `collect` for the collection switch module: a function with that name hid it and `run()` died with
"'function' object has no attribute 'enabled'" on every garage entry (the mission file stood still from 2026-10-26 to 2026-11-20).

Run:  %LOCALAPPDATA%\Python27\python.exe tests\python\test_missions_import.py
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
pkg.VERSION = "0.0.0"
pkg.MOD_ID = "test"
sys.modules["statcollector"] = pkg

from statcollector import missions  # noqa: E402
from statcollector import collect as collect_module  # noqa: E402


class MissionsImportTest(unittest.TestCase):
    def test_collect_is_the_switch_module(self):
        self.assertTrue(hasattr(missions.collect, "enabled"), "missions.collect must be the collect module, not a function")
        self.assertIs(missions.collect, collect_module)

    def test_the_reader_has_its_own_name(self):
        self.assertTrue(callable(missions.collect_quests))

    def test_run_does_not_die_on_the_switch(self):
        # outside the game the hangar reads fail inside run(), which never raises; the point is that it gets past collect.enabled
        try:
            missions.run()
        except AttributeError as e:
            self.fail("run() raised %s" % e)


if __name__ == "__main__":
    unittest.main()
