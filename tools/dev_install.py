# -*- coding: utf-8 -*-
"""Build the mod and put it into the game's mods folders (python 3).

    python tools/dev_install.py build      inline the tab files, build dist/stat_collector.mtmod
    python tools/dev_install.py install    copy it into every <game>/mods/<version> folder that already holds a stat_collector.mtmod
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
    if not n:
        print("no mods/<version> folder with a stat_collector.mtmod found in", GAME)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "all"
    if cmd in ("build", "all"):
        build()
    if cmd in ("install", "all"):
        install()
