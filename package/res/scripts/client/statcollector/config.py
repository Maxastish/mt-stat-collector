# -*- coding: utf-8 -*-
"""Configuration loading.

The config file is created with sensible defaults on first run. DEFAULTS'
``application_id`` used to always be the literal placeholder below, on the
theory that a real key doesn't belong in a public repo - reversed (2026-09,
user's explicit call): this repo stays private, and getting each friend to
register their own free Lesta key was too much friction for a mod meant to
just work out of the box. ``_PLACEHOLDER_APPLICATION_ID`` stays a separate
constant from DEFAULTS so _valid_app_id() below keeps working correctly
either way - it only ever needs to recognize "the sentinel that means
nobody's configured a real key yet", not "whatever DEFAULTS happens to be
right now".
"""

import json
import os

from statcollector import paths
from statcollector import logs

_PLACEHOLDER_APPLICATION_ID = "PASTE_YOUR_LESTA_APPLICATION_ID"

DEFAULTS = {
    "application_id": _PLACEHOLDER_APPLICATION_ID,
    "api_base": "https://api.tanki.su",
    "region": "ru",
    "hotkey": "KEY_F9",
    "enable_api_lookups": True,
    "cache_ttl_account_hours": 6,
    "cache_ttl_tanks_hours": 24,
    "api_max_rps": 5,
    # kttc.ru get-by-battles endpoint (see kttc_api.py) - free, no key
    # needed, used automatically only while the Lesta API isn't configured
    # (see api_enabled()). A third party's server with no published rate-
    # limit contract, so paced deliberately slowly (one request per ~10s,
    # trickled across the battle's own duration rather than bursted) -
    # user's explicit call (2026-10-01), with an eye on what happens if this
    # mod sees wide adoption, not just being polite from a single client.
    "kttc_enabled": True,
    "kttc_cache_ttl_hours": 6,
    "kttc_min_gap_seconds": 10,
    "expected_values_url": "https://static.modxvm.com/wn8-data-exp/json/wn8exp.json",
    "expected_values_refresh_days": 7,
    "auto_open_dashboard_on_hotkey": True,
    "snapshot_daily": True,
    "keep_full_battles": 300,
    "dump_first_result": True,
    "enable_battle_tracking": True,
    "route_sample_seconds": 1.0,
    "route_max_points": 900,
    # own-shots-fired marker on the route map (battle_capture.py's "shots"
    # stream) - generous headroom above any realistic per-battle shot count
    # (even a fast autoloader/dual-gun tank tops out well under this in one
    # battle) so the cap is purely a safety net against a runaway capture,
    # not something a normal battle would ever actually hit.
    "shots_max_points": 200,
    # rebuild index.html after every battle so an open dashboard tab shows it on
    # a plain F5. Off by default: that rebuild was the single heaviest thing the
    # mod did (whole-history JSON, seconds of CPU with the GIL contended) and it
    # ran exactly while the next battle was loading. F9 always rebuilds anyway.
    "auto_refresh_report": False,
    # since the incremental report (only stale day files are rewritten, ~0.2 s in the background) the report is refreshed ~12 s
    # after every saved battle and flushed at game exit, so the page opened in a browser OUTSIDE the game is current
    # ("auto_refresh_report" above is the old immediate/heavy variant and is ignored for this)
    "report_after_battle": True,
    # a battle left early never gets its full results delivered; the service-channel
    # summary (xp/credits/result/mark) is saved instead, flagged "неполные данные"
    "save_early_exit_battles": True,
    "auto_backup": True,
    "keep_backups": 14,
    # off by default: this feature registers a resource-map entry with the
    # client (via the vendored openwg_gameface helper) and can trigger a
    # one-time game restart the first time it activates - not something an
    # existing install should hit unannounced on an ordinary update.
    "enable_gameface_widget": False,
    # EXPERIMENTAL, off: mount the whole web dashboard inside that Gameface view (also switched on by
    # ingame_dashboard_mode = "gameface"). v0.3.78 did it unconditionally with the page as is and the client
    # crashed at once; since v0.3.82 gui/gameface/.../gf_compat.js adapts the page to this Gameface (Cohtml:
    # no tables / grid / :not / sticky / inline-block, var() only in longhands, crashes on border-image,
    # box-shadow, filter, MutationObserver ...).
    "gameface_full_dashboard": False,
    # F10 in the garage: the whole dashboard inside the game (a Gameface view that runs
    # the same page as F9; falls back to the PC browser when Gameface is off).
    "ingame_dashboard": True,
    "ingame_dashboard_hotkey": "KEY_F10",
    # "app_window": the same page in a frameless Edge/Chrome app window on top of the game
    # (needs the game in windowed / borderless mode); "gameface": the dashboard INSIDE the game
    # (needs enable_gameface_widget; experimental); anything else: the default browser like F9
    "ingame_dashboard_mode": "app_window",
    # full path to msedge.exe / chrome.exe if neither is found automatically
    "ingame_dashboard_browser": "",
    "gameface_widget_hotkey": "KEY_F10",
    # (renamed from ingame_dashboard_layer, whose "window" default got pinned into users' config.json; 2 crashes with the same callstack hash
    # in window mode on 2026-10-09 -> back to "subview" by default, "window" only on purpose)
    # "window": the Gameface dashboard is a full-screen WINDOW (WindowLayer.FULLSCREEN_WINDOW, the way the client's own full-screen
    # event pages are opened) and covers the lobby header / footer; "subview": the old top sub view (the header and the side
    # panels are drawn OVER it). A "window" start that did not finish loading (marker file) switches itself back to "subview".
    "gameface_layer": "subview",
}

_cfg = dict(DEFAULTS)


def load():
    """(Re)load config from disk, writing defaults if the file is missing.

    ``application_id`` gets special handling in both directions: reading a
    literal placeholder from disk means "not overridden", not "use the
    placeholder" (so an install saved before DEFAULTS carried a real key
    still resolves to that real key, not a frozen-in-time copy of the old
    placeholder); and a real embedded default is never *written* back to
    disk in plain text (see _sanitize_for_disk() below) - real bug this
    fixes (2026-09, "таким образом ключ не смогу получить из мода или
    конфига?"): config.json is meant to be human-readable/editable, so
    anyone who received the mod and opened that file would otherwise see
    the real key with zero effort, which --protect's source obfuscation
    does nothing to prevent (it only raises the bar on reading the packaged
    .mtmod, not on reading a file the mod itself writes out in the clear).
    A user's own explicitly-typed key is unaffected either way - it's
    already something they know and chose to type in cleartext themselves.
    """
    global _cfg
    path = paths.config_file()
    data = {}
    if os.path.isfile(path):
        try:
            with open(path, "rb") as fh:
                data = json.loads(fh.read().decode("utf-8"))
            if not isinstance(data, dict):
                data = {}
        except Exception:
            logs.exception("config parse failed, using defaults: {0}", path)
            data = {}
    merged = dict(DEFAULTS)
    for k, v in data.items():
        if k not in DEFAULTS:
            continue
        if k == "application_id" and v == _PLACEHOLDER_APPLICATION_ID:
            continue  # "not overridden" - keep whatever DEFAULTS holds
        merged[k] = v
    _cfg = merged
    to_write = _sanitize_for_disk(merged)
    if not os.path.isfile(path) or set(data.keys()) != set(DEFAULTS.keys()) or to_write != data:
        _write(to_write)
    logs.note("config loaded (api lookups: {0}, hotkey: {1})",
              merged["enable_api_lookups"], merged["hotkey"])
    return merged


def _sanitize_for_disk(merged):
    out = dict(merged)
    if out.get("application_id") == DEFAULTS["application_id"]:
        out["application_id"] = _PLACEHOLDER_APPLICATION_ID
    return out


def _write(data):
    try:
        blob = json.dumps(data, indent=4, sort_keys=True, ensure_ascii=False)
        with open(paths.config_file(), "wb") as fh:
            fh.write(blob.encode("utf-8"))
    except Exception:
        logs.exception("could not write config file")


def get(key, default=None):
    return _cfg.get(key, DEFAULTS.get(key, default))


def all():
    return dict(_cfg)


def api_enabled():
    return bool(_cfg.get("enable_api_lookups")) and _valid_app_id()


def _valid_app_id():
    aid = (_cfg.get("application_id") or "").strip()
    # compare against the sentinel constant, NOT DEFAULTS["application_id"] -
    # those used to always be the same value, but now that DEFAULTS can hold
    # a real key, "equals the current default" would wrongly read as
    # "unconfigured" for everyone actually using that real default.
    return bool(aid) and aid != _PLACEHOLDER_APPLICATION_ID
