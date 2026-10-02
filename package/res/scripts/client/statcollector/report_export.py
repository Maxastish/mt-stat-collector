# -*- coding: utf-8 -*-
"""Assemble the dashboard data blob and write a self-contained ``index.html``."""

import json
import os
import threading
import time

from statcollector import VERSION
from statcollector import cache
from statcollector import config
from statcollector import game_icons
from statcollector import logs
from statcollector import moe_snapshot
from statcollector import paths
from statcollector import snapshot
from statcollector import storage

_PLACEHOLDER = "/*__STATCOLLECTOR_DATA__*/"
_write_lock = threading.Lock()


def build_data():
    idx = storage.read_index()
    agg = storage.read_aggregate()
    seen = storage.read_players_seen()

    keep = int(config.get("keep_full_battles", 500) or 500)
    recent = [e for e in idx if not e.get("pruned")][-keep:]
    battle_recs = []
    account_ids = set()
    for e in recent:
        rec = storage.read_battle(e.get("file") or e.get("id"))
        if not rec:
            continue
        _gather_account_ids(rec, account_ids)
        battle_recs.append(rec)

    # every account is read from disk at most once here, then reused both
    # for the roster stats below and the standalone playerCache blob - the
    # old code called cache.overall() once per (battle, player) pair *and*
    # again per unique account across two more passes, which meant thousands
    # of redundant synchronous disk reads on every F9 press as battle count
    # grew (confirmed: multi-second delay opening the dashboard at 68
    # battles). Skipped entirely when neither stats source is configured,
    # since every read is then guaranteed to come back empty anyway. KTTC
    # (see kttc_api.py) is the free fallback when Lesta's own API isn't set
    # up - _account_overall() below prefers Lesta's cache.overall() (a real
    # lifetime total) and only falls back to the KTTC-sourced entry
    # (windowed, see kttc_api.py's own docstring for why) when Lesta has
    # nothing for that account.
    player_cache = {}
    if config.api_enabled() or config.get("kttc_enabled", True):
        for aid in list(account_ids)[:2000]:
            ov = _account_overall(aid)
            if ov:
                player_cache[str(aid)] = ov
        for aid in seen.keys():
            if aid not in player_cache:
                ov = _account_overall(aid)
                if ov:
                    player_cache[aid] = ov

    battles = {}
    for rec in battle_recs:
        _apply_player_cache(rec, player_cache)
        battles[str(rec.get("id"))] = rec

    return {
        "generatedAt": int(time.time()),
        "version": VERSION,
        "apiEnabled": config.api_enabled(),
        "index": idx,
        "aggregate": agg,
        "battles": battles,
        "playersSeen": seen,
        "playerCache": player_cache,
        "summary": _safe(snapshot.summary),
        "achievementsRu": _achievements_map(),
        "heatmaps": _safe(storage.read_heatmaps),
        # real "отметка на орудии" (marks of excellence) percentage, captured
        # from the vehicle's own dossier in the garage - see moe_snapshot.py.
        # Garage-only data, only loosely time-correlated with any one battle
        # (timestamped independently whenever that tank was next selected).
        # _safe() isn't used here since it falls back to {} (a dict), but
        # this is a list - an empty dict would break the dashboard's .forEach.
        "moeSnapshots": _safe_list(moe_snapshot.read_snapshots),
        # absolute path to our permanent per-battle replay copies (see
        # replay_actions.py) - battles with index entry "hasReplay":true
        # have a file at "<replaysDir>/<id>.mtreplay". Browsers won't launch
        # a local .exe from a clicked link, so the dashboard just shows this
        # path for the user to open themselves (double-click in Explorer
        # plays it via the client's own file association).
        "replaysDir": _safe_str(lambda: paths.sub("replays")),
    }


def _account_overall(account_id):
    entry = cache.read(account_id)  # one disk read per account, not two
    if not entry:
        return None
    ov = entry.get("overall")
    if ov:
        ov = dict(ov)
        ov.setdefault("source", "lesta-api")
        return ov
    return entry.get("kttcOverall")


def _gather_account_ids(rec, account_ids):
    for team in (rec.get("teams") or {}).values():
        for pl in team.get("players", []) or []:
            aid = pl.get("accountId")
            if aid:
                account_ids.add(aid)


def _apply_player_cache(rec, player_cache):
    for team in (rec.get("teams") or {}).values():
        for pl in team.get("players", []) or []:
            aid = pl.get("accountId")
            if not aid:
                continue
            ov = player_cache.get(str(aid))
            if ov:
                pl["stats"] = {
                    "battles": ov.get("battles"),
                    "winRate": ov.get("winRate"),
                    "avgDamage": ov.get("avgDamage"),
                    "wn8": ov.get("wn8"),
                    "globalRating": ov.get("globalRating"),
                    "source": ov.get("source", "lesta-api"),
                }


def _bundled_text(name):
    """Read a bundled asset. Prefer the generated ``assets`` module (works from
    inside a packed .mtmod, where the virtual filesystem may not expose data
    files); fall back to reading the file from disk (dev / .wotmod)."""
    try:
        from statcollector import assets
        val = {
            "dashboard.html": getattr(assets, "DASHBOARD_HTML", None),
            "achievements_ru.json": getattr(assets, "ACHIEVEMENTS_RU_JSON", None),
        }.get(name)
        if val:
            return val
    except Exception:
        pass
    blob = paths.read_bundled(name)
    if isinstance(blob, bytes):
        return blob.decode("utf-8")
    return blob


def _achievements_map():
    blob = _bundled_text("achievements_ru.json")
    if not blob:
        return {}
    try:
        return json.loads(blob)
    except Exception:
        return {}


def _safe(fn):
    try:
        return fn() or {}
    except Exception:
        logs.exception("report_export: {0} failed", getattr(fn, "__name__", fn))
        return {}


def _safe_list(fn):
    try:
        return fn() or []
    except Exception:
        logs.exception("report_export: {0} failed", getattr(fn, "__name__", fn))
        return []


def _safe_str(fn):
    try:
        return fn() or None
    except Exception:
        logs.exception("report_export: {0} failed", getattr(fn, "__name__", fn))
        return None


def _copy_game_icons():
    """Copy the game's stat icons beside index.html (see game_icons.py); the
    dashboard falls back to built-in glyphs for anything missing."""
    dirs = [paths.game_dir()]
    extra = os.environ.get("STATCOLLECTOR_GAME_DIR")
    if extra:
        dirs.append(extra)
    game_icons.ensure_icons(os.path.join(paths.report_dir(), "game_icons"), dirs)


def write_report():
    """Render ``data/report/index.html`` and return its path (or None)."""
    with _write_lock:
        tpl = _bundled_text("dashboard.html")
        if not tpl:
            logs.error("report_export: dashboard.html not available")
            return None
        data = build_data()
        blob = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        payload = "window.__DATA__=" + blob + ";"
        if _PLACEHOLDER in tpl:
            html = tpl.replace(_PLACEHOLDER, payload)
        else:
            html = tpl.replace("</head>", "<script>{0}</script></head>".format(payload), 1)
        try:
            _copy_game_icons()
        except Exception:
            logs.exception("report_export: copying game icons failed")
        out = os.path.join(paths.report_dir(), "index.html")
        tmp = out + ".tmp"
        try:
            with open(tmp, "wb") as fh:
                fh.write(html.encode("utf-8"))
            if os.path.isfile(out):
                os.remove(out)
            os.rename(tmp, out)
            logs.note("report_export: wrote {0} ({1} battles)", out, len(data.get("battles", {})))
            return out
        except Exception:
            logs.exception("report_export: write failed")
            return None


def write_report_async():
    """Regenerate index.html on a background thread, without opening a browser
    or notifying - keeps an already-open dashboard tab current on a plain
    page reload (F5), without needing to press the hotkey first."""
    t = threading.Thread(target=write_report, name="StatCollectorAutoRefresh")
    t.setDaemon(True)
    t.start()
