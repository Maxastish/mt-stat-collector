# -*- coding: utf-8 -*-
"""Load and refresh the XVM WN8 expected-values table.

Priority: a refreshed copy in ``data/wn8exp.json`` (kept up to date from
``expected_values_url``), then the seed bundled with the mod.
"""

import json
import os
import threading
import time

from statcollector import config
from statcollector import logs
from statcollector import paths
from statcollector import wn8 as wn8mod

_cached = None


def _local_path():
    return os.path.join(paths.data_dir(), "wn8exp.json")


def load():
    global _cached
    blob = None
    lp = _local_path()
    try:
        if os.path.isfile(lp):
            with open(lp, "rb") as fh:
                blob = fh.read()
    except Exception:
        logs.exception("expected: read local failed")
    if not blob:
        blob = paths.read_bundled("wn8exp.json")
    if not blob:
        try:
            from statcollector import assets
            blob = getattr(assets, "WN8EXP_JSON", None)
        except Exception:
            blob = None
    _cached = wn8mod.ExpectedValues.from_bytes(blob)
    return _cached


def get():
    return _cached if _cached is not None else load()


def maybe_refresh_async():
    t = threading.Thread(target=_maybe_refresh, name="StatCollectorExpected")
    t.setDaemon(True)
    t.start()


def _maybe_refresh():
    try:
        url = config.get("expected_values_url")
        if not url:
            return
        lp = _local_path()
        max_age = float(config.get("expected_values_refresh_days", 7) or 7) * 86400.0
        if os.path.isfile(lp) and (time.time() - os.path.getmtime(lp)) < max_age:
            return
        from statcollector.lesta_api import _http_get
        raw = _http_get(url, timeout=20)
        if not raw:
            return
        doc = json.loads(raw.decode("utf-8") if isinstance(raw, bytes) else raw)
        if not isinstance(doc, (dict, list)):
            return
        with open(lp, "wb") as fh:
            fh.write(raw if isinstance(raw, bytes) else raw.encode("utf-8"))
        load()
        _repush(_cached)
        logs.note("expected: refreshed from {0}", url)
    except Exception:
        logs.exception("expected: refresh failed")


def _repush(ev):
    # main.py hands the startup (seed-table) ExpectedValues to lesta_api and
    # snapshot once via set_expected(); they hold onto that reference rather
    # than calling expected.get() live, so without this they'd keep scoring
    # other players' overall WN8 and our own 30-day/session WN8 off the tiny
    # bundled seed table for the whole client session even after this refresh
    # downloads the full one. Per-battle WN8 doesn't need this - main.py
    # calls expected.get() fresh at battle-end - only these two do.
    try:
        from statcollector import lesta_api
        lesta_api.set_expected(ev)
    except Exception:
        logs.exception("expected: repush to lesta_api failed")
    try:
        from statcollector import snapshot
        snapshot.set_expected(ev)
    except Exception:
        logs.exception("expected: repush to snapshot failed")
