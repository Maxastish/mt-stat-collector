# -*- coding: utf-8 -*-
"""Settings of the in-game dashboard that must survive a game restart.

The Gameface page is served from http://127.0.0.1:<random port>/..., so the page's origin - and with it its
``localStorage`` - is new at every game start: filters, hidden / noted / rated players, column layouts were lost each
time. The loader (StatCollector.js) therefore backs ``localStorage`` with this file: it reads the whole thing once at
start (``GET /kv``) and sends every change to the loopback server (``POST /kv``), which keeps it here.

Lives in ``<game>/mods/configs/statcollector/ui_prefs.json`` - next to config.json, NOT inside ``data/`` (the user wipes
``data/`` now and then to test with a clean history; players' notes and reputation are not test data).
"""

import json
import os
import threading

from statcollector import logs
from statcollector import paths

_lock = threading.Lock()
_cache = None
MAX_VALUE = 1024 * 1024
MAX_TOTAL = 6 * 1024 * 1024
MAX_KEYS = 400


def _file():
    return os.path.join(paths.config_dir(), "ui_prefs.json")


def valid_key(key):
    if not key or len(key) > 120:
        return False
    return all(c.isalnum() or c in "_.-:" for c in key)


def _load_locked():
    global _cache
    if _cache is None:
        _cache = {}
        try:
            p = _file()
            if os.path.isfile(p):
                with open(p, "rb") as fh:
                    d = json.loads(fh.read().decode("utf-8"))
                if isinstance(d, dict):
                    _cache = dict((k, v) for k, v in d.items() if valid_key(k) and isinstance(v, type(u"")))
        except Exception:
            logs.exception("ui_prefs: could not read {0}", _file())
    return _cache


def _write_locked():
    from statcollector import storage
    tmp = _file() + ".tmp"
    with open(tmp, "wb") as fh:
        fh.write(json.dumps(_cache, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    storage._replace_file(tmp, _file())


def dump():
    """The whole store as a JSON text (what GET /kv returns)."""
    with _lock:
        return json.dumps(_load_locked(), ensure_ascii=False, separators=(",", ":"))


def get_value(key, default=None):
    """The text stored under ``key`` (what the page wrote), or ``default``."""
    with _lock:
        v = _load_locked().get(key)
    return default if v is None else v


def set_value(key, value):
    """Store ``value`` (text) under ``key``; None deletes it. False when refused or the write failed."""
    if not valid_key(key):
        return False
    if value is not None:
        if not isinstance(value, type(u"")):
            return False
        if len(value) > MAX_VALUE:
            return False
    with _lock:
        d = _load_locked()
        if value is None:
            if key not in d:
                return True
            del d[key]
        else:
            if key not in d and len(d) >= MAX_KEYS:
                return False
            if sum(len(v) for v in d.values()) - len(d.get(key, u"")) + len(value) > MAX_TOTAL:
                return False
            d[key] = value
        try:
            _write_locked()
            return True
        except Exception:
            logs.exception("ui_prefs: could not write {0}", _file())
            return False


def reset_cache_for_tests():
    global _cache
    _cache = None
