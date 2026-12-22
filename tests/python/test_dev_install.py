# -*- coding: utf-8 -*-
"""Test of tools/dev_install.py: what a game update does to the mod, and how the installer answers it (Python 2.7 and 3, no game).

A game update makes <game>/mods/<new version> with nothing but a readme.txt; a mod is loaded only from the folder of the running version, so
on 2026-12-02 (1.46 -> 1.47) the mod was simply not loaded any more. The installer must fill the new folder with the mod and its libraries.
"""
import os
import shutil
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(HERE)), "tools"))
import dev_install  # noqa: E402


def touch(path, text="x"):
    d = os.path.dirname(path)
    if not os.path.isdir(d):
        os.makedirs(d)
    with open(path, "w") as fh:
        fh.write(text)


class InstallTest(unittest.TestCase):
    def setUp(self):
        self.game = tempfile.mkdtemp(prefix="sc_inst_")
        self.mod = os.path.join(self.game, "dist_mod.mtmod")
        touch(self.mod, "NEW BUILD")
        self._game, self._mod = dev_install.GAME, dev_install.MOD
        dev_install.GAME, dev_install.MOD = self.game, self.mod
        m = os.path.join(self.game, "mods")
        touch(os.path.join(m, "1.44.0.0", "readme.txt"))
        touch(os.path.join(m, "1.45.0.0", "stat_collector.mtmod"), "old45")
        for f in ("stat_collector.mtmod", "net.openwg.gameface_1.0.0.mtmod", "wotstat.chrome-devtools-protocol_1.2.0.mtmod",
                  "someone.ElseMod_1.0.mtmod", "readme.txt"):
            touch(os.path.join(m, "1.46.0.0", f), "old46 " + f)
        touch(os.path.join(m, "1.47.0.0", "readme.txt"))
        touch(os.path.join(m, "configs", "statcollector", "config.json"))

    def tearDown(self):
        dev_install.GAME, dev_install.MOD = self._game, self._mod
        shutil.rmtree(self.game, ignore_errors=True)

    def read(self, *parts):
        with open(os.path.join(self.game, "mods", *parts)) as fh:
            return fh.read()

    def test_a_new_version_folder_gets_the_mod_and_its_libraries_but_not_other_peoples_mods(self):
        dev_install.install()
        self.assertEqual(self.read("1.47.0.0", "stat_collector.mtmod"), "NEW BUILD")
        self.assertEqual(self.read("1.47.0.0", "net.openwg.gameface_1.0.0.mtmod"), "old46 net.openwg.gameface_1.0.0.mtmod")
        self.assertTrue(os.path.isfile(os.path.join(self.game, "mods", "1.47.0.0", "wotstat.chrome-devtools-protocol_1.2.0.mtmod")))
        self.assertFalse(os.path.exists(os.path.join(self.game, "mods", "1.47.0.0", "someone.ElseMod_1.0.mtmod")))
        self.assertEqual(self.read("1.47.0.0", "readme.txt"), "x")             # what the update put there stays

    def test_the_old_folders_that_hold_the_mod_are_updated_too(self):
        dev_install.install()
        self.assertEqual(self.read("1.45.0.0", "stat_collector.mtmod"), "NEW BUILD")
        self.assertEqual(self.read("1.46.0.0", "stat_collector.mtmod"), "NEW BUILD")
        self.assertFalse(os.path.exists(os.path.join(self.game, "mods", "1.44.0.0", "stat_collector.mtmod")))   # never had it: not added

    def test_a_second_run_changes_nothing_new(self):
        dev_install.install()
        with open(os.path.join(self.game, "mods", "1.47.0.0", "net.openwg.gameface_1.0.0.mtmod"), "w") as fh:
            fh.write("kept")
        dev_install.install()
        self.assertEqual(self.read("1.47.0.0", "net.openwg.gameface_1.0.0.mtmod"), "kept")
        self.assertEqual(dev_install.install_into_new_version(), 0)

    def test_the_newest_folder_is_picked_by_version_number_not_by_text(self):
        touch(os.path.join(self.game, "mods", "1.100.0.0", "readme.txt"))     # "1.100" sorts before "1.47" as text
        dev_install.install()
        self.assertTrue(os.path.isfile(os.path.join(self.game, "mods", "1.100.0.0", "stat_collector.mtmod")))
        self.assertFalse(os.path.isfile(os.path.join(self.game, "mods", "1.47.0.0", "stat_collector.mtmod")))

    def test_without_an_older_folder_that_has_the_mod_only_the_mod_is_copied(self):
        shutil.rmtree(os.path.join(self.game, "mods", "1.45.0.0"))
        shutil.rmtree(os.path.join(self.game, "mods", "1.46.0.0"))
        self.assertEqual(dev_install.install_into_new_version(), 1)
        self.assertEqual(self.read("1.47.0.0", "stat_collector.mtmod"), "NEW BUILD")
        self.assertEqual(sorted(os.listdir(os.path.join(self.game, "mods", "1.47.0.0"))), ["readme.txt", "stat_collector.mtmod"])

    def test_one_version_folder_only_is_left_alone(self):
        for v in ("1.44.0.0", "1.45.0.0", "1.46.0.0"):
            shutil.rmtree(os.path.join(self.game, "mods", v))
        self.assertEqual(dev_install.install_into_new_version(), 0)
        self.assertFalse(os.path.exists(os.path.join(self.game, "mods", "1.47.0.0", "stat_collector.mtmod")))


if __name__ == "__main__":
    unittest.main()
