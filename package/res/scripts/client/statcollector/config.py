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
    "expected_values_url": "https://static.modxvm.com/wn8-data-exp/json/wn8exp.json",
    "expected_values_refresh_days": 7,
    "auto_open_dashboard_on_hotkey": True,
    "snapshot_daily": True,
    "keep_full_battles": 300,
    "dump_first_result": True,
    "enable_battle_tracking": True,
    "route_sample_seconds": 1.0,
    "route_max_points": 900,
    "auto_backup": True,
    "keep_backups": 14,
    # off by default: this feature registers a resource-map entry with the
    # client (via the vendored openwg_gameface helper) and can trigger a
    # one-time game restart the first time it activates - not something an
    # existing install should hit unannounced on an ordinary update.
    "enable_gameface_widget": False,
    "gameface_widget_hotkey": "KEY_F10",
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
    merged.update({k: v for k, v in data.items() if k in DEFAULTS})
    # an install from before DEFAULTS started shipping a real application_id
    # already has the old literal placeholder frozen into its own
    # config.json (config.json values always win over DEFAULTS above) - the
    # per-key update loop just re-wrote the same placeholder back on every
    # load. Upgrade it once so existing installs pick up the new working
    # default too, not just fresh ones.
    migrated = (merged.get("application_id") == _PLACEHOLDER_APPLICATION_ID
                and DEFAULTS["application_id"] != _PLACEHOLDER_APPLICATION_ID)
    if migrated:
        merged["application_id"] = DEFAULTS["application_id"]
    _cfg = merged
    if not os.path.isfile(path) or set(data.keys()) != set(DEFAULTS.keys()) or migrated:
        _write(merged)
    logs.note("config loaded (api lookups: {0}, hotkey: {1})",
              merged["enable_api_lookups"], merged["hotkey"])
    return merged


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
