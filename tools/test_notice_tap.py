# -*- coding: utf-8 -*-
"""notice_tap.py: the notification centre of the client as a data source - the text of a sprint notice, the wrapper of
NotificationsCollection.addItem / updateItem (a fake client module), the files and the export for the page.

Run:  %LOCALAPPDATA%\\Python27\\python.exe tools\\test_notice_tap.py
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

LOGGED = []
logs.note = lambda *a, **k: LOGGED.append(a)
logs.warn = lambda *a, **k: None
logs.exception = lambda *a, **k: sys.stderr.write("logs.exception: %r\n" % (a,))

from statcollector import accounts  # noqa: E402
from statcollector import collect  # noqa: E402
from statcollector import config  # noqa: E402
from statcollector import paths  # noqa: E402

TMP = tempfile.mkdtemp()


def _sub(*parts):
    d = os.path.join(TMP, *parts)
    if not os.path.isdir(d):
        os.makedirs(d)
    return d


paths.sub = _sub
paths.debug_dir = lambda: _sub("debug")
collect.enabled = lambda item, ids="unset": True
CFG = {"dump_service_messages": True, "sprint_notices_enabled": True}
config.get = lambda key, default=None: CFG.get(key, default)

REPORTS = []
fake_report = types.ModuleType("statcollector.report_export")
fake_report.write_report_delayed = lambda seconds=12.0: REPORTS.append(seconds)
sys.modules["statcollector.report_export"] = fake_report
pkg.report_export = fake_report

from statcollector import notice_tap  # noqa: E402

# what the screenshot of the centre shows (a battle the player did not play: no personal points)
TOPIC = u"Вылазки (Спринт): Поражение!"
BODY_HTML = (u"Противник: [7SPB8]<br/>"
             u"Всего клановых очков славы за бой: <font color='#e9a2a2'>-20&nbsp;568</font><br/>"
             u"Списание очков по механике «Бонус за победу над лидером»: <font color='#e9a2a2'>-8&nbsp;973</font>")


class FakeEntity(object):
    def __init__(self, topic, body, note=u"", name=u"sprintBattle"):
        self._t, self._b, self._n, self._name = topic, body, note, name

    def getTopic(self):
        return self._t

    def getBody(self):
        return self._b

    def getNote(self):
        return self._n

    def getName(self):
        return self._name


class PopUp(object):
    """A NotifyCenterPopUpDecorator: the entity is an item with topic / body / note."""
    def __init__(self, nid, entity, order=None):
        self._id, self._e, self._order = nid, entity, order

    def getType(self):
        return 3

    def getID(self):
        return self._id

    def getGroup(self):
        return 1

    def getEntity(self):
        return self._e

    def getOrder(self):
        return (self._order if self._order is not None else 0, self._id)


class Service(object):
    """A MessageDecorator: the entity is the formatted dict, the text is in the view object."""
    def __init__(self, nid, text):
        self._id, self._text = nid, text

    def getType(self):
        return 1

    def getID(self):
        return self._id

    def getGroup(self):
        return 2

    def getEntity(self):
        return {"message": self._text}

    def getListVO(self):
        return {"message": {"message": self._text}}

    def getOrder(self):
        return (5.0, self._id)


def sprint_popup(nid, res=u"Поражение", enemy=u"7SPB8", clan=u"-20&nbsp;568", me=None, order=None):
    body = (u"Противник: [%s]<br/>Всего клановых очков славы за бой: %s" % (enemy, clan))
    if me is not None:
        body += u"<br/>Личные очки славы за бой: %s" % me
    return PopUp(nid, FakeEntity(u"Вылазки (Спринт): %s!" % res, body), order)


class FakeCollection(object):
    """The class the client has: addItem returns True for a new item and False for a repeated one."""
    def __init__(self):
        self.items = []

    def addItem(self, item):
        key = (item.getType(), item.getID())
        if key in [(i.getType(), i.getID()) for i in self.items]:
            return False
        self.items.append(item)
        return True

    def updateItem(self, typeID, itemID, entity):
        for i in self.items:
            if (i.getType(), i.getID()) == (typeID, itemID):
                i._e = entity
                return True
        return False

    def getItem(self, typeID, itemID):
        for i in self.items:
            if (i.getType(), i.getID()) == (typeID, itemID):
                return i
        return None


def install_fake_client():
    notification = types.ModuleType("notification")
    notification.__path__ = []
    mod = types.ModuleType("notification.NotificationsCollection")
    mod.NotificationsCollection = FakeCollection
    sys.modules["notification"] = notification
    sys.modules["notification.NotificationsCollection"] = mod
    notification.NotificationsCollection = mod
    return FakeCollection


def remove_fake_client():
    sys.modules.pop("notification.NotificationsCollection", None)
    sys.modules.pop("notification", None)


class Text(unittest.TestCase):
    def test_html_to_plain_text(self):
        t = notice_tap.strip_html(u"A&nbsp;B<br/>C &laquo;x&raquo; <font color='#fff'>1&#160;000</font> &#x41;<p>D</p>")
        self.assertEqual(t, u"A B\nC «x» 1 000 A\nD")

    def test_numbers_with_a_sign_and_a_space_between_thousands(self):
        self.assertEqual(notice_tap.parse_number(u"-20 568"), -20568)
        self.assertEqual(notice_tap.parse_number(u"-20 568"), -20568)
        self.assertEqual(notice_tap.parse_number(u"−8 973"), -8973)
        self.assertEqual(notice_tap.parse_number(u"+1 200 000"), 1200000)
        self.assertEqual(notice_tap.parse_number(u" 15"), 15)
        self.assertEqual(notice_tap.parse_number(u"0"), 0)
        self.assertIsNone(notice_tap.parse_number(u"Поражение!"))
        self.assertIsNone(notice_tap.parse_number(None))
        self.assertEqual(notice_tap.parse_number("12"), 12)       # a byte string of the client

    def test_the_notice_of_the_screenshot(self):
        p = notice_tap.parse_sprint(TOPIC, BODY_HTML)
        self.assertEqual((p["res"], p["enemy"], p["clan"], p["lb"], p["me"]), ("lose", u"7SPB8", -20568, -8973, None))
        self.assertEqual([x[1] for x in p["pairs"]], [-20568, -8973])
        self.assertIn(u"Бонус за победу над лидером", p["pairs"][1][0])

    def test_the_topic_may_be_the_first_line_of_the_body(self):
        p = notice_tap.parse_sprint(None, TOPIC + u"<br/>" + BODY_HTML)
        self.assertEqual((p["res"], p["enemy"], p["clan"]), ("lose", u"7SPB8", -20568))

    def test_win_and_draw_and_the_bonus_added(self):
        p = notice_tap.parse_sprint(u"Вылазки (Спринт): Победа!",
                                    u"Противник: [AB1]<br/>Всего клановых очков славы за бой: +30 100<br/>"
                                    u"Начисление очков по механике «Бонус за победу над лидером»: +9 000")
        self.assertEqual((p["res"], p["enemy"], p["clan"], p["lb"]), ("win", u"AB1", 30100, 9000))
        d = notice_tap.parse_sprint(u"Вылазки (Спринт): Ничья!", u"")
        self.assertEqual((d["res"], d["enemy"], d["clan"]), ("draw", None, None))

    def test_personal_points_in_a_few_wordings(self):
        base = u"Противник: [X]<br/>Всего клановых очков славы за бой: +100<br/>"
        for label in (u"Личные очки славы за бой", u"Ваши очки славы",
                      u"Мои очки славы за бой"):
            p = notice_tap.parse_sprint(TOPIC, base + label + u": +352")
            self.assertEqual((p["clan"], p["me"]), (100, 352), label)

    def test_personal_points_with_an_unknown_wording_are_taken_when_there_is_one_candidate(self):
        base = u"Противник: [X]<br/>Всего клановых очков славы за бой: +100<br/>"
        bonus = u"Списание очков по механике «Бонус за победу над лидером»: -40<br/>"
        one = notice_tap.parse_sprint(TOPIC, base + bonus + u"Начислено очков славы: +352")
        self.assertEqual((one["clan"], one["lb"], one["me"]), (100, -40, 352))
        two = notice_tap.parse_sprint(TOPIC, base + u"Очки славы за бой: +1<br/>Очки славы за этап: +2")
        self.assertIsNone(two["me"])                          # two candidates: nothing is guessed
        none = notice_tap.parse_sprint(TOPIC, base + bonus)
        self.assertIsNone(none["me"])                         # the leader bonus and the clan's total are never "mine"
        battle_pass = notice_tap.parse_sprint(TOPIC, base + u"Очки боевого пропуска: +11")
        self.assertIsNone(battle_pass["me"])                  # no word about glory: not a glory point

    def test_a_value_wrapped_to_the_next_line(self):
        p = notice_tap.parse_sprint(TOPIC, u"Противник: [X]<br/>Всего клановых очков славы за бой:<br/>-12 000")
        self.assertEqual(p["clan"], -12000)

    def test_other_notices_are_not_sprint_notices(self):
        self.assertIsNone(notice_tap.parse_sprint(u"Бой окончен", u"Кредиты: +1 000"))
        self.assertIsNone(notice_tap.parse_sprint(None, None))
        self.assertIsNone(notice_tap.parse_sprint(u"", u""))


class Tap(unittest.TestCase):
    def setUp(self):
        shutil.rmtree(TMP, ignore_errors=True)
        os.makedirs(TMP)
        notice_tap.reset_for_tests()
        del LOGGED[:]
        CFG.update({"dump_service_messages": True, "sprint_notices_enabled": True})
        accounts.reset_for_tests()
        accounts._current[0] = "1001"
        self.cls = install_fake_client()
        self.orig_add, self.orig_upd = self.cls.__dict__["addItem"], self.cls.__dict__["updateItem"]

    def tearDown(self):
        notice_tap.remove()
        notice_tap.reset_for_tests()
        self.cls.addItem, self.cls.updateItem = self.orig_add, self.orig_upd
        remove_fake_client()
        accounts.reset_for_tests()

    def _files(self):
        notice_tap.flush_now()

        def load(path, key=None):
            if not os.path.exists(path):
                return []
            with open(path, "rb") as fh:
                data = json.loads(fh.read().decode("utf-8"))
            return data[key] if key else data

        return load(notice_tap.debug_file()), load(notice_tap.cache_file(), "items")

    def test_install_wraps_both_methods_and_remove_restores_them(self):
        self.assertTrue(notice_tap.install())
        self.assertTrue(notice_tap.install())               # twice: still one wrapper
        self.assertIsNot(self.cls.__dict__["addItem"], self.orig_add)
        self.assertTrue(getattr(self.cls.__dict__["addItem"], "_sc_tap", False))
        notice_tap.remove()
        self.assertIs(self.cls.__dict__["addItem"], self.orig_add)
        self.assertIs(self.cls.__dict__["updateItem"], self.orig_upd)

    def test_install_without_the_client_module_is_a_quiet_false(self):
        remove_fake_client()
        self.assertFalse(notice_tap.install())
        self.assertFalse(notice_tap.install(False))

    def test_the_start_of_the_mod_does_not_import_the_module_the_client_has_not_loaded(self):
        # the module exists in sys.modules in this test, so it is "loaded by the client": allowed
        self.assertTrue(notice_tap.install(False))
        notice_tap.remove()
        sys.modules.pop("notification.NotificationsCollection")
        self.assertFalse(notice_tap.install(False))

    def test_the_original_result_is_returned_and_a_repeated_item_is_counted_once(self):
        notice_tap.install()
        coll = self.cls()
        self.assertTrue(coll.addItem(sprint_popup(7)))
        self.assertFalse(coll.addItem(sprint_popup(7)))      # the client says: already there
        dbg, ntc = self._files()
        self.assertEqual(len(ntc), 1)
        self.assertEqual(len(dbg), 1)
        self.assertEqual(dbg[0]["n"], 2)

    def test_a_sprint_notice_is_parsed_stored_and_the_debug_dump_has_every_notice(self):
        notice_tap.install()
        coll = self.cls()
        coll.addItem(sprint_popup(1, clan=u"-20&nbsp;568"))
        coll.addItem(Service(9, u"Покупка: <b>Серебро</b> -100"))
        dbg, ntc = self._files()
        self.assertEqual(len(ntc), 1)
        n = ntc[0]
        self.assertEqual((n["res"], n["enemy"], n["clan"], n["me"], n["acc"]), ("lose", "7SPB8", -20568, None, "1001"))
        self.assertEqual([r["cls"] for r in dbg], ["PopUp", "Service"])
        self.assertIn(u"Серебро", dbg[1]["text"])
        self.assertNotIn("<b>", dbg[1]["text"])
        self.assertIn("<b>", dbg[1]["html"])                  # the raw html stays for the research
        self.assertEqual(dbg[0]["topic"], u"Вылазки (Спринт): Поражение!")

    def test_a_new_sprint_notice_asks_for_a_new_report_and_other_notices_do_not(self):
        notice_tap.install()
        coll = self.cls()
        del REPORTS[:]
        coll.addItem(Service(9, u"Покупка: Серебро -100"))
        self._files()
        self.assertEqual(REPORTS, [])                         # only the debug dump changed
        coll.addItem(sprint_popup(1))
        self._files()
        self.assertEqual(len(REPORTS), 1)
        self.cls().addItem(sprint_popup(1))                   # the same notice again: nothing new
        self._files()
        self.assertEqual(len(REPORTS), 1)

    def test_two_different_battles_with_the_same_text_are_two_notices(self):
        notice_tap.install()
        coll = self.cls()
        coll.addItem(sprint_popup(1))
        coll.addItem(sprint_popup(2))                         # another id, the same numbers
        _dbg, ntc = self._files()
        self.assertEqual(len(ntc), 2)

    def test_the_same_notice_added_to_a_rebuilt_collection_is_not_a_new_battle(self):
        notice_tap.install()
        self.cls().addItem(sprint_popup(3, me=u"+352"))
        self.cls().addItem(sprint_popup(3, me=u"+352"))       # the garage was entered again: a new collection takes the same notice
        _dbg, ntc = self._files()
        self.assertEqual(len(ntc), 1)
        self.assertEqual(ntc[0]["me"], 352)

    def test_the_stored_notices_survive_a_restart_and_are_not_doubled(self):
        notice_tap.install()
        self.cls().addItem(sprint_popup(3))
        notice_tap.flush_now()
        notice_tap.remove()
        notice_tap.reset_for_tests()                          # the next start of the client
        notice_tap.install()
        self.cls().addItem(sprint_popup(3))
        _dbg, ntc = self._files()
        self.assertEqual(len(ntc), 1)

    def test_an_updated_notice_keeps_both_texts_but_the_page_gets_one(self):
        notice_tap.install()
        coll = self.cls()
        coll.addItem(sprint_popup(5, res=u"Победа", clan=u"+10 000"))
        coll.updateItem(3, 5, sprint_popup(5, res=u"Победа", clan=u"+10 000", me=u"+250")._e)
        _dbg, ntc = self._files()
        self.assertEqual(len(ntc), 2)
        out = notice_tap.notices_for("1001")
        self.assertEqual(len(out), 1)
        self.assertEqual((out[0]["clan"], out[0]["me"]), (10000, 250))

    def test_a_failing_item_never_breaks_the_client(self):
        notice_tap.install()
        coll = self.cls()
        bad = sprint_popup(6)

        def boom():
            raise RuntimeError("boom")

        bad.getEntity = boom
        self.assertTrue(coll.addItem(bad))                    # the item is accepted whatever the tap makes of it
        self.assertEqual(len(coll.items), 1)

    def test_switched_off_the_notices_are_not_parsed_but_the_dump_goes_on(self):
        CFG["sprint_notices_enabled"] = False
        notice_tap.install()
        self.cls().addItem(sprint_popup(1))
        dbg, ntc = self._files()
        self.assertEqual((len(dbg), len(ntc)), (1, 0))
        CFG.update({"sprint_notices_enabled": True, "dump_service_messages": False})
        self.cls().addItem(sprint_popup(2))
        dbg, ntc = self._files()
        self.assertEqual((len(dbg), len(ntc)), (1, 1))

    def test_the_dump_is_trimmed_and_the_notices_too(self):
        old = (notice_tap.DEBUG_KEEP, notice_tap.NOTICES_KEEP)
        notice_tap.DEBUG_KEEP, notice_tap.NOTICES_KEEP = 5, 3
        try:
            notice_tap.install()
            coll = self.cls()
            for i in range(10):
                coll.addItem(sprint_popup(100 + i, clan=u"+%d" % (1000 + i)))
            dbg, ntc = self._files()
            self.assertEqual(len(dbg), 5)
            self.assertEqual([n["clan"] for n in ntc], [1007, 1008, 1009])
        finally:
            notice_tap.DEBUG_KEEP, notice_tap.NOTICES_KEEP = old

    def test_scan_existing_reads_what_was_in_the_centre_before_the_tap(self):
        class _Coll(object):
            def getListIterator(self):
                return iter([sprint_popup(1), Service(2, u"x")])

        class _Model(object):
            collection = _Coll()

        class _Inst(object):
            def getModel(self):
                return _Model()

        mvc = types.ModuleType("notification.NotificationMVC")
        mvc.g_instance = _Inst()
        sys.modules["notification.NotificationMVC"] = mvc
        sys.modules["notification"].NotificationMVC = mvc
        try:
            self.assertEqual(notice_tap.scan_existing(), 2)
            _dbg, ntc = self._files()
            self.assertEqual(len(ntc), 1)
            self.assertEqual(notice_tap.scan_existing(), 2)      # a second look adds nothing
            _dbg, ntc = self._files()
            self.assertEqual(len(ntc), 1)
        finally:
            sys.modules.pop("notification.NotificationMVC", None)

    def test_scan_existing_without_a_model_is_quiet(self):
        class _Inst(object):
            def getModel(self):
                return None

        mvc = types.ModuleType("notification.NotificationMVC")
        mvc.g_instance = _Inst()
        sys.modules["notification.NotificationMVC"] = mvc
        sys.modules["notification"].NotificationMVC = mvc
        try:
            self.assertEqual(notice_tap.scan_existing(), 0)
        finally:
            sys.modules.pop("notification.NotificationMVC", None)

    def test_the_arrival_time_comes_from_the_order_of_the_centre(self):
        bw = types.ModuleType("BigWorld")
        bw.time = lambda: 1000.0
        sys.modules["BigWorld"] = bw
        try:
            import time as _t
            notice_tap.install()
            self.cls().addItem(sprint_popup(1, order=900.0))      # received 100 s ago by the client's clock
            _dbg, ntc = self._files()
            self.assertAlmostEqual(ntc[0]["t"], _t.time() - 100.0, delta=5)
            notice_tap.reset_for_tests()
            shutil.rmtree(TMP, ignore_errors=True)
            os.makedirs(TMP)
            self.cls().addItem(sprint_popup(2, order=5000.0))     # not a time of this run: the moment it was seen
            _dbg, ntc = self._files()
            self.assertAlmostEqual(ntc[0]["t"], _t.time(), delta=5)
        finally:
            sys.modules.pop("BigWorld", None)


class Export(unittest.TestCase):
    def setUp(self):
        shutil.rmtree(TMP, ignore_errors=True)
        os.makedirs(TMP)
        notice_tap.reset_for_tests()
        accounts.reset_for_tests()

    def _store(self, items):
        with open(notice_tap.cache_file(), "wb") as fh:
            fh.write(json.dumps({"items": items}).encode("utf-8"))

    def test_the_notices_of_an_account_oldest_first_and_unknown_owner_belongs_to_all(self):
        self._store([
            {"k": "a", "nid": "3:1", "acc": "1001", "t": 200.0, "res": "win", "enemy": "X", "clan": 5, "me": 7, "pairs": [["p", 5]]},
            {"k": "b", "nid": "3:2", "acc": "1001", "t": 100.0, "res": "lose", "enemy": "Y", "clan": -5, "lb": None, "me": None, "pairs": []},
            {"k": "c", "nid": "3:3", "acc": "2002", "t": 150.0, "res": "win", "enemy": "Z", "clan": 9, "me": None, "pairs": []},
            {"k": "d", "nid": "3:4", "acc": None, "t": 300.0, "res": "win", "enemy": "W", "clan": 1, "me": None, "pairs": []}])
        out = notice_tap.notices_for("1001")
        self.assertEqual([n["enemy"] for n in out], ["Y", "X", "W"])
        self.assertEqual(out[1]["me"], 7)
        self.assertNotIn("lb", out[0])                         # a value that is None is not written
        self.assertEqual([n["enemy"] for n in notice_tap.notices_for(2002)], ["Z", "W"])
        self.assertEqual([n["enemy"] for n in notice_tap.notices_for("999")], ["W"])

    def test_an_update_of_one_notice_is_one_notice_with_the_earlier_time(self):
        self._store([
            {"k": "a", "nid": "3:1", "acc": "1", "t": 100.0, "res": "win", "enemy": "X", "clan": 5, "me": None, "pairs": []},
            {"k": "b", "nid": "3:1", "acc": "1", "t": 130.0, "res": "win", "enemy": "X", "clan": 5, "me": 7, "pairs": []},
            {"k": "c", "nid": "3:1", "acc": "1", "t": 5000.0, "res": "win", "enemy": "X", "clan": 8, "me": 9, "pairs": []}])    # much later, the id came again
        out = notice_tap.notices_for("1")
        self.assertEqual([(n["t"], n["clan"], n["me"]) for n in out], [(100.0, 5, 7), (5000.0, 8, 9)])

    def test_no_file_no_notices(self):
        self.assertEqual(notice_tap.notices_for("1"), [])


if __name__ == "__main__":
    try:
        unittest.main(verbosity=1)
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
