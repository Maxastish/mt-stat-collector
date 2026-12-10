# -*- coding: utf-8 -*-
"""Read the client's own battle-results cache files (*.dat) outside the game, with the CLIENT'S OWN code (Python 2.7, the game is not started).

    %LOCALAPPDATA%\\Python27\\python.exe tools\\decode_client_results.py [folder or .dat files ...] [--pickle OUTDIR]

Without arguments it looks at %APPDATA%\\Lesta\\MirTankov\\battle_results. For every file it prints one line (arena, start, mode, map number,
team, winner, damage, experience); ``--pickle OUTDIR`` also writes the full-form dict (what ``battleResultsCache.get`` gives the mod) as
<arenaUniqueID>.pkl. Why this exists: the files are a cPickle of ``(1, compact results)`` whose packing tables live in the client's
scripts (``<game>/res/packages/scripts.pkg``, a zip of Python 2.7 .pyc), so the only faithful reader is the client's ``convertToFullForm``; it is
imported here from that zip with the engine modules stubbed (see client_results.py for what the files are and why the mod keeps a copy).

Read-only: nothing is written next to the files, and the client's ``BattleResultsCache`` object (its constructor deletes the whole cache folder)
is never created. The game folder comes from SC_GAME_DIR (default D:/games/Tanki).
"""
from __future__ import print_function

import cPickle
import dis
import glob
import marshal
import os
import sys
import time
import types
import zipfile

GAME = os.environ.get("SC_GAME_DIR") or "D:/games/Tanki"
PKG = GAME + "/res/packages/scripts.pkg"


class Anything(object):
    """answers every attribute and call: stands in for engine objects that are only touched, never used, at import time"""
    def __init__(self, *a, **k):
        pass

    def __getattr__(self, n):
        if n.startswith("__"):
            raise AttributeError(n)
        return Anything()

    def __call__(self, *a, **k):
        return Anything()

    def __iter__(self):
        return iter(())

    def __getitem__(self, k):
        return Anything()

    def __add__(self, o):
        return self

    __radd__ = __or__ = __ror__ = __add__

    def __nonzero__(self):
        return False


class Loose(types.ModuleType):
    def __getattr__(self, n):
        if n.startswith("__"):
            raise AttributeError(n)
        v = Anything()
        setattr(self, n, v)
        return v


def loose(name, **attrs):
    m = Loose(name)
    for k, v in attrs.items():
        setattr(m, k, v)
    sys.modules[name] = m
    return m


def _site_packages():
    """the client's own typing / enum34 / future ... are listed in .pth files inside the pkg"""
    zf = zipfile.ZipFile(PKG)
    base = "scripts/common/site-packages/"
    out = []
    for n in zf.namelist():
        if n.startswith(base) and n.endswith(".pth") and n.count("/") == 3:
            for line in zf.read(n).decode("utf-8", "replace").splitlines():
                line = line.strip()
                if line and not line.startswith("#"):
                    out.append(PKG + "/" + base + line.rstrip("/"))
    return out


def module_consts(path, wanted):
    """module-level ``NAME = (const, const, ...)`` of a .pyc in the pkg, read from the bytecode without importing it"""
    code = marshal.loads(zipfile.ZipFile(PKG).read(path)[8:])
    co, names, consts = code.co_code, code.co_names, code.co_consts
    i, n, stack, out = 0, len(co), [], {}
    while i < n:
        op = ord(co[i])
        i += 1
        arg = None
        if op >= dis.HAVE_ARGUMENT:
            arg = ord(co[i]) | (ord(co[i + 1]) << 8)
            i += 2
        nm = dis.opname[op]
        if nm == "LOAD_CONST":
            stack.append(consts[arg])
        elif nm in ("BUILD_TUPLE", "BUILD_LIST"):
            if arg <= len(stack):
                t = stack[len(stack) - arg:] if arg else []
                del stack[len(stack) - arg:]
                stack.append(tuple(t) if nm == "BUILD_TUPLE" else t)
            else:
                stack = []
        elif nm == "STORE_NAME":
            if names[arg] in wanted and stack:
                out[names[arg]] = stack[-1]
            stack = []
        else:
            stack = []
    return out


_ready = [False]


def setup():
    """make ``battle_results`` (the client's packing tables) importable and initialised; the engine and the two heavy item modules are stubbed"""
    if _ready[0]:
        return
    if not os.path.isfile(PKG):
        sys.exit("no %s (set SC_GAME_DIR to the game folder)" % PKG)
    for sub in ("scripts/client", "scripts/client_common", "scripts/common"):
        sys.path.append(PKG + "/" + sub)
    for d in _site_packages():
        sys.path.append(d)
    loose("typing", TYPE_CHECKING=False)
    loose("ResMgr", mainAppDirectory=lambda: unicode(GAME + "/"), isFile=lambda *a: False, isDir=lambda *a: False, openSection=lambda *a, **k: None)
    loose("BigWorld", getPreferencesFilePath=lambda: u"C:/preferences.xml", component="client")
    loose("Math")
    loose("_wulf")
    consts = module_consts("scripts/common/items/vehicles.pyc", ("VEHICLE_DEVICE_TYPE_NAMES", "VEHICLE_TANKMAN_TYPE_NAMES"))
    items = loose("items")
    items.__path__ = [PKG + "/scripts/common/items"]
    items.vehicles = loose("items.vehicles", **consts)

    class BadgesCommon(object):
        @staticmethod
        def selectedBadgesEmpty():
            return (0, 0, 0, 0, 0)
    items.badges_common = loose("items.badges_common", BadgesCommon=BadgesCommon)
    loose("battle_pass_integration", getAllIntergatedGameModes=lambda: ())
    import battle_results
    battle_results.init()
    import shared_utils.account_helpers.BattleResultsCache as cache
    cache.clean = lambda: None            # belt and braces: nothing here may ever delete a cache folder
    _ready[0] = True


def decode(path):
    """-> the full-form dict of one .dat file (the client's convertToFullForm), None for another cache version"""
    setup()
    import shared_utils.account_helpers.BattleResultsCache as cache
    with open(path, "rb") as fh:
        version, compact = cPickle.load(fh)
    if version != cache.BATTLE_RESULTS_VERSION:
        return None
    return cache.convertToFullForm(compact)


def summary(full):
    import constants as K
    c = full.get("common") or {}
    pers = full.get("personal") or {}
    veh = [(k, v) for k, v in pers.items() if k != "avatar" and v]
    tcd, me = veh[0] if veh else (None, {})
    bt = c.get("bonusType")
    bt_name = [k for k, x in vars(K.ARENA_BONUS_TYPE).items() if x == bt and not k.startswith("_")]
    tid = c.get("arenaTypeID") or 0
    gp = tid >> 16
    names = getattr(K, "ARENA_GAMEPLAY_NAMES", ())
    start = int(full["arenaUniqueID"]) & 0xFFFFFFFF
    return "%s  %s  %-8s %-8s map %-5s tank %-8s team %s won %s  dmg %-5s xp %-5s kills %s  players %d  %ds" % (
        full["arenaUniqueID"], time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(start)), bt_name[0] if bt_name else bt,
        names[gp] if gp < len(names) else gp, tid & 0xFFFF, tcd, me.get("team"), c.get("winnerTeam"), me.get("damageDealt"), me.get("xp"),
        me.get("kills"), len(full.get("players") or {}), c.get("duration") or 0)


def main(argv):
    out = None
    args = []
    i = 0
    while i < len(argv):
        if argv[i] == "--pickle":
            out = argv[i + 1]
            i += 2
        else:
            args.append(argv[i])
            i += 1
    if not args:
        args = [os.path.join(os.environ.get("APPDATA", ""), "Lesta", "MirTankov", "battle_results")]
    files = []
    for a in args:
        files.extend(sorted(glob.glob(os.path.join(a, "*", "*.dat"))) if os.path.isdir(a) else [a])
    if not files:
        print("no .dat files in", args)
        return 1
    if out and not os.path.isdir(out):
        os.makedirs(out)
    bad = 0
    for f in files:
        try:
            full = decode(f)
            if full is None:
                print("%s: another cache version" % f)
                bad += 1
                continue
            print(summary(full))
            if out:
                with open(os.path.join(out, "%s.pkl" % full["arenaUniqueID"]), "wb") as fh:
                    cPickle.dump(full, fh, 2)
        except Exception as exc:
            print("%s: %s: %s" % (f, exc.__class__.__name__, exc))
            bad += 1
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
