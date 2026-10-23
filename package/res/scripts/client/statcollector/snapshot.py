# -*- coding: utf-8 -*-
"""The player's own "overall / за месяц / за сессию" numbers for the Сводка tab - PER ACCOUNT.

Redesigned 2026-10-01 (the user's own idea) to need zero ongoing external
API calls, replacing the old daily-snapshot-diffing approach that depended
on lesta_api.py's "statistics.all" fetch running every day forever:

    one real stats pull per account, ever (ensure_baseline(), via kttc_api.fetch_baseline)
      -> saved to data/snapshots/_baseline_<account id>.json, never touched again
    + everything since that point, summed from that account's OWN captured battles
      (the index entries with ``acc`` == the account)
      -> "overall" = baseline + own totals since baseline.ts
      -> "month"/"session" = own totals in that window alone, no baseline needed

Several accounts (2026-10): accounts are never mixed - each has its own baseline file, its own totals and its own
"session" (the trailing run of ITS battles with gaps under an hour; no ``_session.json`` any more - that file held one
timestamp for everybody and was never refreshed). An account KTTC has no data for (a fresh one) gets no real
baseline: "overall" is then its captured battles alone (``source: "captures"``); the failed attempt is remembered in
the baseline file (``tried``) and repeated at most every 24 h, so a login does not hit KTTC every time.
"""

import json
import os
import time

from statcollector import accounts
from statcollector import logs
from statcollector import paths
from statcollector import storage

SESSION_GAP = 3600          # seconds between two battles that still belong to one session (same as the dashboard)
RETRY_AFTER = 24 * 3600     # a baseline attempt that found nothing is repeated after this long


def _baseline_name(acc):
    return "_baseline_{0}.json".format(acc)


def _file(name):
    return os.path.join(paths.snapshots_dir(), name)


def _save(name, obj):
    try:
        tmp = _file(name) + ".tmp"
        with open(tmp, "wb") as fh:
            fh.write(json.dumps(obj, ensure_ascii=False).encode("utf-8"))
        storage._replace_file(tmp, _file(name))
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


def read_baseline(acc):
    """The saved baseline of one account ({account_id, ts, battles, wins, damage_dealt, wn8}) or None. A file that
    only records a failed attempt ({account_id, tried}) reads as None too."""
    acc = accounts.norm(acc)
    if not acc:
        return None
    b = _load(_baseline_name(acc))
    return b if b and b.get("battles") is not None else None


def ensure_baseline(account_id):
    """One-time per account: pull real battles/wins/damage/WN8 from KTTC and save them
    forever. No-ops instantly once a baseline already exists on disk - not
    a periodic refresh, by design (see module docstring). An account with nothing at
    KTTC is retried at most once a day."""
    acc = accounts.norm(account_id)
    if not acc or acc == accounts.UNKNOWN:
        return
    cur = _load(_baseline_name(acc))
    if cur is not None:
        if cur.get("battles") is not None:
            return
        if time.time() - (cur.get("tried") or 0) < RETRY_AFTER:
            return
    try:
        from statcollector import kttc_api
        ov = kttc_api.fetch_baseline(acc)
        if not ov:
            _save(_baseline_name(acc), {"account_id": int(acc), "tried": int(time.time())})
            return
        _save(_baseline_name(acc), {
            "account_id": int(acc),
            "ts": int(time.time()),
            "battles": ov.get("battles"),
            "wins": ov.get("wins"),
            "damage_dealt": ov.get("damageDealt"),
            "wn8": ov.get("wn8"),
        })
        logs.note("snapshot: baseline of {0} captured (battles={1}, wn8={2})",
                  acc, ov.get("battles"), ov.get("wn8"))
    except Exception:
        logs.exception("snapshot: ensure_baseline failed")


def _entries(acc, index=None):
    index = storage.read_index() if index is None else index
    return [e for e in index if (accounts.norm(e.get("acc")) or accounts.UNKNOWN) == acc]


def session_start(acc, index=None):
    """Start ts of the account's current / last session: the first battle of the trailing run of ITS battles in which
    two neighbours are less than SESSION_GAP apart. None when it has no battles."""
    ts = sorted(e.get("ts") or 0 for e in _entries(acc, index) if e.get("ts"))
    if not ts:
        return None
    start = ts[-1]
    for t in reversed(ts[:-1]):
        if start - t > SESSION_GAP:
            break
        start = t
    return start


def _own_totals_since(ts_from, acc=None, index=None):
    """Sum of one account's own captured battles with ts >= ts_from, across every
    mode (matching how the old Lesta-API "statistics.all" blended every
    mode too). WN8 is a plain average over battles that have one - same
    convention storage.py's own byType aggregate already uses
    (wn8Sum/wn8Count), not damage-weighted."""
    acc = accounts.norm(acc) or accounts.default_id()
    battles = wins = damage = wn8_sum = wn8_count = 0
    pts_sum = pts_count = 0
    for e in _entries(acc, index):
        if (e.get("ts") or 0) < ts_from:
            continue
        battles += 1
        if e.get("result") == "win":
            wins += 1
        damage += e.get("dmg") or 0
        if e.get("wn8") is not None and e.get("battleType") == u"Случайный бой":   # WN8 is a number of random battles only
            wn8_sum += e["wn8"]
            wn8_count += 1
        if e.get("pts") is not None:   # Натиск rating points (storage.py index entry)
            pts_sum += e["pts"]
            pts_count += 1
    out = {
        "battles": battles, "wins": wins, "damage_dealt": damage,
        "wn8": round(wn8_sum / float(wn8_count), 1) if wn8_count else None,
    }
    if pts_count:   # the keys exist only when the window has Натиск battles with points
        out["pts"] = pts_sum
        out["ptsBattles"] = pts_count
    return out


def _window_block(totals):
    if not totals["battles"]:
        return None
    b = totals["battles"]
    out = {
        "battles": b,
        "winRate": round(100.0 * totals["wins"] / b, 2),
        "avgDamage": round(float(totals["damage_dealt"]) / b, 1) if totals["damage_dealt"] else None,
        "wn8": totals["wn8"],
    }
    if totals.get("pts") is not None:   # only when the window has Натиск battles with points
        out["pts"] = totals["pts"]
        out["ptsBattles"] = totals.get("ptsBattles") or 0
    return out


def summary(account_id=None, index=None):
    """{overall, month, session} of ONE account for the dashboard (default account: the logged-in / newest one), or {}
    when the account has neither a baseline nor a single captured battle. Without a baseline "overall" is the
    captured battles alone and says so (``source: "captures"``)."""
    acc = accounts.norm(account_id) or accounts.default_id()
    if not acc:
        return {}
    index = storage.read_index() if index is None else index
    base = read_baseline(acc)
    since_base = _own_totals_since((base or {}).get("ts") or 0, acc, index)
    if not base and not since_base["battles"]:
        return {}
    base = base or {}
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
        "wn8": since_base["wn8"] if (since_base["battles"] >= 10 or not base) else base.get("wn8"),
        "source": "baseline" if base else "captures",
    }}
    month = _window_block(_own_totals_since(time.time() - 30 * 86400, acc, index))
    if month:
        out["month"] = month
    start = session_start(acc, index)
    if start:
        session = _window_block(_own_totals_since(start, acc, index))
        if session:
            session["start"] = start
            out["session"] = session
    return out
