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
