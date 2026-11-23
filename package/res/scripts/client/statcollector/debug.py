# -*- coding: utf-8 -*-
"""Diagnostic dumps to help adjust the parser against a real client."""

import json
import os
import time

from statcollector import config
from statcollector import logs
from statcollector import paths

_first_done = False
_raw_done = set()

_MAX_DEPTH = 8


def _safe(obj, depth=0):
    """Recursively convert ``obj`` into something ``json.dumps`` can handle."""
    if depth > _MAX_DEPTH:
        return u"<max depth>"
    if obj is None or isinstance(obj, bool):
        return obj
    if isinstance(obj, (int, float)):
        return obj
    try:
        if isinstance(obj, long):  # noqa: F821 py2
            return int(obj)
    except NameError:
        pass
    if isinstance(obj, bytes):
        try:
            return obj.decode("utf-8")
        except Exception:
            return repr(obj)
    try:
        if isinstance(obj, unicode):  # noqa: F821 py2
            return obj
    except NameError:
        if isinstance(obj, str):
            return obj
    if isinstance(obj, dict):
        out = {}
        for k, v in obj.items():
            try:
                key = k if isinstance(k, (str, bytes, type(u""))) else repr(k)   # py2: unicode keys used to come out as "u'name'"
                if isinstance(key, bytes):
                    key = key.decode("utf-8", "replace")
            except Exception:
                key = repr(k)
            out[key] = _safe(v, depth + 1)
        return out
    if isinstance(obj, (list, tuple, set, frozenset)):
        return [_safe(v, depth + 1) for v in obj]
    return repr(obj)


def _write(path, obj):
    try:
        with open(path, "wb") as fh:
            fh.write(json.dumps(_safe(obj), ensure_ascii=False, indent=2).encode("utf-8"))
        logs.note("debug: wrote {0}", path)
        return True
    except Exception:
        logs.exception("debug: write failed {0}", path)
        return False


def dump_first_result(payload):
    global _first_done
    if _first_done or not config.get("dump_first_result", True):
        return
    _first_done = True
    path = os.path.join(paths.debug_dir(), "first_result_dump.json")
    if os.path.isfile(path) and os.path.getsize(path) > 0:
        return
    _write(path, payload)


_MODE_KEEP = 5


def dump_mode_results(kind, arena_id, payload):
    """Keep the raw results of the first few battles of a mode as data/debug/<kind>_results_<id>.json (kind: epic = Линия фронта,
    skirmish = Вылазка, advance = Наступление): the ordinary dump is overwritten at every start of the game, and the records of
    these modes (all tanks of a battle, the points of a sprint, the industrial resource) are designed from the real answer."""
    try:
        dump_recent(kind, arena_id, payload)       # the newest battles of the mode too, trimmed (the first five are kept whole below)
        d = paths.debug_dir()
        have = [f for f in os.listdir(d) if f.startswith(kind + "_results_")]
        path = os.path.join(d, "{0}_results_{1}.json".format(kind, arena_id))
        if len(have) >= _MODE_KEEP or os.path.isfile(path):
            return
        _write(path, {"time": time.ctime(), "arena": arena_id, "payload": _safe(payload, 0)})
    except Exception:
        logs.exception("debug: mode dump")


_RECENT_DIR = "recent"
_RECENT_KEEP = 40              # per kind: the newest battles of a mode stay (the first five are kept whole, forever, by dump_mode_results)
_RECENT_KEEP_SERVICE = 60
_ROSTER_COLS = ("account", "team", "tank", "damage", "kills", "lifeTime", "xp", "capturePoints", "deathReason", "killer")


def _num(v):
    return v if (isinstance(v, (int, float)) and not isinstance(v, bool)) else None


def trim_results(payload):
    """The part of a battle's results that tells where points come from, small enough to keep dozens of them (a whole result is ~70 KB):
    ``personal`` whole (the avatar part and the owner's tank), ``common`` without the compact descriptors of every player, the owner's own row
    of ``avatars``, and a short roster (one row of ``_ROSTER_COLS`` per tank). The sprints of 2026-11-23 left no raw answer behind
    (only the first five of a mode were kept), and the points of a sprint could not be looked for."""
    out = {}
    if not isinstance(payload, dict):
        return out
    personal = payload.get("personal") or {}
    out["personal"] = personal
    common = dict(payload.get("common") or {})
    common.pop("accountCompDescr", None)
    out["common"] = common
    mine = None
    try:
        mine = (personal.get("avatar") or {}).get("accountDBID")
    except Exception:
        mine = None
    avatars = payload.get("avatars") or {}
    if mine is not None:
        row = avatars.get(mine, avatars.get(str(mine)))
        if row is not None:
            out["avatars"] = {str(mine): row}
    rows = []
    try:
        for vid, vl in (payload.get("vehicles") or {}).items():
            v = vl[0] if isinstance(vl, (list, tuple)) and vl else vl
            if isinstance(v, dict):
                rows.append([v.get("accountDBID"), v.get("team"), v.get("typeCompDescr"), _num(v.get("damageDealt")), _num(v.get("kills")),
                             _num(v.get("lifeTime")), _num(v.get("xp")), _num(v.get("capturePoints")), v.get("deathReason"), v.get("killerID")])
    except Exception:
        pass
    out["roster"] = {"cols": list(_ROSTER_COLS), "rows": rows}
    out["players"] = len(payload.get("players") or {})
    return out


def _recent_dir():
    d = os.path.join(paths.debug_dir(), _RECENT_DIR)
    if not os.path.isdir(d):
        os.makedirs(d)
    return d


def _prune_recent(d, kind, keep):
    """Only the newest ``keep`` files of a kind stay (by modification time, then by name)."""
    names = [f for f in os.listdir(d) if f.startswith(kind + "_") and f.endswith(".json")]
    if len(names) <= keep:
        return
    def age(f):
        try:
            return (os.path.getmtime(os.path.join(d, f)), f)
        except OSError:
            return (0, f)
    names.sort(key=age)
    for f in names[:len(names) - keep]:
        try:
            os.remove(os.path.join(d, f))
        except OSError:
            pass


def dump_recent(kind, arena_id, payload):
    """data/debug/recent/<kind>_<arena>.json: the trimmed results of the newest battles of a mode (skirmish, advance, epic), the last
    ``_RECENT_KEEP`` of each. The same battle is written once."""
    try:
        d = _recent_dir()
        path = os.path.join(d, "{0}_{1}.json".format(kind, arena_id))
        if not os.path.isfile(path):
            _write(path, {"time": time.ctime(), "arena": arena_id, "kind": kind, "payload": _safe(trim_results(payload), 0)})
        _prune_recent(d, kind, _RECENT_KEEP)
    except Exception:
        logs.exception("debug: recent dump")


def dump_service_result(arena_id, data):
    """The service-channel battle-results message of an event battle (Вылазка, Наступление and the other modes that are not the random
    battle): its tokens, finished tasks and rewards are where the clan season's tokens of a sprint show up. The newest
    ``_RECENT_KEEP_SERVICE`` stay, as data/debug/recent/service_<arena>.json."""
    try:
        d = _recent_dir()
        path = os.path.join(d, "service_{0}.json".format(arena_id))
        if not os.path.isfile(path):
            _write(path, {"time": time.ctime(), "arena": arena_id, "kind": "service", "payload": _safe(data, 0)})
        _prune_recent(d, "service", _RECENT_KEEP_SERVICE)
    except Exception:
        logs.exception("debug: service result dump")


def dump_epic_results(arena_id, payload):
    dump_mode_results("epic", arena_id, payload)


_SERVICE_KEEP = 60
_SERVICE_OTHER_KEEP = 400
_NOISY_TYPES = (10,)          # 10 = the repair / ammunition purchase after every battle: it fills the log and says nothing new
_service_log = []
_service_other = []
_service_loaded = [False]


def _load_service_logs():
    """The two files are read back once per client start: without that every start threw the messages of the earlier sessions away
    (the notices of the Вылазка evening of 2026-11-20 were gone the next day)."""
    if _service_loaded[0]:
        return
    _service_loaded[0] = True
    for name, target in (("service_messages.json", _service_log), ("service_messages_other.json", _service_other)):
        try:
            with open(os.path.join(paths.debug_dir(), name), "rb") as fh:
                old = json.loads(fh.read().decode("utf-8"))
            if isinstance(old, list):
                target[:0] = old
        except Exception:
            pass


def note_service_message(msg_type, data):
    """The last few service-channel messages that are NOT battle results (the notices after a battle: the industrial resource, the points of
    a sprint, rewards ...) as data/debug/service_messages.json: type, time and a trimmed dump of the data. Bounded (the last 60, each cut
    to ~1.8 KB) so it stays small; the shape of these messages is not known yet."""
    try:
        text = json.dumps(_safe(data, 0), ensure_ascii=False)
        if len(text) > 1800:
            text = text[:1800] + u"..."
        _load_service_logs()
        row = {"time": time.ctime(), "type": msg_type, "data": text}
        _service_log.append(row)
        del _service_log[:-_SERVICE_KEEP]
        _write(os.path.join(paths.debug_dir(), "service_messages.json"), _service_log)
        if msg_type not in _NOISY_TYPES:      # the kinds of message that can carry points and resources: kept far longer, over restarts too
            _service_other.append(row)
            del _service_other[:-_SERVICE_OTHER_KEEP]
            _write(os.path.join(paths.debug_dir(), "service_messages_other.json"), _service_other)
    except Exception:
        logs.exception("debug: service message note")


def dump_dict_once(tag, data):
    """Dump an entire dict once per tag, with every key's full value - for
    a payload shape dump_raw() doesn't know how to inspect selectively
    (dump_raw only expands common/personal/vehicles/players/avatars,
    which don't exist under this shape's own key names)."""
    if tag in _raw_done:
        return
    _raw_done.add(tag)
    _write(os.path.join(paths.debug_dir(), "event_{0}.json".format(tag)),
           {"tag": tag, "time": time.ctime(), "data": _safe(data, 3)})


def dump_raw(args, tag):
    """Dump the raw event args once per tag, going deep into the results dict so
    we can see the exact ``personal`` / ``vehicles`` field names."""
    if tag in _raw_done:
        return
    _raw_done.add(tag)
    try:
        info = {"tag": tag, "time": time.ctime(), "argc": len(args), "args": []}
        for a in args:
            entry = {"type": type(a).__name__}
            if isinstance(a, dict):
                entry["keys"] = sorted(str(k) for k in a.keys())
                for k in ("common", "personal", "vehicles", "players", "avatars"):
                    if k in a:
                        entry[k] = _safe(a[k], 3)
            else:
                attrs = [n for n in dir(a) if not n.startswith("_")]
                entry["attrs"] = attrs
                vals = {}
                for n in attrs:
                    try:
                        v = getattr(a, n)
                        if not callable(v):
                            vals[n] = _safe(v, 3)
                    except Exception as e:
                        vals[n] = "<err %s>" % e
                entry["values"] = vals
            info["args"].append(entry)
        _write(os.path.join(paths.debug_dir(), "event_{0}.json".format(tag)), info)
    except Exception:
        logs.exception("debug: dump_raw failed")
