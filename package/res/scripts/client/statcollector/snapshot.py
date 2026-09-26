# -*- coding: utf-8 -*-
"""Daily snapshots of the player's own account.

The Lesta API exposes no history, so to show "за месяц" / "за сессию" numbers we
store a snapshot of our own totals once per day and diff against it.

    data/snapshots/<YYYY-MM-DD>.json   one per day
    data/snapshots/latest.json         most recent fetch
    data/snapshots/_session.json       taken once at client start
"""

import json
import os
import threading
import time

from statcollector import lesta_api
from statcollector import logs
from statcollector import paths
from statcollector import wn8 as wn8mod

_expected = wn8mod.ExpectedValues()
_session_taken = False


def set_expected(ev):
    global _expected
    if ev is not None:
        _expected = ev


def _file(name):
    return os.path.join(paths.snapshots_dir(), name)


def _save(name, obj):
    try:
        with open(_file(name), "wb") as fh:
            fh.write(json.dumps(obj, ensure_ascii=False).encode("utf-8"))
    except Exception:
        logs.exception("snapshot: save {0}", name)


def _load(name):
    try:
        p = _file(name)
        if os.path.isfile(p):
            with open(p, "rb") as fh:
                return json.loads(fh.read().decode("utf-8"))
    except Exception:
        logs.exception("snapshot: load {0}", name)
    return None


def _build(my_id):
    data = lesta_api.fetch_self_snapshot(my_id)
    acc = data.get("account") or {}
    tanks = data.get("tanks") or []
    w, _ = wn8mod.wn8_from_totals(tanks, _expected)
    return {
        "account_id": int(my_id),
        "ts": int(time.time()),
        "date": time.strftime("%Y-%m-%d"),
        "battles": acc.get("battles"),
        "wins": acc.get("wins"),
        "damage_dealt": acc.get("damage_dealt"),
        "wn8": w,
        # WG's own "Личный рейтинг" (global_rating), straight from account/
        # info - unlike wn8 this isn't ours to recompute from a delta of raw
        # per-tank stats (WG never published the formula, same reason issue
        # #1/WNX got closed), so month/session below can only report how
        # much this absolute number moved, not a from-scratch "session
        # rating".
        "globalRating": acc.get("global_rating"),
        "tanks": tanks,
    }


def refresh_async(my_id):
    if not my_id:
        return
    t = threading.Thread(target=_refresh, args=(my_id,), name="StatCollectorSnapshot")
    t.setDaemon(True)
    t.start()


def _refresh(my_id):
    global _session_taken
    try:
        snap = _build(my_id)
        if not snap.get("battles"):
            return
        _save("latest.json", snap)
        _save("{0}.json".format(snap["date"]), snap)
        if not _session_taken and _load("_session.json") is None:
            _save("_session.json", snap)
        if not _session_taken:
            _session_taken = True
        logs.note("snapshot: refreshed (battles={0}, wn8={1})", snap.get("battles"), snap.get("wn8"))
    except Exception:
        logs.exception("snapshot: refresh failed")


def mark_session_start(my_id):
    """Force '_session.json' to reflect right now (call once at client start)."""
    if _load("_session.json") is not None:
        return
    refresh_async(my_id)


# ---------------------------------------------------------------------------

def _delta(cur, base):
    if not cur or not base:
        return None
    cb = (cur.get("battles") or 0) - (base.get("battles") or 0)
    if cb <= 0:
        return None
    cw = (cur.get("wins") or 0) - (base.get("wins") or 0)
    cd = (cur.get("damage_dealt") or 0) - (base.get("damage_dealt") or 0)
    w, _ = wn8mod.wn8_from_totals(_tank_delta(cur.get("tanks"), base.get("tanks")), _expected)
    gr_cur, gr_base = cur.get("globalRating"), base.get("globalRating")
    return {
        "battles": cb,
        "winRate": round(100.0 * cw / cb, 2),
        "avgDamage": round(float(cd) / cb, 1) if cd else None,
        "wn8": w,
        # raw diff of WG's own absolute rating over the window, not a
        # recomputed "session-only" value (see _build()'s comment) - still
        # honest/useful as "your rating moved from X to Y in this session".
        "globalRating": (gr_cur - gr_base) if (gr_cur is not None and gr_base is not None) else None,
    }


def _tank_delta(cur_tanks, base_tanks):
    base = {t.get("tank_id"): t for t in (base_tanks or [])}
    out = []
    for t in (cur_tanks or []):
        b = base.get(t.get("tank_id"))
        if not b:
            out.append(t)
            continue
        db = (t.get("battles") or 0) - (b.get("battles") or 0)
        if db <= 0:
            continue
        out.append({
            "tank_id": t.get("tank_id"),
            "battles": db,
            "wins": (t.get("wins") or 0) - (b.get("wins") or 0),
            "damage": (t.get("damage") or 0) - (b.get("damage") or 0),
            "frags": (t.get("frags") or 0) - (b.get("frags") or 0),
            "spotted": (t.get("spotted") or 0) - (b.get("spotted") or 0),
            "def_points": (t.get("def_points") or 0) - (b.get("def_points") or 0),
        })
    return out


def _oldest_monthly():
    best = None
    now = time.time()
    try:
        for fn in os.listdir(paths.snapshots_dir()):
            if not fn.endswith(".json") or fn.startswith("_") or fn in ("latest.json",):
                continue
            snap = _load(fn)
            if not snap or not snap.get("ts"):
                continue
            age_days = (now - snap["ts"]) / 86400.0
            if age_days >= 30:
                if best is None or snap["ts"] > best["ts"]:
                    best = snap
            elif best is None:
                # keep the oldest available as a fallback
                if not hasattr(_oldest_monthly, "_fallback") or snap["ts"] < _oldest_monthly._fallback.get("ts", now):
                    _oldest_monthly._fallback = snap
    except Exception:
        logs.exception("snapshot: _oldest_monthly")
    if best is None:
        best = getattr(_oldest_monthly, "_fallback", None)
    return best


def summary():
    """Return {overall, month, session} for the dashboard, or {} if unavailable."""
    cur = _load("latest.json")
    if not cur:
        return {}
    out = {"overall": {
        "battles": cur.get("battles"),
        "winRate": round(100.0 * (cur.get("wins") or 0) / cur["battles"], 2) if cur.get("battles") else None,
        "avgDamage": round(float(cur.get("damage_dealt") or 0) / cur["battles"], 1) if cur.get("battles") else None,
        "wn8": cur.get("wn8"),
        "globalRating": cur.get("globalRating"),
    }}
    m = _delta(cur, _oldest_monthly())
    if m:
        out["month"] = m
    s = _delta(cur, _load("_session.json"))
    if s:
        out["session"] = s
    return out
