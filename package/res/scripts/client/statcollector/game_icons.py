# -*- coding: utf-8 -*-
"""Copy the game's own stat icons next to the dashboard.

The post-battle screen's icons (damage, kills, assist, armor, spotting,
silver/XP/bonds) ship inside the client's ``res/packages/gui-part*.pkg``. We do
NOT bundle them in the mod - they are the game's artwork - but every player has
them locally, so on report generation we copy them out of the player's own
client into ``<report dir>/game_icons/``. The dashboard references them
relatively and falls back to its built-in SVG glyphs when a file is missing, so
a failure here is always harmless.
"""

import os
import re
import threading

from statcollector import logs

# output name (what dashboard.html asks for) -> path inside the game's VFS
ICONS = {
    "damage": "gui/maps/icons/library/efficiency/48x48/damage.png",
    "frags": "gui/maps/icons/library/efficiency/48x48/destruction.png",
    "assist": "gui/maps/icons/library/efficiency/48x48/help.png",
    "blocked": "gui/maps/icons/library/efficiency/48x48/armor.png",
    "spot": "gui/maps/icons/library/efficiency/48x48/detection.png",
    "credits": "gui/maps/icons/library/credits_icon_80x80.png",
    "xp": "gui/maps/icons/library/xp_tank_icon_80x80.png",
    "freexp": "gui/maps/icons/library/free_xp_icon_80x80.png",
    # Lesta's internal name for bonds ("Боны") is "crystal"
    "bonds": "gui/maps/icons/library/crystal_80x80.png",
    "gold": "gui/maps/icons/library/gold_icon_80x80.png",
}

_PACKAGES = ("gui-part1.pkg", "gui-part2.pkg")


def _read_via_resmgr(vfs_path):
    try:
        import ResMgr  # only exists inside the game client
    except ImportError:
        return None
    try:
        section = ResMgr.openSection(vfs_path)
        if section is None:
            return None
        data = section.asBinary
        return bytes(data) if data else None
    except Exception:
        return None


def _read_via_packages(vfs_path, game_dirs):
    import zipfile
    for root in game_dirs:
        for pkg in _PACKAGES:
            path = os.path.join(root, "res", "packages", pkg)
            if not os.path.isfile(path):
                continue
            try:
                zf = zipfile.ZipFile(path)
                try:
                    return zf.read(vfs_path)
                finally:
                    zf.close()
            except Exception:
                continue
    return None


def read_game_file(vfs_path, game_dirs=()):
    return _read_via_resmgr(vfs_path) or _read_via_packages(vfs_path, game_dirs)


def ensure_icons(dest_dir, game_dirs=()):
    """Make sure every icon exists in ``dest_dir``; returns the names present.
    Already-copied files are left alone (the client's icons never change
    between runs, a game update would only need the folder deleted)."""
    present = []
    try:
        if not os.path.isdir(dest_dir):
            os.makedirs(dest_dir)
    except Exception:
        logs.exception("game_icons: cannot create {0}", dest_dir)
        return present
    for name in sorted(ICONS):
        out = os.path.join(dest_dir, name + ".png")
        if os.path.isfile(out) and os.path.getsize(out) > 0:
            present.append(name)
            continue
        data = read_game_file(ICONS[name], game_dirs)
        if not data:
            continue
        try:
            with open(out, "wb") as fh:
                fh.write(data)
            present.append(name)
        except Exception:
            logs.exception("game_icons: cannot write {0}", out)
    return present

# ---------------------------------------------------------------------------
# on-demand icon pack for the in-game dashboard
#
# The in-game page (Gameface) used to pull medals / flags / class icons / minimaps from the Lesta CDN. The client
# already has all of them, in the game's own style (the CDN's 131x31 nation stripes are the dark tech-tree ones - they
# showed as dark bars; the client's filters/nations flags are bright 26x16 ones). The loopback server asks read_icon()
# for ``gi/<kind>/<name>`` and the file is cut out of res/packages/gui-part*.pkg on first use (a plain zip read: safe
# on the server's background thread, unlike ResMgr) and cached under <report>/gi/.
# ---------------------------------------------------------------------------

_SAFE = re.compile(r"^[A-Za-z0-9_.\-]+(/[A-Za-z0-9_.\-]+)*$")
_index = {}          # tuple(game_dirs) -> {vfs path: pkg path}
_index_lock = threading.Lock()


def game_dirs():
    """Candidate client roots (the running client, plus a dev override)."""
    from statcollector import paths
    out = []
    try:
        out.append(paths.game_dir())
    except Exception:
        pass
    extra = os.environ.get("STATCOLLECTOR_GAME_DIR")
    if extra:
        out.append(extra)
    return [d for d in out if d]


def _pkg_index(dirs):
    key = tuple(dirs)
    with _index_lock:
        idx = _index.get(key)
        if idx is not None:
            return idx
        import glob
        import zipfile
        idx = {}
        for root in dirs:
            for pkg in sorted(glob.glob(os.path.join(root, "res", "packages", "gui-part*.pkg"))):
                try:
                    zf = zipfile.ZipFile(pkg)
                    try:
                        for name in zf.namelist():
                            if name.startswith("gui/maps/icons/") and name.lower().endswith(".png"):
                                idx.setdefault(name, pkg)
                    finally:
                        zf.close()
                except Exception:
                    continue
        _index[key] = idx
        return idx


def candidates(kind, rest):
    """vfs paths to try, best first, for ``gi/<kind>/<rest>``; [] if the request is not allowed."""
    if not rest or ".." in rest or not _SAFE.match(rest):
        return []
    base = rest.split("/")[-1]
    stem = base[:-4] if base.lower().endswith(".png") else base
    if kind == "ach":
        big = rest.startswith("big/")
        dirs = ["big", "", "110x110", "80x80"] if big else ["", "big", "110x110", "80x80"]
        return ["gui/maps/icons/achievement/%s%s.png" % (d + "/" if d else "", stem) for d in dirs]
    if kind == "nation":
        nation = stem.split("_")[0]          # ussr_131x31 -> ussr
        return ["gui/maps/icons/filters/nations/%s.png" % nation, "gui/maps/icons/nations/%s_131x31.png" % nation]
    if kind == "class":
        return ["gui/maps/icons/vehicleTypes/24x24/%s.png" % stem, "gui/maps/icons/filters/tanks/%s.png" % stem]
    if kind == "map":
        return ["gui/maps/icons/map/%s.png" % stem, "gui/maps/icons/map/small/%s.png" % stem]
    if kind == "loading":
        return ["gui/maps/icons/map/battleLoading/%s.png" % stem]
    if kind == "marks":
        return ["gui/maps/icons/marksOnGun/180x180/%s.png" % stem, "gui/maps/icons/marksOnGun/95x85/%s.png" % stem]
    return []


def read_icon(kind, rest, cache_root, dirs=None):
    """PNG bytes of one icon of the pack, or None. Cached under ``cache_root/<kind>/<rest>``."""
    cands = candidates(kind, rest)
    if not cands:
        return None
    cache = os.path.join(cache_root, kind, *rest.split("/"))
    try:
        if os.path.isfile(cache) and os.path.getsize(cache) > 0:
            with open(cache, "rb") as fh:
                return fh.read()
    except Exception:
        pass
    dirs = dirs if dirs is not None else game_dirs()
    idx = _pkg_index(dirs)
    import zipfile
    for vfs in cands:
        pkg = idx.get(vfs)
        if not pkg:
            continue
        try:
            zf = zipfile.ZipFile(pkg)
            try:
                data = zf.read(vfs)
            finally:
                zf.close()
        except Exception:
            continue
        try:
            folder = os.path.dirname(cache)
            if not os.path.isdir(folder):
                os.makedirs(folder)
            with open(cache, "wb") as fh:
                fh.write(data)
        except Exception:
            pass
        return data
    return None

