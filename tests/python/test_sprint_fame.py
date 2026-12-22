# -*- coding: utf-8 -*-
"""Очки славы Спринта (sprint_fame.py): the event of the rating page, the rows of the clan and players tables, the history, the
reading of one battle. The answers are shaped like the real ones of the portal (2026-11-24, tanki.su/ru/clanwars/rating/alley/...), the names
are made up. Python 2.7, no game and no network needed.

Run:  %LOCALAPPDATA%\\Python27\\python.exe tests\\python\\test_sprint_fame.py
"""
import json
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
sys.modules["statcollector"] = pkg

from statcollector import logs  # noqa: E402

logs.note = lambda *a, **k: None
logs.warn = lambda *a, **k: None
logs.exception = lambda *a, **k: sys.stderr.write("logs.exception: %r\n" % (a,))

from statcollector import paths  # noqa: E402

TMP = tempfile.mkdtemp()
paths.sub = lambda *parts: (lambda d: (os.path.isdir(d) or os.makedirs(d)) and d or d)(os.path.join(TMP, *parts))

from statcollector import config  # noqa: E402
from statcollector import collect  # noqa: E402
from statcollector import sprint_fame  # noqa: E402

NOW = 1795470000                     # 2026-11-24, inside the stage below
START, END = 1795402800, 1796007600  # the 4th stage: a week

PAGE = (u'<html><script>\nvar event =  {"status": "ACTIVE", "start": 1788750000, "start_timestamp": 0, "end": 1798426800, "name": "", '
        u'"title": "", "duration": "", "sprint_config": {"sprint_type": "MANEUVERS", "sprint_start_date": 1795402800, '
        u'"sprint_end_date": 1796007600, "sprint_id": 25, "sprint_number": 4}, "id": "sprint_we_2026"} ,\n'
        u'    fronts =  [{"url": "", "id": "sprint_we_2026_bg", "name": "\\u042d\\u0442\\u0430\\u043f 3"}] ,\n'
        u'    EVENT_CLAN_MIN_SEARCH_LENGTH = 2,\n</script></html>')


def clan_row(rank, cid, tag, pts):
    return {"rank": rank, "clan_id": cid, "clan_url": "https://x/%d/" % cid, "rank_change": 0, "rewards": [], "total_fame_points": pts,
            "clan_tag": tag, "clan_color": "#404040", "clan_name": "Clan " + tag}


def clan_doc(rows, searched, gen):
    return {"status": "ok", "searched_id": searched, "total_count": 2945, "reward_logic": "percent", "generated_at": float(gen),
            "clans_ratings": rows}


def member(aid, name, tag, cid, pts, rank):
    return {"updated_at": "2026-11-23T21:35:10", "rank": rank, "front": {"id": "sprint_we_2026_bg"}, "battles_count": None, "id": aid,
            "clan": {"name": "Clan " + tag, "tag": tag, "id": cid}, "name": name, "event_id": "sprint_we_2026", "clan_id": cid,
            "fame_points": pts}


def members_doc(rows, searched, gen, pages=1):
    return {"status": "ok", "searched_id": searched, "pages_count": pages, "total_count": 44203, "accounts_ratings": rows,
            "generated_at": float(gen)}


NOT_FOUND = {"status": "error", "error_desc": "", "code": "DATA_NOT_FOUND", "error_msg": "nothing"}


class Net(object):
    """The portal: url -> answer. Counts the requests."""
    def __init__(self):
        self.gen = 1795469710           # the turn of the tables
        self.clans = {"AAA": (101, 5000, 120), "BBB": (202, 7000, 90)}      # tag -> (id, points, rank)
        self.members = {"AAA": [(12002063, "me", 775, 3000), (555, "mate", 100, 9000)]}
        self.requests = []
        self.page = PAGE
        self.fail = False

    def get(self, url, timeout=20):
        self.requests.append(url)
        if self.fail:
            return None
        if "/clans/search/" in url:
            tag = url.split("clan=")[-1]
            if tag not in self.clans:
                # a clan without points: the table brings only the clans whose tag contains the text
                return json.dumps(clan_doc([clan_row(2258, 655982, "X" + tag, 11070)], 2148, self.gen)).encode("utf-8")
            cid, pts, rank = self.clans[tag]
            rows = [clan_row(rank, cid, tag, pts), clan_row(78, 9, tag + "Z", 468895)]       # the exact clan and a neighbour by name
            return json.dumps(clan_doc(rows, cid, self.gen)).encode("utf-8")
        if "/users/search/by/clan/" in url:
            tag = url.split("clan=")[-1]
            if tag not in self.members:
                return json.dumps(NOT_FOUND).encode("utf-8")
            cid = self.clans[tag][0]
            rows = [member(a, n, tag, cid, p, r) for a, n, p, r in self.members[tag]]
            return json.dumps(members_doc(rows, cid, self.gen)).encode("utf-8")
        return self.page.encode("utf-8") if isinstance(self.page, type(u"")) else self.page


class Base(unittest.TestCase):
    def setUp(self):
        shutil.rmtree(os.path.join(TMP, "cache"), ignore_errors=True)
        self.net = Net()
        sprint_fame._get = self.net.get
        self._sleep = time.sleep
        time.sleep = lambda s: None
        config.get = lambda key, default=None: {"sprint_fame_enabled": True, "sprint_fame_gap_seconds": 1}.get(key, default)
        collect.enabled = lambda item: True
        sprint_fame._refresh_report = lambda: None

    def tearDown(self):
        time.sleep = self._sleep


class Event(Base):
    def test_the_page_gives_the_ids_and_the_stage(self):
        ev = sprint_fame.parse_event_page(PAGE)
        self.assertEqual(ev["id"], "sprint_we_2026")
        self.assertEqual(ev["front"], "sprint_we_2026_bg")
        self.assertEqual(ev["number"], 4)
        self.assertEqual((ev["start"], ev["end"]), (START, END))

    def test_a_page_without_a_stage_or_not_ours(self):
        self.assertIsNone(sprint_fame.parse_event_page(u"<html>no event here</html>"))
        nostage = PAGE.replace(u'"sprint_config": {"sprint_type": "MANEUVERS", "sprint_start_date": 1795402800, '
                               u'"sprint_end_date": 1796007600, "sprint_id": 25, "sprint_number": 4}, ', u"")
        self.assertIsNone(sprint_fame.parse_event_page(nostage))
        self.assertIsNone(sprint_fame.parse_event_page(None))
        self.assertIsNone(sprint_fame.parse_event_page(b"\xff\xfe"))

    def test_the_stage_runs_from_an_hour_before_to_six_hours_after(self):
        ev = sprint_fame.parse_event_page(PAGE)
        self.assertTrue(sprint_fame.stage_running(ev, START))
        self.assertTrue(sprint_fame.stage_running(ev, START - 3000))
        self.assertFalse(sprint_fame.stage_running(ev, START - 4000))
        self.assertTrue(sprint_fame.stage_running(ev, END + 3600))
        self.assertFalse(sprint_fame.stage_running(ev, END + 7 * 3600))
        self.assertFalse(sprint_fame.stage_running(None, NOW))

    def test_the_event_is_cached_and_the_old_one_stands_when_the_page_is_gone(self):
        cache = {}
        ev = sprint_fame._event(cache, NOW)
        self.assertEqual(ev["number"], 4)
        self.assertEqual(cache["stages"]["4"], [START, END])
        n = len(self.net.requests)
        sprint_fame._event(cache, NOW + 100)
        self.assertEqual(len(self.net.requests), n)                    # not asked again within six hours
        self.net.fail = True
        ev2 = sprint_fame._event(cache, NOW + 7 * 3600)
        self.assertEqual(ev2["number"], 4)                             # the page is down: the old answer stands
        self.assertGreater(len(self.net.requests), n)
        n = len(self.net.requests)
        sprint_fame._event(cache, NOW + 7 * 3600 + 60)
        self.assertEqual(len(self.net.requests), n)                    # and is asked again in half an hour, not at once
        self.assertIsNone(sprint_fame._event({}, NOW))                 # nothing cached and the page is down


class Tables(Base):
    def setUp(self):
        Base.setUp(self)
        self.ev = sprint_fame.parse_event_page(PAGE)

    def test_the_row_of_the_tag_itself_is_picked(self):
        got = sprint_fame.read_clan(self.ev, "AAA")
        self.assertEqual((got["id"], got["points"], got["rank"], got["gen"]), (101, 5000, 120, 1795469710))

    def test_a_clan_without_points_has_none(self):
        got = sprint_fame.read_clan(self.ev, "ZZ")                     # the table brings only a clan whose tag contains it
        self.assertEqual((got["points"], got["rank"]), (0, None))
        self.assertTrue(got["absent"])

    def test_the_tag_is_compared_without_case(self):
        self.assertEqual(sprint_fame.pick_clan(clan_doc([clan_row(5, 1, "aAa", 77)], 1, NOW), "AAA")["points"], 77)

    def test_a_failed_request_is_not_a_zero(self):
        self.net.fail = True
        with self.assertRaises(sprint_fame._NetError):
            sprint_fame.read_clan(self.ev, "AAA")
        self.assertIsNone(sprint_fame.pick_clan({"status": "error", "code": "SERVER"}, "AAA"))
        self.assertIsNone(sprint_fame.pick_clan(None, "AAA"))
        self.assertIsNone(sprint_fame.pick_clan({"status": "weird"}, "AAA"))

    def test_the_members_of_the_clan_with_the_turn(self):
        rows, gen = sprint_fame.read_members(self.ev, "AAA")
        self.assertEqual([(r["id"], r["points"]) for r in rows], [("12002063", 775), ("555", 100)])
        self.assertEqual(gen, 1795469710)

    def test_nobody_has_points_is_an_empty_list(self):
        rows, gen = sprint_fame.read_members(self.ev, "BBB")
        self.assertEqual(rows, [])

    def test_members_of_other_clans_in_the_answer_are_left_out(self):
        doc = members_doc([member(1, "a", "AAA", 101, 5, 1), member(2, "b", "AAAX", 303, 6, 2)], 101, NOW)
        rows, pages, gen = sprint_fame.pick_members(doc, "AAA")
        self.assertEqual([r["id"] for r in rows], ["1"])

    def test_more_pages_are_followed(self):
        calls = []

        def get(url, timeout=20):
            calls.append(url)
            page = int(url.split("page=")[1].split("&")[0])
            rows = [member(100 * page + i, "p", "AAA", 101, i, i) for i in range(2)]
            return json.dumps(members_doc(rows, 101, NOW, pages=2)).encode("utf-8")
        sprint_fame._get = get
        rows, gen = sprint_fame.read_members(self.ev, "AAA")
        self.assertEqual(len(rows), 4)
        self.assertEqual(len(calls), 2)

    def test_a_tag_with_special_characters_is_quoted(self):
        sprint_fame.read_clan(self.ev, u"-ZONE_1")
        self.assertIn("clan=-ZONE_1", self.net.requests[-1])
        sprint_fame.read_clan(self.ev, u"КЛ")
        self.assertIn("clan=%D0%9A%D0%9B", self.net.requests[-1])


class Reading(Base):
    def job(self, force=True):
        return ("AAA", "BBB", "12002063", force)

    def test_one_reading_of_a_battle(self):
        added = sprint_fame.process(self.job(), NOW)
        self.assertEqual(added, 3)                                     # own clan, own points, the other clan
        c = sprint_fame.read_cache()
        self.assertEqual(c["clans"]["AAA"]["points"], 5000)
        self.assertEqual(c["clans"]["AAA"]["id"], 101)
        self.assertEqual(c["clans"]["BBB"]["history"], [[NOW, 7000, 90, 1795469710, 4]])
        me = c["accounts"]["12002063"]
        self.assertEqual((me["name"], me["clan"], me["points"], me["rank"]), ("me", "AAA", 775, 3000))
        self.assertEqual(me["history"], [[NOW, 775, 3000, 1795469710, 4]])

    def test_the_points_move_between_turns(self):
        sprint_fame.process(self.job(), NOW)
        self.net.gen += 300
        self.net.clans["AAA"] = (101, 5500, 118)
        self.net.members["AAA"][0] = (12002063, "me", 875, 2900)
        sprint_fame.process(self.job(), NOW + 400)
        c = sprint_fame.read_cache()
        self.assertEqual([r[1] for r in c["clans"]["AAA"]["history"]], [5000, 5500])
        self.assertEqual([r[1] for r in c["accounts"]["12002063"]["history"]], [775, 875])
        self.assertEqual(c["accounts"]["12002063"]["history"][1][3], 1795470010)

    def test_the_same_turn_is_not_stored_twice(self):
        sprint_fame.process(self.job(), NOW)
        sprint_fame.process(self.job(), NOW + 60)                       # the same turn of the table, the same points
        c = sprint_fame.read_cache()
        self.assertEqual(len(c["clans"]["AAA"]["history"]), 1)
        self.assertEqual(c["clans"]["AAA"]["readAt"], NOW + 60)

    def test_a_clan_is_not_asked_again_within_the_gap_unless_forced(self):
        sprint_fame.process(self.job(), NOW)
        n = len(self.net.requests)
        self.assertEqual(sprint_fame.process(self.job(False), NOW + 100), 0)       # a delayed reading, too soon
        self.assertEqual(len(self.net.requests), n)
        self.net.gen += 300
        self.assertEqual(sprint_fame.process(self.job(False), NOW + 400), 3)
        self.net.gen += 300
        self.assertEqual(sprint_fame.process(self.job(True), NOW + 420), 3)        # a forced one (right after a battle) is always read

    def test_nothing_is_asked_outside_a_stage(self):
        self.assertEqual(sprint_fame.process(self.job(), END + 10 * 3600), 0)
        self.assertEqual(sprint_fame.process(self.job(), START - 5 * 3600), 0)
        self.assertEqual([u for u in self.net.requests if "/clans/search/" in u or "/users/" in u], [])

    def test_the_owner_without_points_gets_zero(self):
        self.net.members["AAA"] = [(555, "mate", 100, 9000)]
        sprint_fame.process(self.job(), NOW)
        me = sprint_fame.read_cache()["accounts"]["12002063"]
        self.assertEqual(me["points"], 0)
        self.assertIsNone(me["rank"])

    def test_a_clan_whose_players_have_no_points(self):
        self.net.members = {}
        sprint_fame.process(self.job(), NOW)
        self.assertEqual(sprint_fame.read_cache()["accounts"]["12002063"]["points"], 0)

    def test_a_failed_request_changes_nothing(self):
        sprint_fame.process(self.job(), NOW)
        before = json.dumps(sprint_fame.read_cache(), sort_keys=True)
        self.net.fail = True
        self.net.gen += 300
        # the event is cached, only the tables fail
        self.assertEqual(sprint_fame.process(self.job(), NOW + 400), 0)
        self.assertEqual(json.dumps(sprint_fame.read_cache(), sort_keys=True), before)

    def test_without_the_account_only_the_clans_are_read(self):
        self.assertEqual(sprint_fame.process(("AAA", "BBB", None, True), NOW), 2)
        self.assertEqual(sprint_fame.read_cache().get("accounts") or {}, {})

    def test_the_two_sides_can_be_the_same_tag(self):
        self.assertEqual(sprint_fame.process(("AAA", "AAA", "12002063", True), NOW), 2)

    def test_old_readings_are_forgotten(self):
        sprint_fame.process(self.job(), NOW)
        c = sprint_fame.read_cache()
        c["clans"]["OLD"] = {"history": [[NOW - 30 * 86400, 1, 1, 1, 3]]}
        sprint_fame._write_cache(c)
        sprint_fame.process(self.job(True), NOW + 500)
        self.assertNotIn("OLD", sprint_fame.read_cache()["clans"])


class Export(Base):
    def test_the_page_gets_the_clans_of_its_battles_and_my_row(self):
        sprint_fame.process(("AAA", "BBB", "12002063", True), NOW)
        out = sprint_fame.export_for("12002063", ["AAA", "BBB", "NOPE"])
        self.assertEqual(sorted(out["clans"].keys()), ["AAA", "BBB"])
        self.assertEqual(out["me"]["history"][0][1], 775)
        self.assertEqual(out["event"]["number"], 4)
        self.assertEqual(out["stages"]["4"], [START, END])
        self.assertEqual(sprint_fame.export_for("999", ["AAA"])["clans"]["AAA"]["id"], 101)
        self.assertNotIn("me", sprint_fame.export_for("999", ["AAA"]))

    def test_nothing_read_nothing_exported(self):
        self.assertEqual(sprint_fame.export_for("12002063", ["AAA"]), {})


class Queue(Base):
    def test_a_battle_queues_the_reading_and_does_not_double_it(self):
        sprint_fame._pending.clear()
        while not sprint_fame._q.empty():
            sprint_fame._q.get_nowait()
        self.assertTrue(sprint_fame.after_battle("AAA", "BBB", 12002063, delays=()))
        self.assertFalse(sprint_fame.after_battle("AAA", "BBB", 12002063, delays=()))      # already waiting
        self.assertEqual(sprint_fame._q.qsize(), 1)
        self.assertEqual(sprint_fame._q.get_nowait(), ("AAA", "BBB", "12002063", True))

    def test_the_start_of_the_client_reads_the_own_clan_once(self):
        sprint_fame._pending.clear()
        while not sprint_fame._q.empty():
            sprint_fame._q.get_nowait()
        self.assertTrue(sprint_fame.startup("AAA", "12002063"))
        self.assertEqual(sprint_fame._q.get_nowait(), ("AAA", None, "12002063", True))
        self.assertFalse(sprint_fame.startup(None, None))

    def test_nothing_is_queued_without_a_clan_or_when_switched_off(self):
        sprint_fame._pending.clear()
        self.assertFalse(sprint_fame.after_battle(None, "BBB", 1, delays=()))
        collect.enabled = lambda item: False
        self.assertFalse(sprint_fame.after_battle("AAA", "BBB", 1, delays=()))


if __name__ == "__main__":
    unittest.main()
