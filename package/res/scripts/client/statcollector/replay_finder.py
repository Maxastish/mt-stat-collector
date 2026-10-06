# -*- coding: utf-8 -*-
"""Find the game's own replays instead of keeping copies of them.

The mod used to copy WG's single ``replay_last_battle.mtreplay`` slot into its own data folder (and got it wrong for 11 of
38 battles: the slot is overwritten by the next battle). Since 2026-10-06 nothing is copied. The client keeps the replays
the player records himself in ``<game>/replays`` (``<date>_<time>_<tank>_<map>.mtreplay``, hand-named files, and the
``replay_last_battle`` slot); every one of them carries the ``arenaUniqueID`` of its battle in a JSON header, which is also
the id of our battle records - so a battle and its replay are matched exactly, by reading headers only (12 bytes + the
header block, never the whole file). The result is cached in ``data/replay_index.json`` keyed by (name, size, mtime).

Optional config key ``replays_dir`` overrides the folder. A named file wins over the slot for the same battle (the slot is
overwritten by the next battle, a named copy is not).
"""

import json
import os

from statcollector import config
from statcollector import logs
from statcollector import paths

SLOT_NAME = "replay_last_battle.mtreplay"
_MAX_FILES = 3000


def replays_dir():
    custom = config.get("replays_dir", "") or ""
    if custom and os.path.isdir(custom):
        return custom
    return os.path.join(paths.game_dir(), "replays")


def _cache_file():
    return os.path.join(paths.data_dir(), "replay_index.json")


def _load_cache():
    try:
        p = _cache_file()
        if os.path.isfile(p):
            with open(p, "rb") as fh:
                d = json.loads(fh.read().decode("utf-8"))
            if isinstance(d, dict):
                return d
    except Exception:
        pass
    return {}


def _save_cache(d):
    try:
        with open(_cache_file(), "wb") as fh:
            fh.write(json.dumps(d, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    except Exception:
        logs.exception("replay_finder: could not write the cache")


def _header_arena(path):
    from statcollector import missing
    head = missing.read_replay_header(path)
    uid = (head or {}).get("arenaUniqueID")
    return str(uid) if uid else ""


def scan(folder=None):
    """{arenaUniqueID (str): file name} of every replay in the folder whose header names its battle."""
    folder = folder or replays_dir()
    out = {}
    try:
        if not os.path.isdir(folder):
            return out
        names = [n for n in os.listdir(folder) if n.lower().endswith(".mtreplay")][:_MAX_FILES]
        cache = _load_cache()
        fresh = {}
        changed = False
        for name in names:
            path = os.path.join(folder, name)
            try:
                st = os.stat(path)
            except Exception:
                continue
            key = [st.st_size, int(st.st_mtime)]
            old = cache.get(name)
            if isinstance(old, list) and old[:2] == key:
                arena = old[2]
            else:
                arena = _header_arena(path)
                changed = True
            fresh[name] = key + [arena]
            if not arena:
                continue
            prev = out.get(arena)
            # a named file is better than the overwritable slot; between two named files keep the first by name
            if prev is None or (prev == SLOT_NAME and name != SLOT_NAME):
                out[arena] = name
        if changed or set(fresh) != set(cache):
            _save_cache(fresh)
    except Exception:
        logs.exception("replay_finder: scan failed")
    return out


def path_for(arena_id, folder=None):
    """Absolute path of the replay of one battle, or None."""
    folder = folder or replays_dir()
    name = scan(folder).get(str(arena_id))
    if not name:
        return None
    path = os.path.join(folder, name)
    return path if os.path.isfile(path) else None
