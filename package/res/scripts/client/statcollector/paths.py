# -*- coding: utf-8 -*-
"""Filesystem layout helpers.

Config and collected data live *outside* the packed ``.wotmod`` so they survive
mod updates:

    <GameDir>/mods/configs/statcollector/
        config.json
        data/
            battles/<YYYY-MM>/<arenaUniqueID>.json
            index.json                 (every account; entries carry ``acc``)
            accounts/<acc>/aggregate.json, players_seen.json, heatmaps/<geo>.json.gz   (one folder per account)
            moe_snapshots.json         (every account; rows carry ``acc``)
            cache/players/<account_id>.json
            snapshots/<YYYY-MM-DD>.json
            report/index.html          (first-screen data, < 1 MB)
            report/lazy/<day>.js, heat-<geo>.js, players.js, .manifest.json
                                       (lazy parts of the dashboard, see report_export.py)
            debug/first_result_dump.json

Bundled read-only resources (the dashboard template, the WN8 expected-values
seed) ship inside the mod under ``res/statcollector_data/`` and are read through
BigWorld's ``ResMgr`` when running in the client, or straight off disk when
running the self-test.
"""

import os

from statcollector import CONFIG_DIRNAME
from statcollector import logs

_UNICODE_FS = "utf-8"


def _u(path):
    if isinstance(path, bytes):
        try:
            return path.decode(_UNICODE_FS)
        except Exception:
            return path
    return path


def game_dir():
    """Best-effort absolute path to the game installation directory."""
    candidates = []
    try:
        candidates.append(os.getcwd())
    except Exception:
        pass
    try:
        import BigWorld  # noqa
        p = BigWorld.wg_getPreferencesFilePath()
        if p:
            # preferences file sits next to the executable
            candidates.append(os.path.dirname(p))
    except Exception:
        pass
    for c in candidates:
        c = _u(c)
        if c and os.path.isdir(c):
            return c
    return _u(os.path.abspath("."))


def config_dir():
    d = os.path.join(game_dir(), "mods", "configs", CONFIG_DIRNAME)
    _ensure(d)
    return d


def config_file():
    return os.path.join(config_dir(), "config.json")


def data_dir():
    d = os.path.join(config_dir(), "data")
    _ensure(d)
    return d


def sub(*parts):
    # hot path: sub() runs thousands of times in a row when many battle/player
    # files are read (profiling a real 240-battle data set showed ~48k isdir
    # calls, 1.8 s, from the ensure-every-parent version). A leaf that exists
    # implies its parents do - one stat instead of one per path component;
    # only a missing leaf falls back to creating the whole chain.
    d = os.path.join(game_dir(), "mods", "configs", CONFIG_DIRNAME, "data", *parts)
    if os.path.isdir(d):
        return d
    return _ensure(os.path.join(data_dir(), *parts))


def battles_dir(month_key):
    return sub("battles", month_key)


def index_file():
    return os.path.join(data_dir(), "index.json")


def legacy_aggregate_file():
    """The pre-accounts (one store for every account) aggregate.json; only the migration reads it."""
    return os.path.join(data_dir(), "aggregate.json")


def account_path(acc, *parts):
    """``data/accounts/<acc>/<parts...>`` WITHOUT creating anything (for reads)."""
    return os.path.join(data_dir(), "accounts", str(acc), *parts)


def account_dir(acc, *parts):
    """``data/accounts/<acc>/<parts...>`` as a directory, created on demand (for writes). Everything derived from
    the battles of ONE account (aggregate, players seen, heat maps) lives here - accounts are never mixed."""
    return sub("accounts", str(acc), *parts)


def aggregate_file(acc):
    return os.path.join(account_dir(acc), "aggregate.json")


def players_cache_dir():
    return sub("cache", "players")


def snapshots_dir():
    return sub("snapshots")


def report_dir():
    return sub("report")


def debug_dir():
    return sub("debug")


def _ensure(path):
    try:
        if not os.path.isdir(path):
            os.makedirs(path)
    except Exception:
        logs.exception("could not create directory: {0}", path)
    return path


# ---------------------------------------------------------------------------
# bundled resources
# ---------------------------------------------------------------------------

_BUNDLE_REL = "res/statcollector_data"


def _bundle_disk_dir():
    # .../res/scripts/client/statcollector/paths.py  ->  .../res/statcollector_data
    here = _u(os.path.dirname(os.path.abspath(__file__)))
    res_root = os.path.abspath(os.path.join(here, "..", "..", ".."))
    return os.path.join(res_root, "statcollector_data")


def read_bundled(relpath):
    """Return the bytes of a bundled resource, or ``None``."""
    disk = os.path.join(_bundle_disk_dir(), relpath.replace("/", os.sep))
    try:
        if os.path.isfile(disk):
            with open(disk, "rb") as fh:
                return fh.read()
    except Exception:
        logs.exception("read_bundled disk failed: {0}", disk)
    try:
        import ResMgr  # noqa
    except ImportError:
        return None
    try:
        section = ResMgr.openSection("{0}/{1}".format(_BUNDLE_REL, relpath))
        if section is not None:
            return section.asBinary
    except Exception:
        logs.exception("read_bundled ResMgr failed: {0}", relpath)
    return None
