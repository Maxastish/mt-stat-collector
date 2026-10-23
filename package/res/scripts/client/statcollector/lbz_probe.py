# -*- coding: utf-8 -*-
"""One-shot hangar probe: writes ``data/debug/lbz_probe.json`` once per game run.

It records what the client really returns for the personal missions of the account (PM3 quests: conditions config, progress,
availability) and for the Натиск rank settings (``comp7RanksConfig``), so the ЛБЗ tab and the rank progress can be built on real
formats instead of guesses. Read-only; every call is isolated, a failure of one only shows up in the dump as an error string.
"""

import time

from statcollector import config
from statcollector import debug
from statcollector import logs
from statcollector import paths

import os

_done = False
_MAX_QUESTS = 260

_QUEST_CALLS = (
    "getID", "getUserName", "getDescription", "getType", "isUnlocked", "isAvailable", "isInProgress", "isFullCompleted",
    "isDisabled", "canBeSelected", "isCompleted", "getVehMinLevel", "getVehMaxLevel", "getVehicleClasses", "getNations",
    "getConditionsConfig", "getConditionsProgress", "getOperationID", "getChainID", "getFinishTime", "getStartTime",
)


def _call(obj, name):
    try:
        fn = getattr(obj, name, None)
        if fn is None:
            return None
        v = fn() if callable(fn) else fn
        return v
    except Exception as e:
        return u"<error: {0}>".format(e)


def _quest_row(q):
    row = {}
    for name in _QUEST_CALLS:
        v = _call(q, name)
        if v is not None:
            row[name] = v
    row["_class"] = q.__class__.__name__
    return row


def _missions():
    from helpers import dependency
    out = {}
    ctrl = None
    try:
        from skeletons.gui.game_control import IPersonalMissionsController
        ctrl = dependency.instance(IPersonalMissionsController)
    except Exception as e:
        out["controllerError"] = u"{0}".format(e)
    if ctrl is not None:
        # the operations (campaigns) the controller knows, and the quests of the older (non-PM3) campaigns
        try:
            ops = ctrl.getOperations()
            out["getOperations"] = [{"key": k, "class": v.__class__.__name__, "name": _call(v, "getUserName") or _call(v, "getName"),
                                     "short": _call(v, "getShortUserName"), "id": _call(v, "getID")}
                                    for k, v in (ops.items() if hasattr(ops, "items") else enumerate(ops))]
        except Exception as e:
            out["getOperations"] = u"<error: {0}>".format(e)
        for getter in ("getAllQuests", "getAllQuestsPM3", "getQuestsPM3", "getAvailableQuestsPM3"):
            fn = getattr(ctrl, getter, None)
            if fn is None:
                continue
            try:
                qs = fn()
            except Exception as e:
                out[getter] = u"<error: {0}>".format(e)
                continue
            rows = []
            try:
                items = qs.values() if hasattr(qs, "values") else list(qs)
            except Exception:
                items = []
            for q in items[:_MAX_QUESTS]:
                rows.append(_quest_row(q))
            out[getter] = {"count": len(items), "quests": rows}
    return out


def _comp7():
    out = {}
    try:
        from helpers import dependency
        from skeletons.gui.lobby_context import ILobbyContext
        lc = dependency.instance(ILobbyContext)
        sg = lc.getServerSettings()
        for name in ("comp7RanksConfig", "comp7Config", "comp7PrestigeRanksConfig"):
            v = getattr(sg, name, None)
            if v is not None:
                out[name] = v if not callable(v) else _call(sg, name)
        try:
            out["comp7Ranks"] = sg.comp7RanksConfig.__dict__
        except Exception:
            pass
    except Exception as e:
        out["error"] = u"{0}".format(e)
    return out


def run():
    """Called from main once the hangar is up; safe to call many times (works once per run)."""
    global _done
    if _done or not config.get("lbz_probe", True):
        return
    _done = True
    path = os.path.join(paths.debug_dir(), "lbz_probe.json")
    try:
        if os.path.isfile(path) and time.time() - os.path.getmtime(path) < 6 * 3600:
            return                      # a fresh dump is there already
    except Exception:
        pass
    dump = {"ts": int(time.time())}
    for key, fn in (("personalMissions", _missions), ("comp7", _comp7)):
        try:
            dump[key] = fn()
        except Exception as e:
            dump[key] = u"<error: {0}>".format(e)
            logs.exception("lbz_probe: {0}", key)
    old = debug._MAX_DEPTH
    debug._MAX_DEPTH = 14               # the condition params (class / nation / reason lists) sit deep in the config
    try:
        debug._write(path, dump)
    finally:
        debug._MAX_DEPTH = old
