# -*- coding: utf-8 -*-
"""Test of tools/check_battle_hitches.py (python 3 only: the tool is a development script, the game's python 2.7 never runs it).

A temporary game folder with a python.log of two battles (a report rebuild inside the first one, none in the second) and their saved records.
"""
import contextlib
import gzip
import io
import json
import os
import shutil
import sys
import tempfile
import time
import unittest

if sys.version_info[0] < 3:
    print("skipped on python 2 (the tool is python 3 only)")
    sys.exit(0)

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(HERE)), "tools"))
import check_battle_hitches as ch  # noqa: E402


def stamp(t):
    ms = int(round((t - int(t)) * 1000))
    return time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(int(t))) + ".%03d" % ms


def log_line(t, msg):
    return "%s: NOTICE: [NOTE] (logs.py, 54) [StatCollector] %s" % (stamp(t), msg)


def write_record(game, uid, t0, fps, start_at):
    d = os.path.join(game, "mods", "configs", "statcollector", "data", "battles", "2026-11")
    os.makedirs(d, exist_ok=True)
    rec = {"id": uid, "map": {"name": "Test"}, "stream": {"extras": {"fps1": [t0, fps], "startAt": start_at}}}
    with gzip.open(os.path.join(d, uid + ".json.gz"), "wb") as fh:
        fh.write(json.dumps(rec).encode("utf-8"))


class CheckTest(unittest.TestCase):
    def setUp(self):
        self.game = tempfile.mkdtemp(prefix="sc_chk_")
        base1 = 1795800000.0
        base2 = base1 + 1000.0
        fps1 = [200] * 120
        fps1[85] = 53                        # the freeze: the second after the "wrote" line, 60 s into the fight
        write_record(self.game, "111", 6.0, fps1, 38.0)
        write_record(self.game, "222", 6.0, [200] * 120, 38.0)
        lines = [log_line(base1, "battle_capture: new arena 111 geometry=x bounds=[]"),
                 log_line(base1 + 84.0, "report_export: wrote D:\\x\\index.html (1 battles in 1 day files)"),
                 log_line(base1 + 87.0, "report_export: 2 lazy file(s) written in 3.00s"),
                 log_line(base2, "battle_capture: new arena 222 geometry=x bounds=[]"),
                 log_line(base2 + 30.0, "report_export: a battle is on, the report rebuild waits for its end"),
                 log_line(base2 + 500.0, "report_export: the battle is over, the held-back report rebuild starts in 20 s"),
                 log_line(base2 + 600.0, "battle_capture: new arena 333 geometry=x bounds=[]")]
        self.log = os.path.join(self.game, "python.log")
        with open(self.log, "w", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")

    def tearDown(self):
        shutil.rmtree(self.game, ignore_errors=True)

    def test_a_rebuild_inside_a_battle_is_found(self):
        rows, n_rebuilds, n_held, n_released = ch.analyse(self.game, self.log)
        by = dict((r["uid"], r) for r in rows)
        self.assertEqual(n_rebuilds, 1)
        self.assertEqual((n_held, n_released), (1, 1))
        self.assertEqual(by["111"]["rebuilds_in_battle"], 1)
        self.assertEqual(by["111"]["rebuilds_in_fight"], 1)
        self.assertEqual(by["111"]["low"], 1)
        self.assertEqual(by["111"]["worst"], 53)
        self.assertEqual(by["222"]["rebuilds_in_battle"], 0)
        self.assertEqual(by["222"]["low"], 0)
        self.assertIn("note", by["333"])             # no saved record: a replay or a battle whose results never came

    def test_exit_code_and_report(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = ch.main(["--game", self.game, "--log", self.log])
        self.assertEqual(code, 1)
        self.assertIn("a rebuild ran inside this battle", out.getvalue())
        # the log without the rebuild lines: all quiet
        with open(self.log, "w", encoding="utf-8") as fh:
            fh.write(log_line(1795800000.0, "battle_capture: new arena 222 geometry=x bounds=[]") + "\n")
        out2 = io.StringIO()
        with contextlib.redirect_stdout(out2):
            code2 = ch.main(["--game", self.game, "--log", self.log])
        self.assertEqual(code2, 0)
        self.assertIn("OK: nothing of the mod's report work ran during a battle", out2.getvalue())


if __name__ == "__main__":
    unittest.main()
