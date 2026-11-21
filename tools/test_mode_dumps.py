# -*- coding: utf-8 -*-
"""The raw dumps for the design of the records of Линия фронта / Вылазка / Наступление (debug.dump_mode_results) and the bounded log of
service-channel messages (debug.note_service_message). Python 2.7, no game needed.

Run:  %LOCALAPPDATA%\Python27\python.exe tools\test_mode_dumps.py
"""
import json
import os
import shutil
import sys
import tempfile
import types
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PKG = os.path.join(os.path.dirname(HERE), "package", "res", "scripts", "client", "statcollector")
sys.dont_write_bytecode = True

pkg = types.ModuleType("statcollector")
pkg.__path__ = [PKG]
pkg.CONFIG_DIRNAME = "StatCollectorTest"
sys.modules["statcollector"] = pkg

from statcollector import logs  # noqa: E402

logs.note = lambda *a, **k: None
logs.warn = lambda *a, **k: None
logs.exception = lambda *a, **k: sys.stderr.write("logs.exception: %r\n" % (a,))

from statcollector import paths  # noqa: E402
from statcollector import debug  # noqa: E402

TMP = tempfile.mkdtemp()
paths.debug_dir = lambda: TMP


class Dumps(unittest.TestCase):
    def setUp(self):
        for f in os.listdir(TMP):
            os.remove(os.path.join(TMP, f))
        del debug._service_log[:]
        del debug._service_other[:]
        debug._service_loaded[0] = True

    def test_first_five_battles_of_a_mode(self):
        for i in range(8):
            debug.dump_mode_results("skirmish", 1000 + i, {"personal": {"x": i}})
        files = sorted(f for f in os.listdir(TMP) if f.startswith("skirmish_results_"))
        self.assertEqual(len(files), 5)
        data = json.load(open(os.path.join(TMP, files[0])))
        self.assertEqual(data["arena"], 1000)
        self.assertEqual(data["payload"]["personal"]["x"], 0)

    def test_modes_are_kept_apart_and_a_battle_is_not_dumped_twice(self):
        debug.dump_mode_results("epic", 1, {"a": 1})
        debug.dump_mode_results("advance", 1, {"a": 2})
        debug.dump_mode_results("epic", 1, {"a": 3})
        self.assertEqual(sorted(os.listdir(TMP)), ["advance_results_1.json", "epic_results_1.json"])
        self.assertEqual(json.load(open(os.path.join(TMP, "epic_results_1.json")))["payload"]["a"], 1)

    def test_epic_wrapper(self):
        debug.dump_epic_results(7, {"b": 1})
        self.assertTrue(os.path.isfile(os.path.join(TMP, "epic_results_7.json")))

    def test_the_interesting_messages_are_kept_apart_and_longer(self):
        for i in range(80):
            debug.note_service_message(10, {"n": i})          # the repair notices of every battle
        debug.note_service_message(60, {"questIDs": ["a"]})
        debug.note_service_message(131, {"coinsGranted": 25})
        main = json.load(open(os.path.join(TMP, "service_messages.json")))
        other = json.load(open(os.path.join(TMP, "service_messages_other.json")))
        self.assertEqual(len(main), 60)                       # the short log has everything, bounded
        self.assertEqual([m["type"] for m in other], [60, 131])   # the long one has no repair notices

    def test_the_logs_are_read_back_after_a_restart(self):
        debug.note_service_message(60, {"questIDs": ["a"]})
        del debug._service_log[:]
        del debug._service_other[:]
        debug._service_loaded[0] = False                      # a new client start
        debug.note_service_message(131, {"coinsGranted": 25})
        other = json.load(open(os.path.join(TMP, "service_messages_other.json")))
        self.assertEqual([m["type"] for m in other], [60, 131])   # the earlier session's notice is still there

    def test_service_messages_are_bounded(self):
        for i in range(100):
            debug.note_service_message(i, {"text": "x" * 5000, "n": i})
        log = json.load(open(os.path.join(TMP, "service_messages.json")))
        self.assertEqual(len(log), 60)
        self.assertEqual(log[-1]["type"], 99)
        self.assertTrue(all(len(e["data"]) <= 1810 for e in log))

    def test_a_message_without_data(self):
        debug.note_service_message(5, None)
        log = json.load(open(os.path.join(TMP, "service_messages.json")))
        self.assertEqual(log[0]["type"], 5)


if __name__ == "__main__":
    unittest.main()
