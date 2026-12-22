# -*- coding: utf-8 -*-
"""The backup pruning rule: the newest 3 of the current game version, the single newest of every other version (python 2.7)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "package", "res", "scripts", "client"))
from statcollector import backup


def f(day, ver=None):
    return "statcollector_backup_202610%02d_000001%s.zip" % (day, "_v" + ver if ver else "")


class PruneTests(unittest.TestCase):
    def test_new_version_keeps_the_last_of_each_older_one(self):
        names = [f(1), f(2), f(3), f(10, "1.45.0.0"), f(11, "1.45.0.0"), f(12, "1.45.0.0"), f(13, "1.45.0.0"),
                 f(20, "1.46.0.0"), f(21, "1.46.0.0"), f(22, "1.46.0.0"), f(23, "1.46.0.0"), f(24, "1.46.0.0"),
                 f(28, "1.47.0.0"), "junk.txt"]
        drop = backup.prune_plan(names, "1.47.0.0", 3)
        keep = sorted(n for n in names if n not in drop and n != "junk.txt")
        self.assertEqual(keep, [f(3), f(13, "1.45.0.0"), f(24, "1.46.0.0"), f(28, "1.47.0.0")])

    def test_current_version_keeps_three(self):
        names = [f(d, "1.47.0.0") for d in range(1, 8)] + [f(9, "1.46.0.0")]
        drop = backup.prune_plan(names, "1.47.0.0", 3)
        self.assertEqual(sorted(n for n in names if n not in drop), [f(5, "1.47.0.0"), f(6, "1.47.0.0"), f(7, "1.47.0.0"), f(9, "1.46.0.0")])

    def test_unknown_version_keeps_the_newest_three(self):
        names = [f(d) for d in range(1, 6)]
        self.assertEqual(backup.prune_plan(names, None, 3), [f(1), f(2)])


if __name__ == "__main__":
    unittest.main()
