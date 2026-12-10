# -*- coding: utf-8 -*-
"""Build the mod and put it into the game's mods folders (python 3).

    python tools/dev_install.py build      inline the tab files, build dist/stat_collector.mtmod
    python tools/dev_install.py install    copy it into every <game>/mods/<version> folder that already holds a stat_collector.mtmod, and into the
                                           newest <version> folder when a game update made it and it has no mod yet (the libraries the mod needs
                                           are copied from the folder that has them)
    python tools/dev_install.py all        build + install

The game folder comes from SC_GAME_DIR (default D:/games/Tanki). The game should be closed: it reads the mod at start.
"""
import glob
import os
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GAME = os.environ.get("SC_GAME_DIR") or "D:/games/Tanki"
PY2 = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Python27", "python.exe")
MOD = os.path.join(ROOT, "dist", "stat_collector.mtmod")


def build():
    r = subprocess.run([sys.executable, "tools/inline_tabs.py"], cwd=ROOT, capture_output=True, text=True)
    print((r.stdout or r.stderr).strip().splitlines()[-1] if (r.stdout or r.stderr).strip() else "inline_tabs: no output")
    r = subprocess.run([sys.executable, "build.py", "--py2", PY2, "--wotmod"], cwd=ROOT, capture_output=True, text=True)
    if r.returncode:
        print(r.stdout[-1500:], r.stderr[-1500:])
        sys.exit("build failed")
    print("built: %d bytes %s" % (os.path.getsize(MOD), MOD))


def install():
    if not os.path.isfile(MOD):
        sys.exit("no dist/stat_collector.mtmod: run build first")
    n = 0
    for dst in sorted(glob.glob(os.path.join(GAME, "mods", "*", "stat_collector.mtmod"))):
        shutil.copy2(MOD, dst)
        print("installed ->", dst)
        n += 1
    n += install_into_new_version()
    if not n:
        print("no mods/<version> folder with a stat_collector.mtmod found in", GAME)


# the libraries our mod needs in the same folder (the in-game page runs on Gameface) and the dev tool the game scripts talk to;
# other people's mods are not ours to move
COMPANIONS = ("net.openwg.gameface_", "wotstat.chrome-devtools-protocol_")


def _version_key(name):
    try:
        return tuple(int(x) for x in name.split("."))
    except ValueError:
        return None


def install_into_new_version():
    """A game update makes <game>/mods/<new version> (with a readme and nothing else): a mod is loaded only from the folder of the running version,
    so until the mod is copied there it is simply not loaded (1.47 on 2026-12-02: "the mod is gone"). Copies the mod and its companions there."""
    mods = os.path.join(GAME, "mods")
    versions = sorted((k, d) for d, k in ((d, _version_key(d)) for d in os.listdir(mods)) if k and os.path.isdir(os.path.join(mods, d)))
    if len(versions) < 2:
        return 0
    newest = os.path.join(mods, versions[-1][1])
    if os.path.isfile(os.path.join(newest, "stat_collector.mtmod")):
        return 0
    donors = [os.path.join(mods, d) for k, d in reversed(versions[:-1]) if os.path.isfile(os.path.join(mods, d, "stat_collector.mtmod"))]
    shutil.copy2(MOD, os.path.join(newest, "stat_collector.mtmod"))
    print("installed ->", os.path.join(newest, "stat_collector.mtmod"), "(a new game version: the mod was not there)")
    if donors:
        for fn in sorted(os.listdir(donors[0])):
            if fn.endswith(".mtmod") and fn.startswith(COMPANIONS) and not os.path.isfile(os.path.join(newest, fn)):
                shutil.copy2(os.path.join(donors[0], fn), os.path.join(newest, fn))
                print("  with", fn, "from", os.path.basename(donors[0]))
    return 1


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "all"
    if cmd in ("build", "all"):
        build()
    if cmd in ("install", "all"):
        install()
