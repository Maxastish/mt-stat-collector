# -*- coding: utf-8 -*-
"""Automatic periodic backup of the whole data/ tree, plus a restore helper.

The dashboard is a static file:// page with no live connection back into the
mod (see docs/KNOWLEDGE.md), so there's no way to wire a "back up now" or
"restore" button into it the way a normal web app could. Backups instead run
automatically (cheap, no user action needed); restoring is a manual
filesystem operation meant to be done with the game closed, since it's not
safe to swap data/ out from under a mod that might still be writing to it.
"""

import os
import re
import threading
import time
import zipfile

from statcollector import config
from statcollector import logs
from statcollector import paths


def _backups_dir():
    # a sibling of data/, NOT inside it: restore_backup() renames the whole
    # data/ tree aside before extracting, so a backup zip stored inside it
    # would get moved out from under itself mid-restore (real bug, caught
    # by selftest.py's restore round-trip) - keeping backups/ outside data/
    # avoids that self-reference entirely, and also means create_backup()
    # never risks zipping its own previous output into a new backup.
    d = os.path.join(paths.config_dir(), "backups")
    if not os.path.isdir(d):
        os.makedirs(d)
    return d


def game_version():
    """The game's version as text ("1.45.0.0"), or None when the client does not say. Used in the backup's file name so the backups of an
    older game version can be told from the current ones."""
    for name in ("getShortClientVersion", "getClientVersion"):
        try:
            import helpers
            v = getattr(helpers, name)()
            m = re.search(r"\d+(?:\.\d+){1,4}", str(v))
            if m:
                return m.group(0)
        except Exception:
            pass
    try:                       # the game's own version.xml: <version> v.1.46.0.0 #2300 </version>
        with open(os.path.join(paths.game_dir(), "version.xml"), "rb") as fh:
            m = re.search(r"<version>\s*v?\.?\s*(\d+(?:\.\d+){1,4})", fh.read(2000).decode("utf-8", "replace"))
        if m:
            return m.group(1)
    except Exception:
        pass
    return None


_NAME_RE = re.compile(r"^statcollector_backup_\d{8}_\d{6}(?:_v([0-9.]+))?\.zip$")


def _marker_file():
    return os.path.join(_backups_dir(), ".last_backup")


def _run_backup(marker, today):
    try:
        if create_backup():
            with open(marker, "wb") as fh:
                fh.write(today.encode("utf-8"))
    except Exception:
        logs.exception("backup: background run")


def maybe_backup():
    """Zip data/ at most once per calendar day - called from the same
    once-per-garage-visit hook as everything else in main.py, so this is
    just a cheap date-string check on every visit, not a timer. The zip itself
    runs on a background thread: done inline it froze the client for as long
    as the data folder takes to compress (real report: slow return to the
    garage after the first battle of the day)."""
    if not config.get("auto_backup", True):
        return
    try:
        marker = _marker_file()
        last = None
        if os.path.isfile(marker):
            with open(marker, "rb") as fh:
                last = fh.read().decode("utf-8").strip()
        today = time.strftime("%Y-%m-%d")
        if last == today:
            return
        t = threading.Thread(target=_run_backup, args=(marker, today), name="StatCollectorBackup")
        t.setDaemon(True)
        t.start()
    except Exception:
        logs.exception("backup: maybe_backup")


# bulky or regenerable: saved replay copies (hundreds of MB of already-compressed
# .mtreplay - they were a big part of the compress time), the generated report,
# and the re-fetchable per-player stats cache
_SKIP_TOP = ("replays", "report", "cache")


def create_backup():
    """Zip the whole data/ tree (excluding backups/ itself) into
    backups/statcollector_backup_<timestamp>.zip. Returns the path written,
    or None on failure. Prunes down to `keep_backups` afterward."""
    data_dir = paths.data_dir()
    out_dir = _backups_dir()
    ts = time.strftime("%Y%m%d_%H%M%S")
    ver = game_version()
    out_path = os.path.join(out_dir, "statcollector_backup_{0}{1}.zip".format(ts, "_v" + ver if ver else ""))
    tmp_path = out_path + ".tmp"
    out_dir_abs = os.path.abspath(out_dir)
    try:
        zf = zipfile.ZipFile(tmp_path, "w", zipfile.ZIP_DEFLATED)
        try:
            for root, _dirs, files in os.walk(data_dir):
                if os.path.abspath(root).startswith(out_dir_abs):
                    continue  # never zip the backups folder into itself
                top = os.path.relpath(root, data_dir).replace("\\", "/").split("/")[0]
                if top in _SKIP_TOP:
                    continue
                for name in files:
                    time.sleep(0)  # yield the GIL to the game thread between files
                    full = os.path.join(root, name)
                    rel = os.path.relpath(full, data_dir)
                    zf.write(full, rel)
        finally:
            zf.close()
        if os.path.isfile(out_path):
            os.remove(out_path)
        os.rename(tmp_path, out_path)
        logs.note("backup: wrote {0}", out_path)
        _prune_old_backups(out_dir, ver)
        return out_path
    except Exception:
        logs.exception("backup: create_backup failed")
        try:
            if os.path.isfile(tmp_path):
                os.remove(tmp_path)
        except Exception:
            pass
        return None


def prune_plan(names, cur_ver, keep):
    """Which backup files to delete. The backups of the CURRENT game version: the newest ``keep`` stay. Of EVERY other version (1.45, 1.46 ...,
    each on its own) only the single newest backup stays - so after a game update the last backup of each earlier version is kept for good.
    Files with no version in the name (older mod builds) count as one group of their own. Without a known version all files count as current."""
    files = sorted(n for n in names if _NAME_RE.match(n))
    if cur_ver is None:
        return files[:-keep] if keep > 0 else []
    groups = {}
    for n in files:
        groups.setdefault(_NAME_RE.match(n).group(1), []).append(n)      # each list is oldest -> newest
    drop = []
    for ver, lst in groups.items():
        if ver == cur_ver:
            if keep > 0:
                drop += lst[:-keep]
        else:
            drop += lst[:-1]
    return sorted(drop)


def _prune_old_backups(out_dir, cur_ver=None):
    keep = int(config.get("keep_backups", 3) or 3)
    try:
        for old in prune_plan(os.listdir(out_dir), cur_ver, keep):
            os.remove(os.path.join(out_dir, old))
    except Exception:
        logs.exception("backup: _prune_old_backups")


def restore_backup(zip_path):
    """Restore data/ from a backup zip. The CURRENT data/ is renamed aside
    (data_old_<timestamp>) first, never deleted, so a restore can never
    silently destroy whatever was there before it. Meant to be called with
    the game closed - this is a plain filesystem operation, not something
    triggered from in-client UI."""
    data_dir = paths.data_dir()
    if not os.path.isfile(zip_path):
        logs.error("backup: restore_backup - no such file {0}", zip_path)
        return False
    old_aside = data_dir + "_old_" + time.strftime("%Y%m%d_%H%M%S")
    try:
        if os.path.isdir(data_dir):
            os.rename(data_dir, old_aside)
        os.makedirs(data_dir)
        zf = zipfile.ZipFile(zip_path, "r")
        try:
            zf.extractall(data_dir)
        finally:
            zf.close()
        logs.note("backup: restored {0} into {1} (previous data kept at {2})",
                   zip_path, data_dir, old_aside)
        return True
    except Exception:
        logs.exception("backup: restore_backup failed")
        return False
