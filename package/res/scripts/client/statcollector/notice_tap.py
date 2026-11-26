# -*- coding: utf-8 -*-
"""The notification centre of the client as a source of data.

The glory points of a clan sprint battle do not come with the battle results and not through the service channel: the client shows them as a
notice of the centre ("Вылазки (Спринт): Поражение!", the opponent, "Всего клановых очков славы за бой", the deduction of the leader bonus and,
for a battle the player took part in, the personal points). The notice comes for every battle of the clan, also for those the player did not
play. Every notice of the centre - whatever listener makes it - goes through ``NotificationsCollection.addItem`` (and ``updateItem`` when a
notice is changed later); this module wraps those two methods (the original is always called and its result returned, whatever happens here) and

  * writes what it saw as ``data/debug/notifications.json`` (the last 300 different notices: class, type, topic, body as plain text, the raw
    html), so a notice of a kind nobody has seen yet can be read from the player's own data;
  * parses the sprint notices (``parse_sprint``) into ``data/cache/sprint_notices.json`` - the page joins them to the Вылазка battles by the
    opponent's tag, the result and the time.

A notice that the client adds to a new collection again (the centre is rebuilt at every entry to the garage) is the same notice: it is told
by its type, id and text, and counted once. Files are written 3 seconds after the last notice (a login adds a burst), never on every call.
"""
import hashlib
import json
import os
import re
import sys
import threading
import time

from statcollector import accounts
from statcollector import collect
from statcollector import config
from statcollector import logs
from statcollector import paths

try:
    text_type = unicode      # noqa: F821  (Python 2: the client)
except NameError:            # Python 3: the offline tests
    text_type = str

DEBUG_KEEP = 300
NOTICES_KEEP = 600
TEXT_MAX = 1500
HTML_MAX = 1000
FLUSH_DELAY = 3.0
SAME_NOTICE_SECONDS = 300      # an update of a notice within this time replaces it, it is not a second battle

_lock = threading.RLock()
_patched = []            # [(class, name, raw original, our wrapper)] while the wrappers are in place
_debug_rows = None       # loaded lazily
_debug_by_key = {}
_notices = None
_notice_keys = set()
_dirty = {"debug": False, "notices": False}
_timer = [None]


# ------------------------------------------------------------------ text helpers
def _u(v):
    """A unicode string from whatever the client gives (Python 2 str in utf-8, unicode, numbers, None)."""
    if v is None:
        return u""
    if isinstance(v, text_type):
        return v
    if isinstance(v, bytes):
        try:
            return v.decode("utf-8")
        except Exception:
            return v.decode("cp1251", "replace")
    try:
        return text_type(v)
    except Exception:
        return u""


_TAG_BREAK = re.compile(u"(?i)<\\s*/?\\s*(?:br|p|div|li|tr)\\b[^>]*>")
_TAG = re.compile(u"<[^>]*>")
_ENTITY = re.compile(u"&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);")
_NAMED = {u"nbsp": u" ", u"amp": u"&", u"lt": u"<", u"gt": u">", u"quot": u'"', u"apos": u"'", u"laquo": u"«", u"raquo": u"»"}
_SPACES = re.compile(u"[       ]")
_MINUS = (u"-", u"−", u"–", u"—")


def _chr(code):
    try:
        return unichr(code)      # noqa: F821
    except NameError:
        return chr(code)


def _entity(m):
    name = m.group(1)
    try:
        if name.startswith(u"#x"):
            return _chr(int(name[2:], 16))
        if name.startswith(u"#"):
            return _chr(int(name[1:]))
    except Exception:
        return u""
    return _NAMED.get(name.lower(), u"")


def strip_html(html):
    """The plain text of a notice body: line breaks kept, tags and entities gone, every kind of non-breaking space a plain space."""
    t = _u(html)
    t = _TAG_BREAK.sub(u"\n", t)
    t = _TAG.sub(u"", t)
    t = _ENTITY.sub(_entity, t)
    t = _SPACES.sub(u" ", t)
    lines = [re.sub(u"[ \t]+", u" ", ln).strip() for ln in t.replace(u"\r", u"\n").split(u"\n")]
    return u"\n".join(ln for ln in lines if ln)


_NUM = re.compile(u"([+\\-−–—]?)\\s*(\\d{1,3}(?: \\d{3})+|\\d+)")


def parse_number(text):
    """The first whole number of a string with its sign and the space between thousands ("-20 568", "−8 973", "+1 200") -> int, or None."""
    m = _NUM.search(_SPACES.sub(u" ", _u(text)))
    if not m:
        return None
    n = int(m.group(2).replace(u" ", u""))
    return -n if m.group(1) in _MINUS else n


# ------------------------------------------------------------------ the sprint notice
_SPRINT_TOPIC = re.compile(u"\\(\\s*Спринт\\s*\\)", re.U | re.I)
_RESULT = ((u"побед", u"win"), (u"поражен", u"lose"), (u"ничь", u"draw"))
_TAG_IN_BRACKETS = re.compile(u"\\[([^\\]\\s]+)\\]")


def parse_sprint(topic, body):
    """A sprint notice -> {"res": "win"/"lose"/"draw"/None, "enemy": tag or None, "clan": total clan points of the battle, "lb": the leader bonus
    (its deduction is negative), "me": my personal points, "pairs": [[label, number], ...], "topic": plain topic}; None when it is no sprint notice.
    The value of a line may stand after the label or on the next line (the panel wraps long lines): both are read."""
    topic_t = strip_html(topic).replace(u"\n", u" ")
    body_t = strip_html(body)
    first = body_t.split(u"\n")[0] if body_t else u""
    if not _SPRINT_TOPIC.search(topic_t) and not _SPRINT_TOPIC.search(first):
        return None
    out = {"res": None, "enemy": None, "clan": None, "lb": None, "me": None, "pairs": [], "topic": topic_t}
    low = (topic_t + u" " + first).lower()
    for word, val in _RESULT:
        if word in low:
            out["res"] = val
            break
    lines = body_t.split(u"\n") if body_t else []
    i = 0
    while i < len(lines):
        ln = lines[i]
        i += 1
        if u":" not in ln:
            continue
        label, _sep, rest = ln.partition(u":")
        label = label.strip()
        rest = rest.strip()
        if not rest and i < len(lines) and u":" not in lines[i] and parse_number(lines[i]) is not None:
            rest = lines[i].strip()          # the value wrapped to the next line
            i += 1
        ll = label.lower()
        if ll.startswith(u"противник"):
            m = _TAG_IN_BRACKETS.search(rest)
            out["enemy"] = (m.group(1) if m else rest.strip(u"[] ")) or None
            continue
        num = parse_number(rest)
        if num is None:
            continue
        out["pairs"].append([label, num])
        if u"бонус за победу над лидером" in ll:
            out["lb"] = num
        elif u"всего клановых очков" in ll:
            out["clan"] = num
        elif (u"ваш" in ll or u"личн" in ll or u"мои" in ll) and (u"очк" in ll or u"слав" in ll):
            out["me"] = num
    if out["me"] is None:
        # the wording of the personal line is not known: the one line about glory that is neither the clan's total nor the leader bonus
        rest_ = [num for label, num in out["pairs"]
                 if u"слав" in label.lower() and not any(w in label.lower() for w in (u"клан", u"всего", u"бонус", u"механик"))]
        if len(rest_) == 1:
            out["me"] = rest_[0]
    return out


# ------------------------------------------------------------------ one item of the centre -> a plain row
def _call(obj, name):
    f = getattr(obj, name, None)
    if f is None or not callable(f):
        return None
    try:
        return f()
    except Exception:
        return None


def _epoch_of(order):
    """The wall-clock time of a centre order value: the client orders its notices by ``BigWorld.time()`` (seconds since the start), which is
    the moment the notice was received - also for the ones the centre adds again later. None when the value is not such a time."""
    try:
        import BigWorld
        now_bw = BigWorld.time()
        if isinstance(order, (int, float)) and 0 < order <= now_bw + 5:
            return time.time() - now_bw + order
    except Exception:
        pass
    return None


def describe(item):
    """A plain row of a centre item: class, type, id, group, name, topic, note, body (text and html), arrival time. Never raises. The raw topic
    and body (for the parser) come under ``_topic_raw`` / ``_body_raw``."""
    row = {"cls": item.__class__.__name__}
    try:
        for key, name in (("type", "getType"), ("id", "getID"), ("group", "getGroup")):
            v = _call(item, name)
            row[key] = v if isinstance(v, (int, float)) else _u(v)
        ent = _call(item, "getEntity")
        topic = _call(ent, "getTopic") if ent is not None else None
        body = _call(ent, "getBody") if ent is not None else None
        note = _call(ent, "getNote") if ent is not None else None
        name = _call(ent, "getName") if ent is not None else None
        if body is None and topic is None:
            vo = _call(item, "getListVO")
            msg = vo.get("message") if isinstance(vo, dict) else None
            if isinstance(msg, dict):
                body = msg.get("message")
                topic = msg.get("topic")
        row["name"] = _u(name)
        row["topic"] = strip_html(topic)
        row["note"] = strip_html(note)
        row["text"] = strip_html(body)[:TEXT_MAX]
        row["html"] = _u(body)[:HTML_MAX]
        order = _call(item, "getOrder")
        if isinstance(order, (tuple, list)) and order:
            order = order[0]
        if isinstance(order, (int, float)):
            row["order"] = order
            t = _epoch_of(order)
            if t:
                row["_t"] = t
        row["_topic_raw"] = topic
        row["_body_raw"] = body
    except Exception:
        logs.exception("notice_tap: describe")
    return row


def _key(row):
    s = u"%s|%s|%s|%s|%s|%s" % (row.get("cls"), row.get("type"), row.get("id"), row.get("topic"), row.get("text"), row.get("note"))
    return hashlib.md5(s.encode("utf-8")).hexdigest()[:16]


# ------------------------------------------------------------------ files
def debug_file():
    return os.path.join(paths.debug_dir(), "notifications.json")


def cache_file():
    return os.path.join(paths.sub("cache"), "sprint_notices.json")


def _read(path, default):
    try:
        with open(path, "rb") as fh:
            return json.loads(fh.read().decode("utf-8"))
    except Exception:
        return default


def _write(path, obj):
    try:
        tmp = path + ".tmp"
        with open(tmp, "wb") as fh:
            fh.write(json.dumps(obj, ensure_ascii=False).encode("utf-8"))
        if os.path.exists(path):
            os.remove(path)
        os.rename(tmp, path)
        return True
    except Exception:
        logs.exception("notice_tap: write {0}", path)
        return False


def _load():
    global _debug_rows, _notices
    with _lock:
        if _debug_rows is None:
            rows = _read(debug_file(), [])
            _debug_rows = [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []
            _debug_by_key.clear()
            for r in _debug_rows:
                if r.get("k"):
                    _debug_by_key[r["k"]] = r
        if _notices is None:
            data = _read(cache_file(), {})
            items = data.get("items") if isinstance(data, dict) else None
            _notices = [n for n in items if isinstance(n, dict)] if isinstance(items, list) else []
            _notice_keys.clear()
            for n in _notices:
                if n.get("k"):
                    _notice_keys.add(n["k"])


def reset_for_tests():
    global _debug_rows, _notices
    with _lock:
        t = _timer[0]
        _timer[0] = None
        if t is not None:
            t.cancel()
        _debug_rows = None
        _notices = None
        _debug_by_key.clear()
        _notice_keys.clear()
        _dirty["debug"] = _dirty["notices"] = False


def _schedule_flush():
    with _lock:
        if _timer[0] is not None:
            return
        t = threading.Timer(FLUSH_DELAY, _flush)
        t.daemon = True
        _timer[0] = t
        t.start()


def _flush():
    with _lock:
        _timer[0] = None
        dbg = list(_debug_rows or []) if _dirty["debug"] else None
        ntc = list(_notices or []) if _dirty["notices"] else None
        _dirty["debug"] = _dirty["notices"] = False
    if dbg is not None:
        _write(debug_file(), dbg)
    if ntc is not None and _write(cache_file(), {"items": ntc}):
        _refresh_report()


def _refresh_report():
    """A new sprint notice: the page file of the players has it too (the report is written a little later; one write for a burst)."""
    try:
        from statcollector import report_export
        report_export.write_report_delayed(15.0)
    except Exception:
        pass


def flush_now():
    """For the tests and for stop(): write what is waiting."""
    with _lock:
        t = _timer[0]
        _timer[0] = None
    if t is not None:
        t.cancel()
    _flush()


# ------------------------------------------------------------------ the tap
def _wanted():
    try:
        return bool(config.get("sprint_notices_enabled", True)) and collect.enabled("sprint_notices")
    except Exception:
        return True


def note_item(item, added=True):
    """Records one centre item (see the module doc). Returns the new sprint notice (a dict) or None."""
    row = describe(item)
    topic_raw = row.pop("_topic_raw", None)
    body_raw = row.pop("_body_raw", None)
    now = time.time()
    arrived = row.pop("_t", None) or now
    row["t"] = arrived
    row["time"] = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(arrived))
    row["added"] = bool(added)
    made = None
    try:
        key = _key(row)
        row["k"] = key
        _load()
        with _lock:
            if config.get("dump_service_messages", True):
                old = _debug_by_key.get(key)
                if old is not None:
                    old["n"] = (old.get("n") or 1) + 1
                    old["last"] = now
                else:
                    row["n"] = 1
                    _debug_rows.append(row)
                    _debug_by_key[key] = row
                    if len(_debug_rows) > DEBUG_KEEP:
                        for gone in _debug_rows[:-DEBUG_KEEP]:
                            if _debug_by_key.get(gone.get("k")) is gone:
                                del _debug_by_key[gone.get("k")]
                        del _debug_rows[:-DEBUG_KEEP]
                _dirty["debug"] = True
            if key not in _notice_keys and _wanted():
                parsed = parse_sprint(topic_raw, body_raw)
                if parsed is not None:
                    _notice_keys.add(key)
                    rec = {"k": key, "nid": u"%s:%s" % (row.get("type"), row.get("id")), "acc": accounts.current_id(), "t": arrived,
                           "res": parsed["res"], "enemy": parsed["enemy"], "clan": parsed["clan"], "lb": parsed["lb"], "me": parsed["me"],
                           "pairs": parsed["pairs"], "text": row.get("text")}
                    _notices.append(rec)
                    del _notices[:-NOTICES_KEEP]
                    _dirty["notices"] = True
                    made = rec
                    logs.note("notice_tap: sprint notice {0} vs {1}: clan {2}, leader bonus {3}, mine {4}",
                              parsed["res"], parsed["enemy"], parsed["clan"], parsed["lb"], parsed["me"])
            if _dirty["debug"] or _dirty["notices"]:
                _schedule_flush()
    except Exception:
        logs.exception("notice_tap: note_item")
    return made


def scan_existing():
    """The notices already in the centre when the tap is installed late (the garage had started before the mod did)."""
    n = 0
    try:
        from notification import NotificationMVC
        model = NotificationMVC.g_instance.getModel()
        if model is None:
            return 0
        for item in list(model.collection.getListIterator()):
            note_item(item, added=False)
            n += 1
    except Exception:
        logs.exception("notice_tap: scan_existing")
    return n


def _wrap(cls, name, make):
    raw = cls.__dict__.get(name)
    if raw is None:
        raw = getattr(cls, name)
    if getattr(raw, "_sc_tap", False):
        return False
    ours = make(raw)
    ours._sc_tap = True
    setattr(cls, name, ours)
    _patched.append((cls, name, raw, ours))
    return True


def install(allow_import=True):
    """Wraps NotificationsCollection.addItem and updateItem. True when the wrappers are in place (also when they already were); False when the
    client's module cannot be imported (yet) - the caller may try again later. ``allow_import`` False: only when the client has loaded the
    module itself already (the start of the mod comes before the garage; the module is not pulled in earlier than the client would)."""
    if _patched:
        return True
    if not allow_import and "notification.NotificationsCollection" not in sys.modules:
        return False
    try:
        from notification.NotificationsCollection import NotificationsCollection
    except Exception:
        return False
    try:
        def make_add(orig):
            def addItem(self, item):
                result = orig(self, item)
                try:
                    note_item(item, result)
                except Exception:
                    logs.exception("notice_tap: addItem")
                return result
            return addItem

        def make_update(orig):
            def updateItem(self, typeID, itemID, entity):
                result = orig(self, typeID, itemID, entity)
                try:
                    if result:
                        item = self.getItem(typeID, itemID)
                        if item is not None:
                            note_item(item, False)
                except Exception:
                    logs.exception("notice_tap: updateItem")
                return result
            return updateItem

        _wrap(NotificationsCollection, "addItem", make_add)
        _wrap(NotificationsCollection, "updateItem", make_update)
        logs.note("notice_tap: notification centre tapped")
        return bool(_patched)
    except Exception:
        logs.exception("notice_tap: install")
        return False


def remove():
    try:
        while _patched:
            cls, name, raw, ours = _patched.pop()
            if cls.__dict__.get(name) is ours:
                setattr(cls, name, raw)
        flush_now()
    except Exception:
        logs.exception("notice_tap: remove")


# ------------------------------------------------------------------ for the page
def notices_for(acc):
    """The sprint notices of one account (the ones whose account is not known belong to every account) for the page, oldest first:
    [{t, res, enemy, clan, lb, me, pairs}]. An update of a notice (same type and id, same result and opponent, a few minutes apart) is
    one notice: the later text is kept, the earlier arrival time."""
    try:
        _load()
        want = accounts.norm(acc) or accounts.UNKNOWN
        with _lock:
            rows = [n for n in _notices if isinstance(n, dict)]
        rows.sort(key=lambda n: n.get("t") or 0)
        out = []
        last_by_nid = {}
        for n in rows:
            who = accounts.norm(n.get("acc"))
            if who and who != want:
                continue
            item = dict((k, n.get(k)) for k in ("t", "res", "enemy", "clan", "lb", "me", "pairs") if n.get(k) is not None)
            nid = n.get("nid")
            prev = last_by_nid.get(nid) if nid else None
            if (prev is not None and prev.get("res") == item.get("res") and prev.get("enemy") == item.get("enemy")
                    and (item.get("t") or 0) - (prev.get("t") or 0) <= SAME_NOTICE_SECONDS):
                t0 = prev.get("t")
                prev.clear()
                prev.update(item)
                if t0:
                    prev["t"] = t0
                continue
            out.append(item)
            if nid:
                last_by_nid[nid] = item
        return out
    except Exception:
        logs.exception("notice_tap: notices_for")
        return []
