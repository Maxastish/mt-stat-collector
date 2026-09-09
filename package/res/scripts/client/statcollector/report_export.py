# -*- coding: utf-8 -*-
"""Assemble the dashboard data blob and write a self-contained ``index.html``."""

import json
import os
import time

from statcollector import VERSION
from statcollector import cache
from statcollector import config
from statcollector import logs
from statcollector import paths
from statcollector import snapshot
from statcollector import storage

_PLACEHOLDER = "/*__STATCOLLECTOR_DATA__*/"


def build_data():
    idx = storage.read_index()
    agg = storage.read_aggregate()
    seen = storage.read_players_seen()

    keep = int(config.get("keep_full_battles", 500) or 500)
    recent = [e for e in idx if not e.get("pruned")][-keep:]
    battles = {}
    account_ids = set()
    for e in recent:
        rec = storage.read_battle(e.get("file") or e.get("id"))
        if not rec:
            continue
        _enrich_players(rec, account_ids)
        battles[str(rec.get("id"))] = rec

    player_cache = {}
    for aid in list(account_ids)[:2000]:
        ov = cache.overall(aid)
        if ov:
            player_cache[str(aid)] = ov
    for aid in seen.keys():
        if aid not in player_cache:
            ov = cache.overall(aid)
            if ov:
                player_cache[aid] = ov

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
    }


def _enrich_players(rec, account_ids):
    for team in (rec.get("teams") or {}).values():
        for pl in team.get("players", []) or []:
            aid = pl.get("accountId")
            if not aid:
                continue
            account_ids.add(aid)
            ov = cache.overall(aid)
            if ov:
                pl["stats"] = {
                    "battles": ov.get("battles"),
                    "winRate": ov.get("winRate"),
                    "avgDamage": ov.get("avgDamage"),
                    "wn8": ov.get("wn8"),
                    "globalRating": ov.get("globalRating"),
                    "source": "lesta-api",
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


def write_report():
    """Render ``data/report/index.html`` and return its path (or None)."""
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
