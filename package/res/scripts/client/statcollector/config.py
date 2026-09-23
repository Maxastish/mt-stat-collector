# -*- coding: utf-8 -*-
"""Configuration loading.

The config file is created with sensible defaults on first run so the user only
has to paste their Lesta ``application_id``.
"""

import json
import os

from statcollector import paths
from statcollector import logs

DEFAULTS = {
    "application_id": "PASTE_YOUR_LESTA_APPLICATION_ID",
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
    _cfg = merged
    if not os.path.isfile(path) or set(data.keys()) != set(DEFAULTS.keys()):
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
    return bool(aid) and aid != DEFAULTS["application_id"]
