# -*- coding: utf-8 -*-
"""The account-wide numbers of a tank from its dossier (moe_snapshot.account_stats_of / remember_account_stats / read_account_stats), task 14.
Python 2.7, no game: a fake dossier and a temp data folder.

Run:  %LOCALAPPDATA%\Python27\python.exe tests\python\test_tank_stats.py
"""
import json
import os
import shutil
import sys
import tempfile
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

from statcollector import moe_snapshot  # noqa: E402


class FakeStats(object):
    def __init__(self, b, d):
        self.b, self.d = b, d

    def getBattlesCount(self):
        return self.b

    def getDamageDealt(self):
        return self.d


class FakeDossier(object):
    def __init__(self, b, d):
        self.s = FakeStats(b, d)

    def getRandomStats(self):
        return self.s


class TankStatsTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self._data_dir = moe_snapshot.paths.data_dir
        moe_snapshot.paths.data_dir = lambda: self.dir
        self._same = moe_snapshot._same_account
        moe_snapshot._same_account = lambda: "1"

    def tearDown(self):
        moe_snapshot.paths.data_dir = self._data_dir
        moe_snapshot._same_account = self._same
        shutil.rmtree(self.dir, ignore_errors=True)

    def test_numbers_from_the_dossier(self):
        self.assertEqual(moe_snapshot.account_stats_of(FakeDossier(1200, 2880000)), (1200, 2880000))

    def test_an_unreadable_dossier_gives_nothing(self):
        self.assertEqual(moe_snapshot.account_stats_of(object()), (None, None))
        self.assertEqual(moe_snapshot.account_stats_of(FakeDossier(-1, 5)), (None, None))

    def test_remember_and_read(self):
        self.assertTrue(moe_snapshot.remember_account_stats(u"T30", FakeDossier(100, 250000), "1"))
        self.assertEqual(moe_snapshot.read_account_stats("1")[u"T30"]["b"], 100)
        self.assertEqual(moe_snapshot.read_account_stats("1")[u"T30"]["d"], 250000)

    def test_the_same_reading_is_not_written_again(self):
        self.assertTrue(moe_snapshot.remember_account_stats(u"T30", FakeDossier(100, 250000), "1"))
        self.assertFalse(moe_snapshot.remember_account_stats(u"T30", FakeDossier(100, 250000), "1"))
        self.assertTrue(moe_snapshot.remember_account_stats(u"T30", FakeDossier(101, 252500), "1"))
        self.assertEqual(moe_snapshot.read_account_stats("1")[u"T30"]["b"], 101)

    def test_a_tank_without_random_battles_is_left_out(self):
        self.assertFalse(moe_snapshot.remember_account_stats(u"Event", FakeDossier(0, 0), "1"))
        self.assertEqual(moe_snapshot.read_account_stats("1"), {})

    def test_accounts_do_not_mix(self):
        moe_snapshot.remember_account_stats(u"T30", FakeDossier(100, 250000), "1")
        moe_snapshot.remember_account_stats(u"T30", FakeDossier(5, 5000), "2")
        self.assertEqual(moe_snapshot.read_account_stats("1")[u"T30"]["b"], 100)
        self.assertEqual(moe_snapshot.read_account_stats("2")[u"T30"]["b"], 5)
        self.assertEqual(sorted(moe_snapshot.read_all_account_stats().keys()), ["1", "2"])


if __name__ == "__main__":
    unittest.main()
