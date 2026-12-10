# -*- coding: utf-8 -*-
"""Battles the mod never saw, read back from the client's own battle-results cache.

Where the data is. The client (shared_utils/account_helpers/BattleResultsCache.py) saves the results of every battle it asked the server
for as ``<preferences folder>/battle_results/<base32 of "<account name>;<day>">/<arenaUniqueID>.dat`` (``day`` = the start time of the battle
// 86400, UTC): a cPickle of ``(1, compact results)``. ``convertToFullForm`` of the same module turns the compact tuple into the dict that the
mod already parses (``results.normalize_payload``): it is what ``battleResultsCache.get`` hands to ``_pull_done`` in main.py. And the client
DELETES the whole folder whenever a login creates its account repository (``BattleResultsCache.__init__`` -> ``clean()``), so the results of a
session are there only until the next login.

Why the mod cares. A session played while the mod was not loaded leaves its battles nowhere else (2026-12-02: the update to 1.47 made a new,
empty mods/1.47.0.0 folder and the mod stayed behind in mods/1.46.0.0; the owner played until 2026-12-10, only the last session was still in
the client's folder). The mod's ``start()`` runs before the login, so ``snapshot()`` copies the folder first (about 6 KB a battle, into
data/cache/client_results/ with the same layout). A bit after the login ``pending()`` lists what is not stored yet and ``load_full()`` gives the
dict; main.py feeds them one by one into the same ``_handle`` path a live battle takes (what is saved is what a live battle would have saved,
minus what only a battle capture knows: the route, the shots, the per-second numbers).

Nothing here ever writes to the client's folder. Every public function swallows its own errors: a rescue must never break the mod.
"""

import base64
import io
import json
import os
import re
import shutil
import time

from statcollector import accounts
from statcollector import logs
from statcollector import paths

_DAT = ".dat"
_STATE = "_state.json"
_WANTED = "wanted.json"
_FOLDER_RX = re.compile(r"^[A-Z2-7]+=*$")      # base32 of "name;day": nothing else in the folder is ours to copy
_MAX_DAT = 2 * 1024 * 1024                      # a real file is 5-8 KB; anything big is not a results file
MAX_TRIES = 3                                   # a file that does not import this many times is left alone
KEEP_STORED_DAYS = 14                           # a kept file whose battle is stored is deleted after this long
KEEP_ANY_DAYS = 60                              # ... and any kept file (another account's, a broken one) after this long

_client_dir_override = [None]                   # tests


def client_dir():
    """The client's own cache folder (``BattleResultsCache.CACHE_DIR``: the folder of the preferences file + battle_results), None if the
    engine does not say where the preferences are."""
    if _client_dir_override[0] is not None:
        return _client_dir_override[0]
    try:
        import BigWorld
    except ImportError:
        return None                         # not in the game (the tests, the tools)
    try:
        for name in ("getPreferencesFilePath", "wg_getPreferencesFilePath"):
            fn = getattr(BigWorld, name, None)
            if fn is None:
                continue
            p = fn()
            if isinstance(p, bytes):
                p = p.decode("utf-8", "replace")
            if p:
                return os.path.join(os.path.dirname(p), u"battle_results")
    except Exception:
        logs.exception("client_results: where is the client's cache")
    return None


def keep_dir():
    return paths.sub("cache", "client_results")


def start_time(uid):
    """The start of the battle (unix seconds): the low 32 bits of the arenaUniqueID."""
    try:
        return int(uid) & 0xFFFFFFFF
    except (TypeError, ValueError):
        return 0


def decode_folder(folder):
    """(account name as text, battle day number) behind a cache folder name, (None, None) when it is not one of the client's."""
    try:
        s = str(folder)
        raw = base64.b32decode(s + "=" * (-len(s) % 8))
        name, _sep, day = raw.rpartition(b";")
        if not name or not day.isdigit():
            return None, None
        return name.decode("utf-8", "replace"), int(day)
    except Exception:
        return None, None


def _scan(root):
    """[(folder, uid, path, size, mtime)] of every <root>/<base32 folder>/<digits>.dat, in no particular order."""
    out = []
    try:
        folders = os.listdir(root)
    except Exception:
        return out
    for folder in folders:
        if not _FOLDER_RX.match(folder):
            continue
        d = os.path.join(root, folder)
        try:
            names = os.listdir(d)
        except Exception:
            continue
        for fn in names:
            if not fn.endswith(_DAT):
                continue
            uid = fn[:-len(_DAT)]
            if not uid.isdigit():
                continue
            p = os.path.join(d, fn)
            try:
                st = os.stat(p)
            except OSError:
                continue
            if 0 < st.st_size <= _MAX_DAT:
                out.append((folder, uid, p, st.st_size, st.st_mtime))
    return out


def _copy(src, dst):
    d = os.path.dirname(dst)
    if not os.path.isdir(d):
        os.makedirs(d)
    tmp = dst + ".part"
    shutil.copyfile(src, tmp)
    if os.path.exists(dst):
        os.remove(dst)
    os.rename(tmp, dst)


def snapshot(src=None, dst=None):
    """Copy the files of the client's cache that are not kept yet (or kept with another size). -> the number of files copied now.

    Called from ``start()``: before the login, so before the client deletes them."""
    try:
        src = src or client_dir()
        if not src or not os.path.isdir(src):
            return 0
        dst = dst or keep_dir()
        have = dict(((f, u), s) for f, u, _p, s, _m in _scan(dst))
        n = 0
        total = 0
        for folder, uid, path, size, _mtime in _scan(src):
            total += 1
            if have.get((folder, uid)) == size:
                continue
            try:
                _copy(path, os.path.join(dst, folder, uid + _DAT))
                n += 1
            except Exception:
                logs.exception("client_results: copying {0}", path)
        if total:
            logs.note("client_results: the client's results cache holds {0} file(s), {1} newly kept in {2}", total, n, dst)
        return n
    except Exception:
        logs.exception("client_results: snapshot")
        return 0


def current_account_name():
    """The login name of the account in the garage (``BigWorld.player().name``: the name the client puts into the cache folder, the same
    one accounts.json keeps as ``loginName``), None when it is not known yet."""
    return accounts.login_name()


# ---------------------------------------------------------------------------
# what has been tried: a file that never imports is given up after MAX_TRIES runs
# ---------------------------------------------------------------------------

def _state_path(dst=None):
    return os.path.join(dst or keep_dir(), _STATE)


def _load_state(dst=None):
    try:
        with io.open(_state_path(dst), "r", encoding="utf-8") as fh:
            d = json.load(fh)
        if isinstance(d, dict) and isinstance(d.get("tries"), dict):
            return d
    except Exception:
        pass
    return {"tries": {}}


def _save_state(d, dst=None):
    try:
        p = _state_path(dst)
        tmp = p + ".tmp"
        blob = json.dumps(d, sort_keys=True, separators=(",", ":"))
        if not isinstance(blob, bytes):
            blob = blob.encode("utf-8")
        with open(tmp, "wb") as fh:
            fh.write(blob)
        if os.path.isfile(p):
            os.remove(p)
        os.rename(tmp, p)
    except Exception:
        logs.exception("client_results: saving the state")


def note_failure(uid, dst=None):
    d = _load_state(dst)
    d["tries"][str(uid)] = d["tries"].get(str(uid), 0) + 1
    _save_state(d, dst)


def forget_tries(uid, dst=None):
    d = _load_state(dst)
    if d["tries"].pop(str(uid), None) is not None:
        _save_state(d, dst)


# ---------------------------------------------------------------------------
# what is left to import
# ---------------------------------------------------------------------------

def pending(stored_ids, account_name, dst=None):
    """-> ([(uid, path)] of the kept files of this account whose battle is not stored, the oldest battle first, counts).

    counts = {"stored": files whose battle is stored, "foreign": files of other accounts (or an unknown one), "gave_up": files that failed
    MAX_TRIES times}."""
    counts = {"stored": 0, "foreign": 0, "gave_up": 0}
    try:
        stored = set(str(x) for x in (stored_ids or ()))
        tries = _load_state(dst).get("tries", {})
        todo = []
        for folder, uid, path, _size, _mtime in _scan(dst or keep_dir()):
            if uid in stored:
                counts["stored"] += 1
                continue
            name, _day = decode_folder(folder)
            if name is None or not account_name or name != account_name:
                counts["foreign"] += 1
                continue
            if tries.get(uid, 0) >= MAX_TRIES:
                counts["gave_up"] += 1
                continue
            todo.append((start_time(uid), int(uid), uid, path))
        todo.sort()
        return [(u, p) for _t, _n, u, p in todo], counts
    except Exception:
        logs.exception("client_results: pending")
        return [], counts


def wanted_arenas(stored_ids, account_name, dst=None):
    """Arena numbers of battles that are known only by their number (taken from a log), for the server's results cache to be asked:
    <keep dir>/wanted.json = {"accounts": {"<login name>": ["25340854304104942", ...]}}. -> the ones of this account whose battle is not stored
    and that were asked for fewer than MAX_TRIES times (main.py counts a try when it asks)."""
    try:
        if not account_name:
            return []
        with io.open(os.path.join(dst or keep_dir(), _WANTED), "r", encoding="utf-8") as fh:
            d = json.load(fh)
        ids = [str(x) for x in ((d.get("accounts") or {}).get(account_name) or []) if str(x).isdigit()]
    except Exception:
        return []
    stored = set(str(x) for x in (stored_ids or ()))
    tries = _load_state(dst).get("tries", {})
    seen = set()
    out = []
    for u in ids:
        if u not in stored and u not in seen and tries.get(u, 0) < MAX_TRIES:
            seen.add(u)
            out.append(u)
    return out


def load_full(path):
    """The full-form results dict of one kept file made by the client's own ``convertToFullForm`` (what ``battleResultsCache.get`` returns),
    None when the file cannot be read or is of another cache version."""
    try:
        try:
            import cPickle as pickle
        except ImportError:
            import pickle
        with open(path, "rb") as fh:
            version, compact = pickle.load(fh)
        cache = None
        for name in ("account_helpers.BattleResultsCache", "shared_utils.account_helpers.BattleResultsCache"):
            try:
                cache = __import__(name, fromlist=["convertToFullForm"])
                break
            except ImportError:
                continue
        if cache is None:
            logs.warn("client_results: the client's BattleResultsCache module is not importable")
            return None
        if version != getattr(cache, "BATTLE_RESULTS_VERSION", 1):
            logs.warn("client_results: {0} is of cache version {1}, the client reads {2}", path, version, getattr(cache, "BATTLE_RESULTS_VERSION", None))
            return None
        return cache.convertToFullForm(compact)
    except Exception:
        logs.exception("client_results: reading {0}", path)
        return None


def prune(stored_ids, dst=None, now=None):
    """Delete the kept files that are no longer needed: stored ones after KEEP_STORED_DAYS, any after KEEP_ANY_DAYS; empty folders go too."""
    try:
        now = now if now is not None else time.time()
        stored = set(str(x) for x in (stored_ids or ()))
        dst = dst or keep_dir()
        gone = 0
        for folder, uid, path, _size, mtime in _scan(dst):
            age = (now - mtime) / 86400.0
            if age > KEEP_ANY_DAYS or (uid in stored and age > KEEP_STORED_DAYS):
                try:
                    os.remove(path)
                    gone += 1
                except OSError:
                    pass
        try:
            for folder in os.listdir(dst):
                d = os.path.join(dst, folder)
                if _FOLDER_RX.match(folder) and os.path.isdir(d) and not os.listdir(d):
                    os.rmdir(d)
        except Exception:
            pass
        try:
            d = _load_state(dst)
            left = dict((u, n) for u, n in d["tries"].items() if u not in stored)
            if len(left) != len(d["tries"]):
                d["tries"] = left
                _save_state(d, dst)
        except Exception:
            pass
        if gone:
            logs.note("client_results: {0} old kept file(s) deleted", gone)
        return gone
    except Exception:
        logs.exception("client_results: prune")
        return 0
