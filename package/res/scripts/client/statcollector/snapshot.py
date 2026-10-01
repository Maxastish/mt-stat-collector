# -*- coding: utf-8 -*-
"""The player's own "overall / за месяц / за сессию" numbers for the Сводка tab.

Redesigned 2026-10-01 (the user's own idea) to need zero ongoing external
API calls, replacing the old daily-snapshot-diffing approach that depended
on lesta_api.py's "statistics.all" fetch running every day forever:

    one real stats pull, ever (ensure_baseline(), via kttc_api.fetch_baseline)
      -> saved to data/snapshots/_baseline.json, never touched again
    + everything since that point, summed from our OWN captured battles
      (storage.read_index(), which we already have complete and accurate)
      -> "overall" = baseline + own totals since baseline.ts
      -> "month"/"session" = own totals in that window alone, no baseline needed

The old per-day snapshot files (data/snapshots/<date>.json, latest.json)
are no longer written or read - a single _baseline.json plus a _session.json
(now just a timestamp, not a full API snapshot) is all this needs.
"""

import json
import os
import time

from statcollector import logs
from statcollector import paths
from statcollector import storage

_BASELINE_FILE = "_baseline.json"
_SESSION_FILE = "_session.json"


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


def ensure_baseline(account_id):
    """One-time: pull real battles/wins/damage/WN8 from KTTC and save them
    forever. No-ops instantly once a baseline already exists on disk - not
    a periodic refresh, by design (see module docstring)."""
    if not account_id or _load(_BASELINE_FILE) is not None:
        return
    try:
        from statcollector import kttc_api
        ov = kttc_api.fetch_baseline(account_id)
        if not ov:
            return
        _save(_BASELINE_FILE, {
            "account_id": int(account_id),
            "ts": int(time.time()),
            "battles": ov.get("battles"),
            "wins": ov.get("wins"),
            "damage_dealt": ov.get("damageDealt"),
            "wn8": ov.get("wn8"),
        })
        logs.note("snapshot: baseline captured (battles={0}, wn8={1})",
                  ov.get("battles"), ov.get("wn8"))
    except Exception:
        logs.exception("snapshot: ensure_baseline failed")


def mark_session_start():
    """Record 'right now' as the session start, once per process."""
    if _load(_SESSION_FILE) is None:
        _save(_SESSION_FILE, {"ts": int(time.time())})


def _session_start_ts():
    s = _load(_SESSION_FILE)
    return (s or {}).get("ts") or int(time.time())


def _own_totals_since(ts_from):
    """Sum of our own captured battles with ts >= ts_from, across every
    mode (matching how the old Lesta-API "statistics.all" blended every
    mode too). WN8 is a plain average over battles that have one - same
    convention storage.py's own byType aggregate already uses
    (wn8Sum/wn8Count), not damage-weighted."""
    battles = wins = damage = wn8_sum = wn8_count = 0
    for e in storage.read_index():
        if (e.get("ts") or 0) < ts_from:
            continue
        battles += 1
        if e.get("result") == "win":
            wins += 1
        damage += e.get("dmg") or 0
        if e.get("wn8") is not None:
            wn8_sum += e["wn8"]
            wn8_count += 1
    return {
        "battles": battles, "wins": wins, "damage_dealt": damage,
        "wn8": round(wn8_sum / float(wn8_count), 1) if wn8_count else None,
    }


def _window_block(totals):
    if not totals["battles"]:
        return None
    b = totals["battles"]
    return {
        "battles": b,
        "winRate": round(100.0 * totals["wins"] / b, 2),
        "avgDamage": round(float(totals["damage_dealt"]) / b, 1) if totals["damage_dealt"] else None,
        "wn8": totals["wn8"],
    }


def summary():
    """Return {overall, month, session} for the dashboard, or {} until the
    one-time baseline has been captured."""
    base = _load(_BASELINE_FILE)
    if not base:
        return {}
    since_base = _own_totals_since(base.get("ts") or 0)
    overall_battles = (base.get("battles") or 0) + since_base["battles"]
    overall_wins = (base.get("wins") or 0) + since_base["wins"]
    overall_damage = (base.get("damage_dealt") or 0) + since_base["damage_dealt"]
    out = {"overall": {
        "battles": overall_battles,
        "winRate": round(100.0 * overall_wins / overall_battles, 2) if overall_battles else None,
        "avgDamage": round(float(overall_damage) / overall_battles, 1) if overall_battles else None,
        # the baseline's own real WN8 right after install, when we might
        # only have a couple of self-captured battles to average over -
        # switches to our own running average once that's substantial
        # enough to mean something (10 battles, arbitrary but reasonable).
        "wn8": since_base["wn8"] if since_base["battles"] >= 10 else base.get("wn8"),
    }}
    month = _window_block(_own_totals_since(time.time() - 30 * 86400))
    if month:
        out["month"] = month
    session = _window_block(_own_totals_since(_session_start_ts()))
    if session:
        out["session"] = session
    return out
