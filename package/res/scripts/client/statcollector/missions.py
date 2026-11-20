# -*- coding: utf-8 -*-
"""Personal missions («ЛБЗ», PM3) of the logged-in account, stored for the dashboard tab «ЛБЗ».

In the hangar (30 s after it loads, and again when the quests change) the quests of ``IPersonalMissionsController.getAllQuestsPM3()``
are copied into ``data/missions_<account id>.json``:

    {"v": 1, "ts": ..., "acc": "...", "ops": {"8": {"n": "name"}, ...}, "quests": [
        {"id", "nm" (the game's name, "Б-7"), "op" (operation = campaign), "ch" (chain), "lv": [min level, max level], "st": status bit flags,
         "why": reason text when not available,
         "cc": [[key, type, goal, main, award, params, battlesLimit, cumulative, dynamicGoal], ...],   # the conditions
         "pr": the raw progress of the conditions (dict) when the mission is in progress}]}

Status bits ``st``: 1 available, 2 unlocked, 4 in progress, 8 completed, 16 fully completed (with distinction), 32 disabled,
64 can be selected.

The condition keys / params are the client's (damage, kills, assist, spotNumber, win, topByExp ...); the
dashboard turns them into text, because the client's own title comes out as broken text in this Python.
"""

import json
import os
import time

from statcollector import collect
from statcollector import config
from statcollector import logs
from statcollector import paths

_ST = (("isAvailable", 1), ("isUnlocked", 2), ("isInProgress", 4), ("isCompleted", 8), ("isFullCompleted", 16),
       ("isDisabled", 32), ("canBeSelected", 64))
_MAX_QUESTS = 900
_gen = 0


def _file(acc):
    return os.path.join(paths.data_dir(), "missions_{0}.json".format(acc or "0"))


def read_all():
    """{account id: payload} of every missions_*.json in the data folder (for the report)."""
    out = {}
    try:
        d = paths.data_dir()
        for name in os.listdir(d):
            if name.startswith("missions_") and name.endswith(".json"):
                try:
                    with open(os.path.join(d, name), "rb") as fh:
                        p = json.loads(fh.read().decode("utf-8"))
                    if isinstance(p, dict) and p.get("quests") is not None:
                        out[str(p.get("acc") or name[9:-5])] = p
                except Exception:
                    logs.exception("missions: read {0}", name)
    except Exception:
        logs.exception("missions: read_all")
    return out


def _plain(v, depth=0):
    """JSON-able copy: the client hands out frozensets, enums and its own classes in the params."""
    if depth > 6:
        return None
    if v is None or isinstance(v, (bool, int, float)):
        return v
    try:
        if isinstance(v, long):  # noqa: F821 (py2)
            return int(v)
    except NameError:
        pass
    if isinstance(v, bytes):
        try:
            return v.decode("utf-8")
        except Exception:
            return None
    try:
        if isinstance(v, unicode):  # noqa: F821 (py2)
            return v
    except NameError:
        if isinstance(v, str):
            return v
    if isinstance(v, dict):
        return dict((str(k), _plain(x, depth + 1)) for k, x in v.items())
    if isinstance(v, (list, tuple, set, frozenset)):
        return [_plain(x, depth + 1) for x in v]
    return str(v)


def _call(obj, name):
    try:
        fn = getattr(obj, name, None)
        if fn is None:
            return None
        return fn() if callable(fn) else fn
    except Exception:
        return None


def _text(v):
    """The client's name as text (utf-8 bytes in this Python), None when there is none."""
    if v is None:
        return None
    if isinstance(v, bytes):
        try:
            return v.decode("utf-8")
        except Exception:
            return None
    try:
        return u"{0}".format(v)
    except Exception:
        return None


def operations(ctrl, op_ids):
    """{operation id (text): {"n": name}} - what the game calls the operation (campaign); missing names are simply absent."""
    out = {}
    for op in sorted(set(op_ids)):
        if op is None:
            continue
        try:
            o = ctrl.getOperationById(op)
        except Exception:
            o = None
        if o is None:
            continue
        name = None
        for fn in ("getShortUserName", "getUserName", "getName"):
            name = _text(_call(o, fn))
            if name:
                break
        out[str(op)] = {"n": name} if name else {}
    return out


def quest_row(q):
    """One quest -> the stored row (None when it has no conditions at all)."""
    cfg = _call(q, "getConditionsConfig") or {}
    cc = []
    for key, c in cfg.items():
        conf = (c.get("config") if isinstance(c, dict) else None) or {}
        cc.append([str(key), str(c.get("type")) if isinstance(c, dict) else None, conf.get("goal"),
                   1 if conf.get("isMain") else 0, 1 if conf.get("isAward") else 0,
                   _plain(conf.get("params") or {}), conf.get("battlesLimit"),
                   1 if conf.get("isCumulative") else 0, 1 if conf.get("dynamicGoal") else 0])
    st = 0
    why = None
    for name, bit in _ST:
        v = _call(q, name)
        if name == "isAvailable" and isinstance(v, (tuple, list)):
            if v and v[0]:
                st |= bit
            elif len(v) > 1:
                why = str(v[1])
        elif v:
            st |= bit
    row = {"id": _call(q, "getID"), "nm": _text(_call(q, "getUserName")), "op": _call(q, "getOperationID"), "ch": _call(q, "getChainID"),
           "lv": [_call(q, "getVehMinLevel"), _call(q, "getVehMaxLevel")], "st": st, "cc": cc}
    if why:
        row["why"] = why
    pr = _call(q, "getConditionsProgress")
    if pr:
        row["pr"] = _plain(pr)
    return row


def collect_quests():
    from helpers import dependency
    from skeletons.gui.game_control import IPersonalMissionsController
    ctrl = dependency.instance(IPersonalMissionsController)
    try:
        qs = ctrl.getAllQuests()      # the older campaigns (operations 1-7) and the current ones (8 and up)
    except Exception:
        qs = ctrl.getAllQuestsPM3()
    items = qs.values() if hasattr(qs, "values") else list(qs)
    rows = []
    for q in items[:_MAX_QUESTS]:
        try:
            rows.append(quest_row(q))
        except Exception:
            logs.exception("missions: quest row")
    ops = {}
    try:
        ops = operations(ctrl, [r.get("op") for r in rows])
    except Exception:
        logs.exception("missions: operations")
    return rows, ops


def save(acc, rows, ops=None):
    p = _file(acc)
    tmp = p + ".tmp"
    blob = json.dumps({"v": 1, "ts": int(time.time()), "acc": str(acc or ""), "ops": ops or {}, "quests": rows}, separators=(",", ":"))
    with open(tmp, "wb") as fh:
        fh.write(blob.encode("utf-8"))
    if os.path.isfile(p):
        os.remove(p)
    os.rename(tmp, p)


def run():
    """Hangar hook: read the quests of the logged-in account and store them. Never raises."""
    if not config.get("missions_export", True) or not collect.enabled("missions"):
        return
    try:
        from statcollector import accounts
        acc = accounts.current_id()
        rows, ops = collect_quests()
        if not rows:
            return
        save(acc, rows, ops)
        logs.note("missions: {0} quests of account {1} saved", len(rows), acc)
    except Exception:
        logs.exception("missions: run")
