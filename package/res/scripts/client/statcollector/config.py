# -*- coding: utf-8 -*-
"""Configuration loading.

The config file is created with sensible defaults on first run. Keys that are not in DEFAULTS (for example the
retired Lesta API settings of older installs) are dropped when the file is rewritten.
"""

import json
import os

from statcollector import paths
from statcollector import logs

DEFAULTS = {
    "region": "ru",
    "hotkey": "KEY_F9",
    # kttc.ru get-by-battles endpoint (see kttc_api.py) - free, no key
    # needed. A third party's server with no published rate-
    # limit contract, so paced deliberately slowly (one request per ~10s,
    # trickled across the battle's own duration rather than bursted) -
    # user's explicit call (2026-10-01), with an eye on what happens if this
    # mod sees wide adoption, not just being polite from a single client.
    "kttc_enabled": True,
    # ask GitHub once per start for a newer release and tell about it (update_check.py); the only request "home"
    "update_check": True,
    # once per game start, shortly after the hangar is up, a 4:3 rectangle in the middle of the screen tells about a newer release
    # (gameface_widget.open_notice; needs update_check and enable_gameface_widget)
    "update_notice": True,
    "kttc_cache_ttl_hours": 6,
    # Elo of the clans of a Вылазка battle (lesta.ru clan portal, see clan_elo.py): a clan is asked again after a day, one request per gap
    "clan_elo_enabled": True,
    "clan_elo_gap_seconds": 3,
    # clan and personal glory points of a Спринт of the clan season (public rating of the game portal, see sprint_fame.py): read after every Вылазка
    # battle while a stage runs, the tables change every 5 minutes; one request per gap
    "sprint_fame_enabled": True,
    "sprint_fame_gap_seconds": 3,
    # the notices of the game's notification centre about a Спринт battle (clan points of the battle, the opponent, the leader-bonus deduction,
    # the personal points), read as they arrive (notice_tap.py); the same module writes every notice of the centre into data/debug/notifications.json
    # while dump_service_messages is on
    "sprint_notices_enabled": True,
    "kttc_min_gap_seconds": 10,
    "expected_values_url": "https://static.modxvm.com/wn8-data-exp/json/wn8exp.json",
    "expected_values_refresh_days": 7,
    "auto_open_dashboard_on_hotkey": True,
    "snapshot_daily": True,
    # full battle records kept per account; 0 = all of them (default; they were cut at 300 before 0.3.132)
    "keep_full_battles_limit": 0,
    "dump_first_result": True,
    # the last 60 service-channel messages that are not battle results (notices after a battle) into data/debug/service_messages.json
    "dump_service_messages": True,
    "enable_battle_tracking": True,
    "route_sample_seconds": 1.0,
    # positions of vehicles outside the draw distance from the minimap data (arena.positions); BG5, needs a live battle to confirm
    "use_arena_positions": True,
    # chat / minimap commands of the team (who ordered what and where) into stream.extras.cmds; needs a live battle to confirm
    "capture_commands": True,
    # one-shot hangar dump of the personal missions / Натиск ranks formats into data/debug/lbz_probe.json (a research tool)
    "lbz_probe": True,
    # the personal missions of the logged-in account into data/missions_<id>.json for the dashboard tab «ЛБЗ»
    "missions_export": True,
    "route_max_points": 900,
    # own-shots-fired marker on the route map (battle_capture.py's "shots"
    # stream) - generous headroom above any realistic per-battle shot count
    # (even a fast autoloader/dual-gun tank tops out well under this in one
    # battle) so the cap is purely a safety net against a runaway capture,
    # not something a normal battle would ever actually hit.
    "shots_max_points": 200,
    # extra per-battle capture (capture_extras.py) saved as stream.extras; every part has its own switch and a
    # hard cap on stored points (about +10 KB gz per battle in total). Needs a live battle to confirm the client API names.
    "capture_extras": True,
    "capture_damage_events": True,    # damage dealt / received / blocked / assists / my hit results, with time
    "capture_hp_series": True,        # HP of every vehicle whose entity exists, every 5 s (changes only)
    "capture_shells": True,           # shell kinds, ammo at start / end, which shell each shot used
    "capture_equipment": True,        # mounted consumables / optional devices and when consumables were used
    "capture_ping_fps": True,         # ping and FPS aggregated per 5 s
    # diagnostic, off: single-frame stalls of the game's main thread during a battle (hitch_probe.py): the gap of every frame, a watchdog that takes
    # the stacks of all threads when a frame is late, written to data/debug/hitches_*.json. A per-frame callback and a thread are a cost of their own.
    "hitch_probe": False,
    "hitch_probe_stacks": True,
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
    "keep_backups": 3,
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
    # the per-mode widgets in the garage (task 31, experimental; needs enable_gameface_widget): the last 5 battles of each mode;
    # hangar_widget_modes = which modes ("random", "comp7", "skirmish", "frontline", "other"), hangar_widget_fields = {mode: [row fields]} (widget_data.MODE_FIELDS)
    "hangar_widget": False,
    "hangar_host_probe": False,               # experiment: a probe box injected into the garage's vehicle parameters page (hangar_host.py)
    # "ctrl": the widget is up while Ctrl is held in the garage (or pinned from its card) - the garage's own panels react to the mouse the rest of the time;
    # "always": up all the time (it takes the mouse of the garage's panels, measured 2026-11-20)
    "hangar_widget_mode": "ctrl",
    "hangar_widget_modes": ["random", "comp7", "skirmish", "frontline", "other"],
    "hangar_widget_fields": {},
    # (renamed from ingame_dashboard_layer, whose "window" default got pinned into users' config.json; 2 crashes with the same callstack hash
    # in window mode on 2026-10-09 -> back to "subview" by default, "window" only on purpose)
    # "window": the Gameface dashboard is a full-screen WINDOW (WindowLayer.FULLSCREEN_WINDOW, the way the client's own full-screen
    # event pages are opened) and covers the lobby header / footer; "subview": the old top sub view (the header and the side
    # panels are drawn OVER it). A "window" start that did not finish loading (marker file) switches itself back to "subview".
    "gameface_layer": "subview",
}

_cfg = dict(DEFAULTS)


def load():
    """(Re)load config from disk, writing defaults if the file is missing."""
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
        if k in DEFAULTS:
            merged[k] = v
    _cfg = merged
    if not os.path.isfile(path) or set(data.keys()) != set(DEFAULTS.keys()) or merged != data:
        _write(merged)
    logs.note("config loaded (hotkey: {0})", merged["hotkey"])
    return merged


def _write(data):
    try:
        blob = json.dumps(data, indent=4, sort_keys=True, ensure_ascii=False)
        with open(paths.config_file(), "wb") as fh:
            fh.write(blob.encode("utf-8"))
    except Exception:
        logs.exception("could not write config file")


def set_value(key, value):
    """Change one known key in memory and in config.json (the settings switches of the dashboard use it)."""
    if key not in DEFAULTS:
        return False
    _cfg[key] = value
    try:
        data = dict(_cfg)
        _write(data)
        return True
    except Exception:
        return False


def get(key, default=None):
    return _cfg.get(key, DEFAULTS.get(key, default))


def all():
    return dict(_cfg)
