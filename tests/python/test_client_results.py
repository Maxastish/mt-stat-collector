# -*- coding: utf-8 -*-
"""Test of statcollector/client_results.py and of how main.py uses it (Python 2.7 and 3, no game).

The client keeps the results of every battle it fetched in <preferences>/battle_results/<base32 "name;day">/<arenaUniqueID>.dat and deletes
the whole folder at the next login (BattleResultsCache.__init__ -> clean()). A session played while the mod was not loaded (2026-12-02: the update
to 1.47 left the mod in the old version folder) leaves its battles only there, so the mod copies the folder at its own start (before the login)
and imports what is not stored a bit after the login.

Run:  %LOCALAPPDATA%\\Python27\\python.exe tests\\python\\test_client_results.py
"""
import base64
import os
import shutil
import sys
import tempfile
import time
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

from statcollector import logs  # noqa: E402

LOG = []
logs.note = lambda m, *a, **k: LOG.append(("note", m.format(*a)))
logs.warn = lambda m, *a, **k: LOG.append(("warn", m.format(*a)))
logs.error = lambda m, *a, **k: LOG.append(("error", m.format(*a)))
logs.exception = lambda m, *a, **k: LOG.append(("exception", m.format(*a)))

from statcollector import client_results as cr  # noqa: E402
from statcollector import main  # noqa: E402

try:
    import cPickle as pickle
except ImportError:  # Python 3
    import pickle

OWNER = u"Maxastish"
# the real folder names of the cache of 2026-12-10 (account "Maxastish", days 20796 and 20797)
F1 = "JVQXQYLTORUXG2B3GIYDOOJW"
F2 = "JVQXQYLTORUXG2B3GIYDOOJX"
UID_A = "27175853311518328"      # start 2026-12-09 23:38:32 UTC
UID_B = "37958158254730215"      # 2026-12-10 00:01:43
UID_C = "45603023947953713"      # 2026-12-10 00:45:37


def folder_for(name, day):
    return base64.b32encode((u"%s;%d" % (name, day)).encode("utf-8")).decode("ascii")


def put(root, folder, uid, size=100):
    d = os.path.join(root, folder)
    if not os.path.isdir(d):
        os.makedirs(d)
    p = os.path.join(d, uid + ".dat")
    with open(p, "wb") as fh:
        fh.write(b"x" * size)
    return p


def pickled(path, version, compact):
    with open(path, "wb") as fh:
        pickle.dump((version, compact), fh, 2)


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="sc_cr_")
        self.src = os.path.join(self.tmp, "client")
        self.dst = os.path.join(self.tmp, "kept")
        os.makedirs(self.src)
        del LOG[:]

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def names(self, root):
        out = []
        for f in sorted(os.listdir(root)):
            d = os.path.join(root, f)
            if os.path.isdir(d):
                out.extend(sorted(f + "/" + n for n in os.listdir(d)))
        return out


class Folder(Base):
    def test_the_real_folder_names_of_the_client_decode(self):
        self.assertEqual(cr.decode_folder(F1), (OWNER, 20796))
        self.assertEqual(cr.decode_folder(F2), (OWNER, 20797))

    def test_a_non_ascii_name_survives(self):
        name = u"Е6аНаТ"
        self.assertEqual(cr.decode_folder(folder_for(name, 20800)), (name, 20800))

    def test_something_that_is_not_a_cache_folder_is_not_decoded(self):
        self.assertEqual(cr.decode_folder("JVQXQYLT"), (None, None))                 # base32 of "12345" - no ';' in it
        self.assertEqual(cr.decode_folder("not base32 !"), (None, None))
        self.assertEqual(cr.decode_folder(base64.b32encode(b"name;abc").decode("ascii")), (None, None))   # day is not a number

    def test_the_start_of_a_battle_is_in_its_id(self):
        self.assertEqual(cr.start_time(UID_A), 1796859512)       # 2026-12-09 23:38:32 UTC, as the game's own log says
        self.assertEqual(cr.start_time("junk"), 0)


class Snapshot(Base):
    def test_only_the_clients_own_files_are_kept_and_the_client_folder_is_left_as_it_was(self):
        put(self.src, F1, UID_A, 7741)
        put(self.src, F2, UID_B, 6328)
        put(self.src, "lowercase_folder", UID_C)                    # not a base32 folder name
        put(self.src, F2, "notdigits")                              # not an arena id
        os.makedirs(os.path.join(self.src, F1, "sub.dat"))          # a directory is not a file
        with open(os.path.join(self.src, F1, "9999.txt"), "wb") as fh:
            fh.write(b"x")
        with open(os.path.join(self.src, F1, "1234.dat"), "wb"):
            pass                                                    # empty
        with open(os.path.join(self.src, F1, "5678.dat"), "wb") as fh:
            fh.write(b"x" * (cr._MAX_DAT + 1))                      # far too big for a results file
        before = self.names(self.src)
        self.assertEqual(cr.snapshot(self.src, self.dst), 2)
        self.assertEqual(self.names(self.dst), [F1 + "/" + UID_A + ".dat", F2 + "/" + UID_B + ".dat"])
        self.assertEqual(self.names(self.src), before)
        with open(os.path.join(self.dst, F1, UID_A + ".dat"), "rb") as fh:
            self.assertEqual(len(fh.read()), 7741)
        self.assertFalse([n for n in self.names(self.dst) if n.endswith(".part")])

    def test_a_second_snapshot_copies_nothing_and_a_changed_file_is_copied_again(self):
        put(self.src, F1, UID_A, 100)
        self.assertEqual(cr.snapshot(self.src, self.dst), 1)
        self.assertEqual(cr.snapshot(self.src, self.dst), 0)
        put(self.src, F1, UID_A, 150)
        self.assertEqual(cr.snapshot(self.src, self.dst), 1)
        with open(os.path.join(self.dst, F1, UID_A + ".dat"), "rb") as fh:
            self.assertEqual(len(fh.read()), 150)

    def test_files_that_the_client_already_deleted_stay_kept(self):
        p = put(self.src, F1, UID_A)
        cr.snapshot(self.src, self.dst)
        os.remove(p)                                                # the next login wipes the client's folder
        self.assertEqual(cr.snapshot(self.src, self.dst), 0)
        self.assertEqual(self.names(self.dst), [F1 + "/" + UID_A + ".dat"])

    def test_no_client_folder_is_not_an_error(self):
        self.assertEqual(cr.snapshot(os.path.join(self.tmp, "nothing"), self.dst), 0)
        self.assertEqual(cr.snapshot(None, self.dst), 0)            # no BigWorld here: the folder is unknown
        self.assertFalse([l for l in LOG if l[0] == "exception"])

    def test_where_the_client_keeps_it(self):
        bw = types.ModuleType("BigWorld")
        bw.getPreferencesFilePath = lambda: u"C:\\Users\\x\\AppData\\Roaming\\Lesta\\MirTankov\\preferences.xml".encode("utf-8")
        sys.modules["BigWorld"] = bw
        try:
            d = cr.client_dir()
        finally:
            del sys.modules["BigWorld"]
        self.assertTrue(d.replace("\\", "/").endswith("MirTankov/battle_results") or d.endswith("battle_results"), d)


class Pending(Base):
    def setUp(self):
        Base.setUp(self)
        put(self.dst, F1, UID_A)
        put(self.dst, F2, UID_C)
        put(self.dst, F2, UID_B)
        put(self.dst, folder_for(u"Е6аНаТ", 20797), "29915338071731568")     # the other account of the player

    def test_the_oldest_battle_comes_first_and_other_accounts_are_left(self):
        todo, counts = cr.pending([], OWNER, self.dst)
        self.assertEqual([u for u, _p in todo], [UID_A, UID_B, UID_C])
        self.assertEqual(counts, {"stored": 0, "foreign": 1, "gave_up": 0})
        self.assertEqual([u for u, _p in cr.pending([], u"Е6аНаТ", self.dst)[0]], ["29915338071731568"])

    def test_a_stored_battle_is_not_imported_again(self):
        todo, counts = cr.pending([UID_B, 12345], OWNER, self.dst)         # the index holds text ids; numbers are tolerated
        self.assertEqual([u for u, _p in todo], [UID_A, UID_C])
        self.assertEqual(counts["stored"], 1)

    def test_nobody_logged_in_imports_nothing(self):
        todo, counts = cr.pending([], None, self.dst)
        self.assertEqual(todo, [])
        self.assertEqual(counts["foreign"], 4)

    def test_a_file_that_fails_three_times_is_given_up_and_a_success_clears_it(self):
        for _ in range(cr.MAX_TRIES):
            cr.note_failure(UID_B, self.dst)
        todo, counts = cr.pending([], OWNER, self.dst)
        self.assertEqual([u for u, _p in todo], [UID_A, UID_C])
        self.assertEqual(counts["gave_up"], 1)
        cr.forget_tries(UID_B, self.dst)
        self.assertEqual([u for u, _p in cr.pending([], OWNER, self.dst)[0]], [UID_A, UID_B, UID_C])

    def test_the_state_file_is_not_taken_for_a_battle(self):
        cr.note_failure(UID_A, self.dst)
        self.assertTrue(os.path.isfile(os.path.join(self.dst, cr._STATE)))
        self.assertEqual(len(cr.pending([], OWNER, self.dst)[0]), 3)


class Wanted(Base):
    def write(self, obj):
        import json
        if not os.path.isdir(self.dst):
            os.makedirs(self.dst)
        with open(os.path.join(self.dst, cr._WANTED), "wb") as fh:
            fh.write(json.dumps(obj).encode("utf-8"))

    def test_the_numbers_of_this_account_that_are_not_stored(self):
        self.write({"accounts": {OWNER: [UID_A, UID_B, UID_C, UID_A, "junk", 12345], u"Е6аНаТ": ["999"]}})
        self.assertEqual(cr.wanted_arenas([UID_B], OWNER, self.dst), [UID_A, UID_C, "12345"])
        self.assertEqual(cr.wanted_arenas([], u"Е6аНаТ", self.dst), ["999"])
        self.assertEqual(cr.wanted_arenas([], u"nobody", self.dst), [])
        self.assertEqual(cr.wanted_arenas([], None, self.dst), [])

    def test_a_number_that_was_asked_for_three_times_is_left_alone(self):
        self.write({"accounts": {OWNER: [UID_A, UID_B]}})
        for _ in range(cr.MAX_TRIES):
            cr.note_failure(UID_A, self.dst)
        self.assertEqual(cr.wanted_arenas([], OWNER, self.dst), [UID_B])

    def test_no_file_or_a_broken_one_is_an_empty_list(self):
        self.assertEqual(cr.wanted_arenas([], OWNER, self.dst), [])
        self.write(["not", "a", "dict"])
        self.assertEqual(cr.wanted_arenas([], OWNER, self.dst), [])
        with open(os.path.join(self.dst, cr._WANTED), "wb") as fh:
            fh.write(b"{broken")
        self.assertEqual(cr.wanted_arenas([], OWNER, self.dst), [])

    def test_the_file_is_not_taken_for_a_battle_and_the_tries_of_stored_battles_are_forgotten(self):
        self.write({"accounts": {OWNER: [UID_A]}})
        cr.note_failure(UID_A, self.dst)
        cr.note_failure(UID_B, self.dst)
        self.assertEqual(cr.pending([], OWNER, self.dst)[0], [])
        cr.prune([UID_A], self.dst)
        self.assertEqual(cr._load_state(self.dst)["tries"], {UID_B: 1})


class Prune(Base):
    def age(self, path, days):
        t = time.time() - days * 86400
        os.utime(path, (t, t))

    def test_stored_files_go_after_two_weeks_and_any_file_after_two_months(self):
        a = put(self.dst, F1, UID_A)       # stored, 20 days old: goes
        b = put(self.dst, F2, UID_B)       # stored, 3 days old: stays
        c = put(self.dst, F2, UID_C)       # not stored, 30 days old: stays (it still has to be imported)
        d = put(self.dst, F2, "11111")     # not stored, 90 days old: goes
        for p, days in ((a, 20), (b, 3), (c, 30), (d, 90)):
            self.age(p, days)
        self.assertEqual(cr.prune([UID_A, UID_B], self.dst), 2)
        self.assertEqual(self.names(self.dst), [F2 + "/" + UID_B + ".dat", F2 + "/" + UID_C + ".dat"])

    def test_an_emptied_folder_is_removed(self):
        a = put(self.dst, F1, UID_A)
        self.age(a, 40)
        cr.prune([UID_A], self.dst)
        self.assertFalse(os.path.isdir(os.path.join(self.dst, F1)))


class Load(Base):
    def setUp(self):
        Base.setUp(self)
        self.acc = types.ModuleType("account_helpers")
        self.acc.__path__ = []
        self.mod = types.ModuleType("account_helpers.BattleResultsCache")
        self.mod.BATTLE_RESULTS_VERSION = 1
        self.mod.convertToFullForm = lambda compact: {"arenaUniqueID": compact[0], "common": {"x": 1}, "players": {}, "vehicles": {}, "avatars": {}, "personal": {}}
        self.acc.BattleResultsCache = self.mod
        sys.modules["account_helpers"] = self.acc
        sys.modules["account_helpers.BattleResultsCache"] = self.mod
        self.path = os.path.join(self.tmp, "1.dat")

    def tearDown(self):
        sys.modules.pop("account_helpers", None)
        sys.modules.pop("account_helpers.BattleResultsCache", None)
        Base.tearDown(self)

    def test_the_clients_own_conversion_is_used(self):
        pickled(self.path, 1, (27175853311518328, b"avatar", b"vehicles", b"other"))
        full = cr.load_full(self.path)
        self.assertEqual(full["arenaUniqueID"], 27175853311518328)

    def test_another_cache_version_is_not_guessed_at(self):
        pickled(self.path, 2, (1, b"", b"", b""))
        self.assertIsNone(cr.load_full(self.path))
        self.assertTrue([l for l in LOG if l[0] == "warn"])

    def test_a_broken_file_is_none_and_never_raises(self):
        with open(self.path, "wb") as fh:
            fh.write(b"not a pickle at all")
        self.assertIsNone(cr.load_full(self.path))
        self.assertIsNone(cr.load_full(os.path.join(self.tmp, "missing.dat")))

    def test_a_conversion_that_raises_is_none(self):
        def boom(compact):
            raise ValueError("meta changed")
        self.mod.convertToFullForm = boom
        pickled(self.path, 1, (1, b"", b"", b""))
        self.assertIsNone(cr.load_full(self.path))

    def test_the_second_import_path_of_the_same_module_is_tried(self):
        del sys.modules["account_helpers.BattleResultsCache"]
        del sys.modules["account_helpers"]
        shared = types.ModuleType("shared_utils")
        shared.__path__ = []
        shared_acc = types.ModuleType("shared_utils.account_helpers")
        shared_acc.__path__ = []
        shared_acc.BattleResultsCache = self.mod
        shared.account_helpers = shared_acc
        sys.modules["shared_utils"] = shared
        sys.modules["shared_utils.account_helpers"] = shared_acc
        sys.modules["shared_utils.account_helpers.BattleResultsCache"] = self.mod
        try:
            pickled(self.path, 1, (5, b"", b"", b""))
            self.assertEqual(cr.load_full(self.path)["arenaUniqueID"], 5)
        finally:
            for n in ("shared_utils", "shared_utils.account_helpers", "shared_utils.account_helpers.BattleResultsCache"):
                sys.modules.pop(n, None)


class WhoIsLoggedIn(unittest.TestCase):
    def tearDown(self):
        sys.modules.pop("BigWorld", None)

    def test_the_account_name_is_text(self):
        bw = types.ModuleType("BigWorld")
        bw.player = lambda: types.SimpleNamespace(name=u"Е6аНаТ".encode("utf-8")) if hasattr(types, "SimpleNamespace") else type("P", (), {"name": u"Е6аНаТ".encode("utf-8")})()
        sys.modules["BigWorld"] = bw
        self.assertEqual(cr.current_account_name(), u"Е6аНаТ")

    def test_nobody_is_none(self):
        bw = types.ModuleType("BigWorld")
        bw.player = lambda: None
        sys.modules["BigWorld"] = bw
        self.assertIsNone(cr.current_account_name())


# ---------------------------------------------------------------------------
# main.py: the import in the garage
# ---------------------------------------------------------------------------

class Wiring(Base):
    """main._import_cached_results / _import_next_cached with everything outside the game replaced; callbacks run from a queue."""

    def setUp(self):
        Base.setUp(self)
        self.queue = []
        self.handled = []
        self.toasts = []
        self.reports = []
        self.moe = []
        self.enriched = []
        self.saved_ids = []
        self.in_battle = [False]
        self.keep = os.path.join(self.tmp, "keep")
        self.patched = []

        def patch(obj, name, value):
            self.patched.append((obj, name, getattr(obj, name, None), hasattr(obj, name)))
            setattr(obj, name, value)

        self.patch = patch
        patch(main, "_schedule", lambda delay, fn: self.queue.append((delay, fn)))
        patch(main.battle_gate, "in_battle", lambda: self.in_battle[0])
        patch(main.ingame_dashboard, "_in_lobby", lambda: True)
        patch(main.client_results, "current_account_name", lambda: OWNER)
        patch(main.client_results, "keep_dir", lambda: self.keep)
        patch(main.missing, "_index_ids", lambda: list(self.saved_ids))
        patch(main.results_mod, "normalize_payload", lambda *a: a[0])
        patch(main.results_mod, "parse", lambda payload, expected, capture=None, my_account_id=None: {
            "id": str(payload["arenaUniqueID"]), "result": "win", "map": {"name": u"Карта"}, "personal": {"damage": 1000}, "teams": {"1": {"players": [{"accountId": 5}]}}})
        patch(main.expected, "get", lambda: None)
        patch(main.storage, "save_battle", lambda rec: self.saved_ids.append(rec["id"]) or True)
        patch(main.kttc_api, "enrich_accounts", lambda ids: self.enriched.append(sorted(ids)))
        patch(main.battle_capture, "get", lambda uid: None)
        patch(main.battle_capture, "forget", lambda uid: None)
        patch(main.debug, "dump_first_result", lambda payload: None)
        patch(main, "_notify", lambda text, good=True: self.toasts.append(text))
        patch(main, "_refresh_report_soon", lambda seconds=12.0: self.reports.append(seconds))
        patch(main, "_remember_moe_tank", lambda rec: self.moe.append(rec["id"]))
        patch(main, "_is_replay_playback", lambda: False)
        patch(main, "_started", True)
        self.fulls = {}

        def load_full(path):
            uid = os.path.basename(path)[:-4]
            return self.fulls.get(uid)

        patch(main.client_results, "load_full", load_full)
        main._seen_arenas.clear()
        main._cache_import.update(asked=set(), todo=[], done=0, failed=0, running=False, tries=0)

    def tearDown(self):
        for obj, name, old, had in reversed(self.patched):
            if had:
                setattr(obj, name, old)
            else:
                delattr(obj, name)
        main._seen_arenas.clear()
        Base.tearDown(self)

    def kept(self, *uids, **kw):
        for u in uids:
            put(self.keep, kw.get("folder", F1), u)
            self.fulls[u] = {"arenaUniqueID": int(u)}

    def drain(self, limit=50, bounded=False):
        delays = []
        while self.queue and limit:
            limit -= 1
            delay, fn = self.queue.pop(0)
            delays.append(delay)
            fn()
        if not bounded:
            self.assertFalse(self.queue, "the callbacks never ran out")
        return delays

    def test_the_battles_are_imported_one_by_one_with_one_toast_and_one_report_rebuild(self):
        self.kept(UID_A, UID_B, UID_C)
        main._import_cached_results()
        self.drain()
        self.assertEqual(self.saved_ids, [UID_A, UID_B, UID_C])                  # the oldest first
        self.assertEqual(sorted(main._seen_arenas), sorted(int(u) for u in (UID_A, UID_B, UID_C)))
        self.assertEqual(len(self.toasts), 1)
        self.assertIn(u"3", self.toasts[0])
        self.assertEqual(self.reports, [5.0])
        self.assertEqual(self.moe, [])                                            # the tank of an old battle is not read for the marks of excellence
        self.assertEqual(len(self.enriched), 3)                                   # the roster of every battle goes to the stat service as for a live one
        self.assertFalse(main._cache_import["running"])
        self.assertTrue([l for l in LOG if l[0] == "note" and "3 battle(s) imported" in l[1]])

    def test_nothing_is_imported_during_a_battle_and_the_rest_waits_for_its_end(self):
        self.kept(UID_A, UID_B)
        self.in_battle[0] = True
        main._import_cached_results()
        self.assertEqual([d for d, _f in self.queue], [30.0])
        delay, fn = self.queue.pop(0)
        fn()                                                                      # still in battle
        self.assertEqual(self.saved_ids, [])
        self.assertEqual([d for d, _f in self.queue], [30.0])
        self.in_battle[0] = False
        self.drain()
        self.assertEqual(self.saved_ids, [UID_A, UID_B])

    def test_a_battle_that_starts_in_the_middle_stops_the_import_until_it_is_over(self):
        self.kept(UID_A, UID_B)
        main._import_cached_results()
        delay, fn = self.queue.pop(0)
        fn()                                                                      # first battle imported
        self.assertEqual(self.saved_ids, [UID_A])
        self.in_battle[0] = True
        self.drain(limit=1, bounded=True)                                         # the next step finds a battle
        self.assertEqual(self.saved_ids, [UID_A])
        self.assertEqual([d for d, _f in self.queue], [30.0])
        self.in_battle[0] = False
        self.drain()
        self.assertEqual(self.saved_ids, [UID_A, UID_B])

    def test_a_file_that_cannot_be_read_is_counted_and_does_not_stop_the_others(self):
        self.kept(UID_A, UID_B, UID_C)
        del self.fulls[UID_B]
        main._import_cached_results()
        self.drain()
        self.assertEqual(self.saved_ids, [UID_A, UID_C])
        self.assertEqual(main._cache_import["failed"], 1)
        self.assertTrue([l for l in LOG if l[0] == "warn" and UID_B in l[1]])
        for _ in range(cr.MAX_TRIES - 1):                                         # the next starts try again, then it is left alone
            main._cache_import["running"] = False
            self.saved_ids[:] = [UID_A, UID_C]
            main._import_cached_results()
            self.drain()
        main._cache_import["running"] = False
        del LOG[:]
        main._import_cached_results()
        self.drain()
        self.assertTrue([l for l in LOG if "1 given up" in l[1]])

    def test_a_battle_the_parser_gives_nothing_for_is_a_failure_and_not_an_import(self):
        self.kept(UID_A, UID_B)
        calls = []
        self.patch(main.results_mod, "parse", lambda payload, *a, **k: None if payload["arenaUniqueID"] == int(UID_A) else {
            "id": str(payload["arenaUniqueID"]), "result": "win", "map": {}, "personal": {}, "teams": {}})
        main._import_cached_results()
        self.drain()
        self.assertEqual(self.saved_ids, [UID_B])
        self.assertEqual((main._cache_import["done"], main._cache_import["failed"]), (1, 1))
        self.assertEqual(cr._load_state(self.keep)["tries"], {UID_A: 1})
        self.assertTrue([t for t in self.toasts if u"добавлено" in t and u"1" in t])      # the summary counts only the saved one

    def test_a_battle_that_could_not_be_written_is_not_counted_and_may_be_tried_again(self):
        self.kept(UID_A)
        self.patch(main.storage, "save_battle", lambda rec: None)
        main._import_cached_results()
        self.drain()
        self.assertEqual((main._cache_import["done"], main._cache_import["failed"]), (0, 1))
        self.assertNotIn(int(UID_A), main._seen_arenas)                             # _handle took it back: the next delivery may save it
        self.assertEqual(self.toasts, [])

    def write_wanted(self, uids, name=OWNER):
        import json
        if not os.path.isdir(self.keep):
            os.makedirs(self.keep)
        with open(os.path.join(self.keep, cr._WANTED), "wb") as fh:
            fh.write(json.dumps({"accounts": {name: uids}}).encode("utf-8"))

    def test_battles_known_only_by_their_number_are_asked_from_the_server_a_few_starts_in_a_row(self):
        asked = []
        self.patch(main, "_try_pull_battle_results", lambda uid: asked.append(uid))
        self.write_wanted([UID_A, UID_B])
        self.saved_ids.append(UID_B)                                              # stored: not asked
        for _ in range(cr.MAX_TRIES + 2):
            main._import_cached_results()
            self.drain()
        self.assertEqual(asked, [int(UID_A)] * cr.MAX_TRIES)                      # one ask per start, then it is left alone
        self.assertEqual(cr._load_state(self.keep)["tries"], {UID_A: cr.MAX_TRIES})
        self.assertTrue([l for l in LOG if l[0] == "note" and "asking the server for 1 battle(s)" in l[1] and UID_A in l[1]])

    def test_the_numbers_of_another_account_are_not_asked_for(self):
        asked = []
        self.patch(main, "_try_pull_battle_results", lambda uid: asked.append(uid))
        self.write_wanted([UID_A], name=u"Е6аНаТ")
        main._import_cached_results()
        self.drain()
        self.assertEqual(asked, [])
        self.assertEqual(cr._load_state(self.keep)["tries"], {})

    def test_what_is_stored_or_already_seen_is_not_imported(self):
        self.kept(UID_A, UID_B, UID_C)
        self.saved_ids.append(UID_A)                                              # in the index
        main._seen_arenas.add(int(UID_B))                                         # saved a moment ago by the live path
        main._import_cached_results()
        self.drain()
        self.assertEqual(self.saved_ids, [UID_A, UID_C])
        self.assertEqual(len(self.handled), 0)

    def test_files_of_the_other_account_stay_for_its_own_login(self):
        put(self.keep, folder_for(u"Е6аНаТ", 20797), "29915338071731568")
        self.fulls["29915338071731568"] = {"arenaUniqueID": 29915338071731568}
        main._import_cached_results()
        self.drain()
        self.assertEqual(self.saved_ids, [])
        self.assertEqual(self.toasts, [])

    def test_nothing_to_import_costs_one_look_and_no_toast(self):
        main._import_cached_results()
        self.assertEqual(self.drain(), [])
        self.assertEqual(self.toasts, [])
        self.assertEqual(self.reports, [])

    def test_the_account_or_the_index_not_ready_is_asked_again_a_few_times_only(self):
        self.patch(main.client_results, "current_account_name", lambda: None)
        main._import_cached_results()
        for _ in range(10):
            if not self.queue:
                break
            self.queue.pop(0)[1]()
        self.assertEqual(self.queue, [])
        self.assertTrue([l for l in LOG if l[0] == "warn" and "not importing this run" in l[1]])

    def test_a_live_battle_is_still_announced_and_refreshed_as_before(self):
        main._handle({"arenaUniqueID": 777})
        self.assertEqual(self.saved_ids, ["777"])
        self.assertEqual(len(self.toasts), 1)
        self.assertEqual(self.reports, [12.0])
        self.assertEqual(self.moe, ["777"])

    def test_the_login_schedules_the_import_once_per_account(self):
        calls = []
        bw = types.ModuleType("BigWorld")
        bw.callback = lambda delay, fn: calls.append((delay, getattr(fn, "__name__", "?")))
        sys.modules["BigWorld"] = bw
        for obj, name in ((main.accounts, "note_login"), (main, "_install_notice_tap"), (main.hotkey, "_try_bind_inputhandler"),
                          (main.gameface_widget, "_try_bind_inputhandler"), (main.moe_snapshot, "capture_current_soon"),
                          (main, "_check_abandoned_battle"), (main.backup, "maybe_backup"), (main, "_check_update_soon"),
                          (main, "_log_browser_whitelist"), (main, "_greet"), (main.snapshot, "ensure_baseline")):
            self.patch(obj, name, lambda *a, **k: None)
        ids = [12002063]
        self.patch(main, "_resolve_account_id", lambda: ids[0])
        self.patch(main, "_my_account_id", None)
        try:
            main._on_account_show_gui()
            main._on_account_show_gui()                                           # back from a battle: the same account again
            ids[0] = 310890601
            main._on_account_show_gui()                                           # another account logged in
        finally:
            sys.modules.pop("BigWorld", None)
        self.assertEqual([c for c in calls if c[1] == "_import_cached_results"], [(14.0, "_import_cached_results")] * 2)

    def test_the_start_keeps_a_copy_before_anything_else_touches_the_login(self):
        import inspect
        src = inspect.getsource(main.start)
        self.assertIn("client_results.snapshot()", src)
        self.assertLess(src.index("client_results.snapshot()"), src.index("storage.maybe_rebuild()"))


if __name__ == "__main__":
    unittest.main()
