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
import time
import re
import struct
import threading
import zlib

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
    # the battle-type icon of Натиск (Comp7): the tile of its rating points
    "comp7": "gui/maps/icons/battleTypes/64x64/comp7.png",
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
    try:
        game_dirs_ = list(game_dirs)
        if game_dirs_:
            ensure_insignia(dest_dir, insignia_names_in_use(game_dirs_), game_dirs_)
    except Exception:
        logs.exception("game_icons: insignia copies failed")
    try:
        if game_dirs:
            ensure_minimap(dest_dir, list(game_dirs))
    except Exception:
        logs.exception("game_icons: minimap copies failed")
    try:
        if game_dirs:
            ensure_tankicons(dest_dir, tank_icon_names(), list(game_dirs))
    except Exception:
        logs.exception("game_icons: tank icon copies failed")
    try:
        if game_dirs:
            ensure_gunmodels(dest_dir, list(game_dirs))
            ensure_markboxes(dest_dir, MARKBOX_NAMES, list(game_dirs))
    except Exception:
        logs.exception("game_icons: gun mark models failed")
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
                            elif name.startswith(_INSIGNIA_DIR) and name.lower().endswith(".dds"):
                                idx.setdefault(name, pkg)
                            elif name == _ATLAS_DDS or name == _ATLAS_XML:
                                idx.setdefault(name, pkg)
                    finally:
                        zf.close()
                except Exception:
                    continue
        _index[key] = idx
        return idx


def _tank_candidates(stem):
    """The special vehicles of a mode (france-F18_Bat_Chatillon25t_hound_TLXXL, czech-Cz04_T50_51_Waf_Hound_3DSt, ...) have no
    small picture of their own, or only a placeholder (..._NewOnBoarding): the base tank's one is the next best, so the key is
    cut back one "_" part at a time (never below the first two parts)."""
    if stem.endswith("_NewOnBoarding"):
        stem = stem[:-len("_NewOnBoarding")]
    parts = stem.split("_")
    stems = []
    for k in range(len(parts), 1, -1):
        stems.append("_".join(parts[:k]))
    return (["gui/maps/icons/vehicle/small/%s.png" % st for st in stems] +
            ["gui/maps/icons/vehicle/contour/%s.png" % st for st in stems[:1]])


def candidates(kind, rest, table=None):
    """vfs paths to try, best first, for ``gi/<kind>/<rest>``; [] if the request is not allowed.
    ``table`` (insignia only) is the style table of insignia_table(); without it only the plain
    texture-name form of an insignia request resolves."""
    if not rest or ".." in rest or not _SAFE.match(rest):
        return []
    if kind == "insignia":
        return _insignia_candidates(rest, table)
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
    # "<n>_<name>_nom" are the scenario-mode variants of ordinary maps: their own art is a grey "Template" placeholder
    # (user, 2026-10-09: Западный вал / Одер), so the ordinary map's art comes first
    stems = [stem[:-4], stem] if stem.endswith("_nom") and len(stem) > 4 else [stem]
    if kind == "map":
        return ["gui/maps/icons/map/%s.png" % st for st in stems] + ["gui/maps/icons/map/small/%s.png" % st for st in stems]
    if kind == "loading":
        return ["gui/maps/icons/map/battleLoading/%s.png" % st for st in stems]
    if kind == "marks":
        return ["gui/maps/icons/marksOnGun/180x180/%s.png" % stem, "gui/maps/icons/marksOnGun/95x85/%s.png" % stem]
    if kind == "tank":         # <nation>-<tank key> (ussr-R04_T-34): the small profile picture of the garage lists, 124 x 31
        return _tank_candidates(stem)
    return []


def read_icon(kind, rest, cache_root, dirs=None):
    """PNG bytes of one icon of the pack, or None. Cached under ``cache_root/<kind>/<rest>``."""
    if kind == "insignia":
        return _read_insignia(rest, cache_root, dirs)
    if kind == "minimap":
        return _read_minimap(rest, cache_root, dirs)
    if kind == "gunmodel":
        return _read_gunmodel(rest, cache_root, dirs)
    if kind == "markbox":
        return _read_markbox(rest, cache_root, dirs)
    cands = candidates(kind, rest)
    if not cands:
        return None
    # "_nom" art used to be cached as the grey placeholder (before the base-map art came first): a new cache folder for those
    cache = os.path.join(cache_root, kind + "2" if "_nom" in rest else kind, *rest.split("/"))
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



# ---------------------------------------------------------------------------
# gun-mark art of the INSTALLED STYLE ("insignia"), gi/insignia/<name>.png
#
# Some styles (clan-season, bloggers, tournaments, ... 117 of them in the client's data) carry their own gun marks,
# which replace the nation's standard ones on the gun (R. Mortelle's cubes are ClanSeason_Style_140). The art is a DXT5
# texture ``gui/maps/vehicles/decals/insignia/custom/<name>_{1,2,3}.dds`` (1/2/3 marks) in gui-part*.pkg; it is cut out
# of the client on first use and decoded to PNG here (pure python, zlib + struct only - the game's py2 has no Pillow),
# then cached under <cache_root>/insignia/. No Lesta art is shipped with the mod.
#
# Request names:  ``<texture stem>`` (ClanSeason_Insignia_140_2), ``s<styleId>_<n>`` (s31479_2: the style table below),
#                 ``t_<tank>_<n>`` (t_F68_AMX_Chasseur_de_char_46_02_2: a style that is locked to exactly this tank).
# ---------------------------------------------------------------------------

_INSIGNIA_DIR = "gui/maps/vehicles/decals/insignia/"
_STYLE_NAME = re.compile(r"^s(\d{1,9})_([123])$")
_TANK_NAME = re.compile(r"^t_([A-Za-z0-9_.\-]+)_([123])$")
_table_cache = {}    # tuple(dirs) -> table
_table_lock = threading.Lock()
try:
    _STR = basestring       # py2 (the game)
except NameError:
    _STR = str              # py3 (tests / dev tools)


def _dxt565(c):
    r = (c >> 11) & 31
    g = (c >> 5) & 63
    b = c & 31
    return ((r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2))


def _dxt_colors(c0, c1, four_color_only):
    p0, p1 = _dxt565(c0), _dxt565(c1)
    if c0 > c1 or four_color_only:
        return [p0 + (255,), p1 + (255,),
                tuple([(2 * a + b) // 3 for a, b in zip(p0, p1)]) + (255,),
                tuple([(a + 2 * b) // 3 for a, b in zip(p0, p1)]) + (255,)]
    return [p0 + (255,), p1 + (255,),
            tuple([(a + b) // 2 for a, b in zip(p0, p1)]) + (255,),
            (0, 0, 0, 0)]


def _dxt5_alphas(a0, a1):
    if a0 > a1:
        return [a0, a1] + [((7 - i) * a0 + i * a1) // 7 for i in range(1, 7)]
    return [a0, a1] + [((5 - i) * a0 + i * a1) // 5 for i in range(1, 5)] + [0, 255]


def decode_dds(data, rect=None):
    """(width, height, rgba bytes) of the top mip level of a DXT1 / DXT5 .dds file; ValueError for anything else.
    ``rect`` = (x, y, w, h) decodes only that part of the texture (an atlas: only the blocks that cover it are
    read) and returns (w, h, rgba) of the part."""
    data = bytes(data)
    if len(data) < 128 or data[:4] != b"DDS ":
        raise ValueError("not a dds file")
    height, width = struct.unpack_from("<II", data, 12)
    fourcc = data[84:88]
    if fourcc == b"DXT1":
        bsize = 8
    elif fourcc == b"DXT5":
        bsize = 16
    else:
        raise ValueError("unsupported dds format %r" % (fourcc,))
    if not (0 < width <= 4096 and 0 < height <= 4096):
        raise ValueError("bad dds size")
    bw, bh = (width + 3) // 4, (height + 3) // 4
    if len(data) < 128 + bw * bh * bsize:
        raise ValueError("truncated dds")
    if rect is None:
        rx, ry, rw, rh = 0, 0, width, height
    else:
        rx, ry, rw, rh = [int(v) for v in rect]
        if rx < 0 or ry < 0 or rw <= 0 or rh <= 0 or rx + rw > width or ry + rh > height:
            raise ValueError("rect outside of the texture")
    px = bytearray(rw * rh * 4)
    for by in range(ry // 4, (ry + rh - 1) // 4 + 1):
        for bx in range(rx // 4, (rx + rw - 1) // 4 + 1):
            pos = 128 + (by * bw + bx) * bsize
            if bsize == 16:
                a0, a1, lo, hi = struct.unpack_from("<BBHI", data, pos)
                abits = lo | (hi << 16)
                alphas = _dxt5_alphas(a0, a1)
                c0, c1, cbits = struct.unpack_from("<HHI", data, pos + 8)
                colors = _dxt_colors(c0, c1, True)
            else:
                abits, alphas = 0, None
                c0, c1, cbits = struct.unpack_from("<HHI", data, pos)
                colors = _dxt_colors(c0, c1, False)
            for i in range(16):
                x, y = bx * 4 + (i & 3) - rx, by * 4 + (i >> 2) - ry
                if x < 0 or y < 0 or x >= rw or y >= rh:
                    continue
                r, g, b, a = colors[(cbits >> (2 * i)) & 3]
                if alphas is not None:
                    a = alphas[(abits >> (3 * i)) & 7]
                o = (y * rw + x) * 4
                px[o] = r
                px[o + 1] = g
                px[o + 2] = b
                px[o + 3] = a
    return rw, rh, bytes(px)


def encode_png(width, height, rgba):
    """Plain 8-bit RGBA PNG (no filtering): zlib + struct only."""
    def chunk(tag, body):
        c = struct.pack(">I", len(body)) + tag + body
        return c + struct.pack(">I", zlib.crc32(tag + body) & 0xffffffff)
    rows = []
    stride = width * 4
    for y in range(height):
        rows.append(b"\0" + rgba[y * stride:(y + 1) * stride])
    return b"".join([b"\x89PNG\r\n\x1a\n",
                     chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)),
                     chunk(b"IDAT", zlib.compress(b"".join(rows), 9)),
                     chunk(b"IEND", b"")])


def crop_alpha(width, height, rgba, pad=1, threshold=8):
    """(w, h, rgba) cut to the box of the visible pixels (+ ``pad``): the insignia textures are 128x128 squares with a
    thin strip of art in the middle, which would show as a tiny picture in a table cell."""
    px = bytearray(rgba)
    x0, y0, x1, y1 = width, height, -1, -1
    for y in range(height):
        row = y * width * 4
        for x in range(width):
            if px[row + x * 4 + 3] > threshold:
                if x < x0:
                    x0 = x
                if x > x1:
                    x1 = x
                if y < y0:
                    y0 = y
                if y > y1:
                    y1 = y
    if x1 < 0:
        return width, height, rgba
    x0, y0 = max(0, x0 - pad), max(0, y0 - pad)
    x1, y1 = min(width - 1, x1 + pad), min(height - 1, y1 + pad)
    out = bytearray()
    for y in range(y0, y1 + 1):
        out += px[(y * width + x0) * 4:(y * width + x1 + 1) * 4]
    return x1 - x0 + 1, y1 - y0 + 1, bytes(out)


def dds_to_png(data, crop=True):
    w, h, rgba = decode_dds(data)
    if crop:
        w, h, rgba = crop_alpha(w, h, rgba)
    return encode_png(w, h, rgba)


# --- BigWorld packed XML (the client's data files: scripts.pkg/scripts/item_defs/...) --------------------------------

def parse_packed_xml(data):
    """Packed section -> (value, [(name, node), ...]); ValueError if it is not a packed xml. Only what the
    customization files need: strings, integers, floats and nested elements (blobs come back as raw bytes)."""
    data = bytes(data)
    if data[:4] != b"EN\xa1b":
        raise ValueError("not a packed xml")
    pos = 5
    strs = []
    while True:
        end = data.index(b"\0", pos)
        if end == pos:
            pos += 1
            break
        strs.append(data[pos:end].decode("utf-8", "replace"))
        pos = end + 1

    def desc(p):
        v = struct.unpack_from("<I", data, p)[0]
        return v & 0x0fffffff, v >> 28

    def value(t, raw):
        if t == 1:
            return raw.decode("utf-8", "replace")
        if t == 2:
            octets = bytearray(raw)
            n = 0
            for i, byte in enumerate(octets):
                n |= byte << (8 * i)
            if octets and (octets[-1] & 0x80):
                n -= 1 << (8 * len(octets))
            return n
        if t == 3:
            return list(struct.unpack("<%df" % (len(raw) // 4), raw))
        if t == 4:
            return bool(raw) and raw != b"\0"
        return raw

    def element(p, depth):
        if depth > 40:
            raise ValueError("packed xml too deep")
        count = struct.unpack_from("<H", data, p)[0]
        p += 2
        self_end, self_type = desc(p)
        p += 4
        kids = []
        for _ in range(count):
            name_idx = struct.unpack_from("<H", data, p)[0]
            p += 2
            cend, ctype = desc(p)
            p += 4
            kids.append((name_idx, cend, ctype))
        base = p
        node_value = value(self_type, data[base:base + self_end]) if self_end else None
        off, out = self_end, []
        for name_idx, cend, ctype in kids:
            if ctype == 0:
                child = element(base + off, depth + 1)
            else:
                child = (value(ctype, data[base + off:base + cend]), [])
            out.append((strs[name_idx], child))
            off = cend
        return (node_value, out)

    return element(pos, 0)


def _kids(node, name):
    return [c for n, c in node[1] if n == name]


def _kid_value(node, name):
    for n, c in node[1]:
        if n == name:
            return c[0]
    return None


def _scripts_pkg(dirs):
    for root in dirs:
        path = os.path.join(root, "res", "packages", "scripts.pkg")
        if os.path.isfile(path):
            return path
    return None


def build_insignia_table(dirs):
    """Style -> own gun-mark texture, scanned from the client's customization data (scripts.pkg):
    ``{"styles": {"<styleId>": {"name", "tex", "locked": [tank tags]}}, "byTank": {"<tank>": "<styleId>"}}``.
    ``tex`` is the 3-marks texture path; _1 / _2 are its siblings. ``byTank`` only has tanks for which exactly one
    insignia style is locked (tag ``lockedOnVehicle``) to exactly that tank. Empty tables when the client data is
    not readable."""
    import zipfile
    table = {"styles": {}, "byTank": {}}
    pkg = _scripts_pkg(dirs)
    if not pkg:
        return table
    base = "scripts/item_defs/customization/"
    zf = zipfile.ZipFile(pkg)
    try:
        insignias = {}
        names = zf.namelist()
        for name in names:
            if name.startswith(base + "insignias/") and name.endswith(".xml"):
                try:
                    root = parse_packed_xml(zf.read(name))
                except Exception:
                    continue
                for group in _kids(root, "itemGroup"):
                    for ins in _kids(group, "insignia"):
                        i, tex = _kid_value(ins, "id"), _kid_value(ins, "texture")
                        if isinstance(i, int) and isinstance(tex, _STR):
                            insignias[i] = tex
        for name in names:
            if not (name.startswith(base + "styles/") and name.endswith(".xml")) or name.endswith("/list.xml"):
                continue
            raw = zf.read(name)
            if b"insignias" not in raw[:2000]:       # the packed string table up front: cheap pre-filter
                continue
            try:
                root = parse_packed_xml(raw)
            except Exception:
                continue
            for group in _kids(root, "itemGroup"):
                tags = _kid_value(group, "tags")
                locked = []
                for vf in _kids(group, "vehicleFilter"):
                    for inc in _kids(vf, "include"):
                        v = _kid_value(inc, "vehicles")
                        if isinstance(v, _STR):
                            locked.extend(v.split())
                is_locked = isinstance(tags, _STR) and "lockedOnVehicle" in tags
                for st in _kids(group, "style"):
                    sid = _kid_value(st, "id")
                    if not isinstance(sid, int):
                        continue
                    tex = None
                    for outfits in _kids(st, "outfits"):
                        for outfit in _kids(outfits, "outfit"):
                            for ins in _kids(outfit, "insignias"):
                                for item in _kids(ins, "item"):
                                    t = insignias.get(_kid_value(item, "id"))
                                    if t and t.endswith("_3.dds"):
                                        tex = tex or t
                    if tex:
                        table["styles"][str(sid)] = {"name": name.split("/")[-1][:-4], "tex": tex,
                                                     "locked": locked if is_locked else []}
    finally:
        zf.close()
    by_tank = {}
    for sid in sorted(table["styles"], key=int):
        locked = table["styles"][sid]["locked"]
        if len(locked) == 1:
            by_tank.setdefault(locked[0].split(":")[-1], []).append(sid)
    for tank, sids in by_tank.items():
        if len(sids) == 1:
            table["byTank"][tank] = sids[0]
    return table


def insignia_table(dirs=None, cache_root=None):
    """The style table (see build_insignia_table), built once per process and cached on disk under
    ``cache_root/insignia/_styles.json`` (keyed by scripts.pkg size + mtime)."""
    import json
    dirs = dirs if dirs is not None else game_dirs()
    key = tuple(dirs)
    with _table_lock:
        got = _table_cache.get(key)
        if got is not None:
            return got
        pkg = _scripts_pkg(dirs)
        sig = None
        if pkg:
            try:
                st = os.stat(pkg)
                sig = [int(st.st_size), int(st.st_mtime)]
            except Exception:
                sig = None
        disk = os.path.join(cache_root, "insignia", "_styles.json") if cache_root else None
        table = None
        if disk and sig:
            try:
                with open(disk, "rb") as fh:
                    saved = json.loads(fh.read().decode("utf-8"))
                if saved.get("sig") == sig and saved.get("table"):
                    table = saved["table"]
            except Exception:
                table = None
        if table is None:
            try:
                table = build_insignia_table(dirs)
            except Exception:
                logs.exception("game_icons: could not build the style insignia table")
                table = {"styles": {}, "byTank": {}}
            if disk and sig and table["styles"]:
                try:
                    folder = os.path.dirname(disk)
                    if not os.path.isdir(folder):
                        os.makedirs(folder)
                    with open(disk, "wb") as fh:
                        fh.write(json.dumps({"sig": sig, "table": table}).encode("utf-8"))
                except Exception:
                    pass
        _table_cache[key] = table
        return table


def _marks_variant(tex3, n):
    return tex3[:-len("_3.dds")] + "_%d.dds" % n


def _insignia_candidates(rest, table):
    base = rest.split("/")[-1]
    stem = base[:-4] if base.lower().endswith(".png") else base
    if "/" in rest:
        return []
    m = _STYLE_NAME.match(stem)
    if m:
        st = ((table or {}).get("styles") or {}).get(str(int(m.group(1))))
        return [_marks_variant(st["tex"], int(m.group(2)))] if st else []
    m = _TANK_NAME.match(stem)
    if m:
        sid = ((table or {}).get("byTank") or {}).get(m.group(1))
        st = ((table or {}).get("styles") or {}).get(sid) if sid else None
        return [_marks_variant(st["tex"], int(m.group(2)))] if st else []
    return [_INSIGNIA_DIR + "custom/%s.dds" % stem, _INSIGNIA_DIR + "%s.dds" % stem]


def _read_insignia(rest, cache_root, dirs):
    """PNG bytes of one insignia, or None; decoded once, then served from ``cache_root/insignia/<name>.png``."""
    if not rest or ".." in rest or not _SAFE.match(rest) or "/" in rest:
        return None
    stem = rest[:-4] if rest.lower().endswith(".png") else rest
    cache = os.path.join(cache_root, "insignia", stem + ".png")
    try:
        if os.path.isfile(cache) and os.path.getsize(cache) > 0:
            with open(cache, "rb") as fh:
                return fh.read()
    except Exception:
        pass
    dirs = dirs if dirs is not None else game_dirs()
    needs_table = bool(_STYLE_NAME.match(stem) or _TANK_NAME.match(stem))
    table = insignia_table(dirs, cache_root) if needs_table else None
    cands = _insignia_candidates(rest, table)
    if not cands:
        return None
    idx = _pkg_index(dirs)
    import zipfile
    for vfs in cands:
        pkg = idx.get(vfs)
        if not pkg:
            continue
        try:
            zf = zipfile.ZipFile(pkg)
            try:
                raw = zf.read(vfs)
            finally:
                zf.close()
            png = dds_to_png(raw)
        except Exception:
            logs.exception("game_icons: insignia {0} could not be decoded", vfs)
            continue
        try:
            folder = os.path.dirname(cache)
            if not os.path.isdir(folder):
                os.makedirs(folder)
            with open(cache, "wb") as fh:
                fh.write(png)
        except Exception:
            pass
        return png
    return None


def _read_markbox(rest, cache_root, dirs):
    """PNG bytes of gi/markbox/<insignia name>.png: the same picture as gi/insignia/<name>.png, but fitted into the fixed canvas of the marks
    tab (BOX_W x BOX_H, proportions kept); cached under ``cache_root/markbox/``."""
    stem = rest.split("/")[-1]
    stem = stem[:-4] if stem.lower().endswith(".png") else stem
    if not _SAFE.match(stem):
        return None
    cache = os.path.join(cache_root, "markbox", stem + ".png")
    try:
        if os.path.isfile(cache) and os.path.getsize(cache) > 0:
            with open(cache, "rb") as fh:
                return fh.read()
    except Exception:
        pass
    dirs = dirs if dirs is not None else game_dirs()
    needs_table = bool(_STYLE_NAME.match(stem) or _TANK_NAME.match(stem))
    table = insignia_table(dirs, cache_root) if needs_table else None
    cands = _insignia_candidates(stem + ".png", table)
    idx = _pkg_index(dirs)
    import zipfile
    for vfs in cands:
        pkg = idx.get(vfs)
        if not pkg:
            continue
        try:
            zf = zipfile.ZipFile(pkg)
            try:
                raw = zf.read(vfs)
            finally:
                zf.close()
            w, h, rgba = decode_dds(raw)
            w, h, rgba = crop_alpha(w, h, rgba)
            png = fit_canvas(w, h, rgba)
        except Exception:
            logs.exception("game_icons: markbox {0} could not be built", vfs)
            continue
        try:
            folder = os.path.dirname(cache)
            if not os.path.isdir(folder):
                os.makedirs(folder)
            with open(cache, "wb") as fh:
                fh.write(png)
        except Exception:
            pass
        return png
    return None


def ensure_markboxes(dest_dir, names, dirs=None):
    """Plain-browser report: write ``<dest_dir>/markbox_<name>.png`` for the given insignia names; returns the names written."""
    done = []
    try:
        if not os.path.isdir(dest_dir):
            os.makedirs(dest_dir)
    except Exception:
        return done
    cache_root = os.path.join(dest_dir, "_cache")
    for name in sorted(set(names)):
        out = os.path.join(dest_dir, "markbox_%s.png" % name)
        try:
            if os.path.isfile(out) and os.path.getsize(out) > 0:
                done.append(name)
                continue
            data = _read_markbox(name, cache_root, dirs)
            if data:
                with open(out, "wb") as fh:
                    fh.write(data)
                done.append(name)
        except Exception:
            logs.exception("game_icons: markbox {0} not written", name)
    return done


def tank_icon_names(index=None):
    """``<nation>-<tank key>`` of every tank in the saved battles ("ussr:R04_T-34" -> "ussr-R04_T-34")."""
    if index is None:
        from statcollector import storage
        index = storage.read_index()
    names = set()
    for e in index or []:
        t = (e.get("tank") or "") if isinstance(e, dict) else ""
        if ":" in t:
            names.add(t.replace(":", "-", 1))
    return sorted(names)


def ensure_tankicons(dest_dir, names, dirs=None):
    """Plain-browser report: ``<dest_dir>/tank_<name>.png`` for every tank the client has a small picture of."""
    done = []
    try:
        if not os.path.isdir(dest_dir):
            os.makedirs(dest_dir)
    except Exception:
        return done
    cache_root = os.path.join(dest_dir, "_cache")
    for name in sorted(set(names)):
        out = os.path.join(dest_dir, "tank_%s.png" % name)
        try:
            if os.path.isfile(out) and os.path.getsize(out) > 0:
                done.append(name)
                continue
            data = read_icon("tank", name + ".png", cache_root, dirs)
            if data:
                with open(out, "wb") as fh:
                    fh.write(data)
                done.append(name)
        except Exception:
            logs.exception("game_icons: tank icon {0} not written", name)
    return done


def insignia_names_in_use(dirs, index=None):
    """Insignia request names (``s<styleId>_<n>`` / ``t_<tank>_<n>``) the saved battles can need: the recorded style of
    every battle, and every tank that has a style locked to it (the dashboard's fallback for battles without a
    recorded style)."""
    if index is None:
        from statcollector import storage
        index = storage.read_index()
    table = insignia_table(dirs)
    styles, tanks = set(), set()
    for e in index or []:
        try:
            sid = ((e.get("markBefore") or {}).get("style"))
            if sid and str(int(sid)) in table["styles"]:
                styles.add(str(int(sid)))
            tank = (e.get("tank") or "").split(":")[-1]
            if tank in table["byTank"]:
                tanks.add(tank)
        except Exception:
            continue
    names = []
    for n in (1, 2, 3):
        names.extend("s%s_%d" % (s, n) for s in styles)
        names.extend("t_%s_%d" % (t, n) for t in tanks)
    return names


def ensure_insignia(dest_dir, names, dirs=None):
    """Plain-browser report: write ``<dest_dir>/insignia_<name>.png`` for every requested insignia name
    (``s<styleId>_<n>`` / ``t_<tank>_<n>``) the client can supply; returns the names written. Keeps a private
    cache next to the files, so a repeated report build decodes nothing."""
    done = []
    try:
        if not os.path.isdir(dest_dir):
            os.makedirs(dest_dir)
    except Exception:
        return done
    cache_root = os.path.join(dest_dir, "_cache")
    for name in sorted(set(names)):
        out = os.path.join(dest_dir, "insignia_%s.png" % name)
        try:
            if os.path.isfile(out) and os.path.getsize(out) > 0:
                done.append(name)
                continue
            data = _read_insignia(name, cache_root, dirs)
            if data:
                with open(out, "wb") as fh:
                    fh.write(data)
                done.append(name)
        except Exception:
            logs.exception("game_icons: insignia {0} not written", name)
    return done


# ---------------------------------------------------------------------------
# minimap art ("minimap"), gi/minimap/<name>.png
#
# The in-game minimap's team-base marker (a round plate with a flag, green = ours, red = the enemy's; ``_1.._3`` are the
# numbered variants of a map with several bases) lives in the battle atlas ``gui/flash/atlases/battleAtlas.dds`` (4096 x
# 4096 DXT5) next to an XML table of the sub-rectangles. We read the rectangle of the wanted entry out of the atlas,
# decode only that part to PNG (pure python) and cache it under <cache_root>/minimap/. No Lesta art is shipped.
# ---------------------------------------------------------------------------

_ATLAS_DDS = "gui/flash/atlases/battleAtlas.dds"
_ATLAS_XML = "gui/flash/atlases/battleAtlas.xml"
# request name (without .png) -> entry of the atlas table
MINIMAP_ENTRIES = {
    "ally_0": "AllyTeamBaseEntry_green_0",
    "ally_1": "AllyTeamBaseEntry_green_1",
    "ally_2": "AllyTeamBaseEntry_green_2",
    "ally_3": "AllyTeamBaseEntry_green_3",
    "enemy_0": "EnemyTeamBaseEntry_red_0",
    "enemy_1": "EnemyTeamBaseEntry_red_1",
    "enemy_2": "EnemyTeamBaseEntry_red_2",
    "enemy_3": "EnemyTeamBaseEntry_red_3",
}
_SUBTEXTURE = re.compile(r"<SubTexture>(.*?)</SubTexture>", re.S)


def parse_atlas_rect(xml_text, entry):
    """(x, y, w, h) of the sub-texture called ``entry`` in a Scaleform atlas XML, or None."""
    for m in _SUBTEXTURE.finditer(xml_text):
        body = m.group(1)
        nm = re.search(r"<name>\s*(.*?)\s*</name>", body, re.S)
        if not nm or nm.group(1) != entry:
            continue
        vals = []
        for tag in ("x", "y", "width", "height"):
            v = re.search(r"<%s>\s*(\d+)\s*</%s>" % (tag, tag), body)
            if not v:
                return None
            vals.append(int(v.group(1)))
        return tuple(vals)
    return None


def _read_atlas_files(dirs):
    """(xml text, dds bytes) of the battle atlas from the client packages, or (None, None)."""
    idx = _pkg_index(dirs if dirs is not None else game_dirs())
    import zipfile
    out = []
    for vfs in (_ATLAS_XML, _ATLAS_DDS):
        pkg = idx.get(vfs)
        if not pkg:
            return None, None
        try:
            zf = zipfile.ZipFile(pkg)
            try:
                out.append(zf.read(vfs))
            finally:
                zf.close()
        except Exception:
            return None, None
    return out[0].decode("utf-8", "replace"), out[1]


def cut_minimap(names, dirs=None):
    """{name: PNG bytes} for the requested minimap icon names the client can supply (the atlas is read once)."""
    wanted = [n for n in names if n in MINIMAP_ENTRIES]
    if not wanted:
        return {}
    xml_text, dds = _read_atlas_files(dirs)
    if not xml_text:
        return {}
    out = {}
    for name in wanted:
        try:
            rect = parse_atlas_rect(xml_text, MINIMAP_ENTRIES[name])
            if rect:
                w, h, rgba = decode_dds(dds, rect)
                out[name] = encode_png(w, h, rgba)
        except Exception:
            logs.exception("game_icons: minimap icon {0} could not be cut", name)
    return out


def _read_minimap(rest, cache_root, dirs):
    """PNG bytes of one minimap icon, or None; cut once, then served from ``cache_root/minimap/<name>.png``."""
    if not rest or not _SAFE.match(rest) or "/" in rest:
        return None
    stem = rest[:-4] if rest.lower().endswith(".png") else rest
    if stem not in MINIMAP_ENTRIES:
        return None
    cache = os.path.join(cache_root, "minimap", stem + ".png")
    try:
        if os.path.isfile(cache) and os.path.getsize(cache) > 0:
            with open(cache, "rb") as fh:
                return fh.read()
    except Exception:
        pass
    data = cut_minimap([stem], dirs).get(stem)
    if data:
        try:
            folder = os.path.dirname(cache)
            if not os.path.isdir(folder):
                os.makedirs(folder)
            with open(cache, "wb") as fh:
                fh.write(data)
        except Exception:
            pass
    return data


def ensure_minimap(dest_dir, dirs=None):
    """Plain-browser report: write ``<dest_dir>/minimap_<name>.png`` for every minimap icon; returns the names
    written / already there. Reads the atlas only when something is missing."""
    done = []
    try:
        if not os.path.isdir(dest_dir):
            os.makedirs(dest_dir)
    except Exception:
        return done
    missing = []
    for name in sorted(MINIMAP_ENTRIES):
        out = os.path.join(dest_dir, "minimap_%s.png" % name)
        if os.path.isfile(out) and os.path.getsize(out) > 0:
            done.append(name)
        else:
            missing.append(name)
    if not missing:
        return done
    for name, data in cut_minimap(missing, dirs).items():
        try:
            with open(os.path.join(dest_dir, "minimap_%s.png" % name), "wb") as fh:
                fh.write(data)
            done.append(name)
        except Exception:
            logs.exception("game_icons: minimap icon {0} not written", name)
    return done


# ---------------------------------------------------------------------------
# gun-mark models ("gunmodel"), gi/gunmodel/<tank>.png
#
# A few tanks (Feuerbär, Wilk ...) have no flat picture of their gun marks: the three marks are three small 3D meshes on the barrel
# (a bear head / a wolf head), lit in the tank's own colour. They are cut out of the client the same way as the other icons: the
# effect sequence ``particles/Tank/customization/<tank>/*_gun_3.seq`` names the gun model, ``<model>.visual_processed`` the texture and
# the tint colour of every mark, ``<model>.primitives_processed`` the triangles. The three marks are drawn from the side (the barrel
# runs left to right) by a small pure-python rasteriser, the black of the glow texture becomes transparent (the game blends it
# additively), and the PNG is cached like every other icon. Nothing of it is shipped with the mod.
# ---------------------------------------------------------------------------

# the tanks of the marks tab whose marks are a flat picture of the client (insignia names, 3 marks): shown fitted into the fixed canvas
MARKBOX_NAMES = ("t_GB88_T95_Chieftain_turret_3", "t_F68_AMX_Chasseur_de_char_46_02_3")
GUN_MARK_TANKS = {
    "G189_E100_02": "particles/Tank/customization/G189_E100_02/G189_gun_3.seq",
    "Pl34_CS_63_02": "particles/Tank/customization/Pl34_CS_63_02/Pl34_gun_3.seq",
}
_MODEL_PATH = re.compile(r"particles/[A-Za-z0-9_/\-]+\.model")
_PARTICLES_PKG = "particles.pkg"
_GUN_SCALE = 700.0          # pixels per metre of the model


class _Yield(object):
    """Pure-python picture work on a background thread starves the game's own thread (the python 2 GIL: a 70 s freeze of the whole client
    was seen when four pictures were drawn at once). ``tick()`` is cheap; every few milliseconds of work it sleeps a moment, which hands the
    GIL to the game."""

    def __init__(self, every=0.004, nap=0.006):
        self.every, self.nap, self.t = every, nap, time.time()

    def tick(self):
        now = time.time()
        if now - self.t > self.every:
            time.sleep(self.nap)
            self.t = time.time()

BOX_W, BOX_H = 660, 220       # the picture canvas of the marks tab (3 : 1): every mark picture is fitted into it, so a page that
                              # stretches it to a fixed box (the game's engine ignores object-fit) can not distort it


def _read_particles(vfs_paths, dirs):
    """{vfs path: bytes} of files of particles.pkg (a plain zip read, safe on the server's thread); missing ones are absent."""
    import zipfile
    out = {}
    for root in dirs:
        path = os.path.join(root, "res", "packages", _PARTICLES_PKG)
        if not os.path.isfile(path):
            continue
        try:
            zf = zipfile.ZipFile(path)
            try:
                for p in vfs_paths:
                    if p in out:
                        continue
                    try:
                        out[p] = zf.read(p)
                    except KeyError:
                        pass
            finally:
                zf.close()
        except Exception:
            logs.exception("game_icons: {0} not readable", path)
    return out


def _prim_sections(raw):
    """{section name: (offset, length)} of a BigWorld .primitives_processed file."""
    tl = struct.unpack_from("<I", raw, len(raw) - 4)[0]
    table = raw[len(raw) - 4 - tl:len(raw) - 4]
    pos, off, secs = 0, 4, {}
    while pos < len(table):
        ln = struct.unpack_from("<I", table, pos)[0]
        pos += 4 + 16
        nl = struct.unpack_from("<I", table, pos)[0]
        pos += 4
        name = table[pos:pos + nl].decode("ascii", "replace")
        pos = (pos + nl + 3) & ~3
        secs[name] = (off, ln)
        off += (ln + 3) & ~3
    return secs


def parse_primitives(raw):
    """([(startIndex, primitives, startVertex, vertices)], [vertex index, ...], [(x, y, z, u, v), ...]) of a model file."""
    secs = _prim_sections(raw)
    iname = [n for n in secs if n.endswith("indices")][0]
    vname = [n for n in secs if n.endswith("vertices")][0]
    io, _il = secs[iname]
    vo, vl = secs[vname]
    n, g = struct.unpack_from("<II", raw, io + 64)
    big = raw[io:io + 64].split(b"\0")[0] == b"list32"
    isz = 4 if big else 2
    idx = list(struct.unpack_from("<%d%s" % (n, "I" if big else "H"), raw, io + 72))
    groups = [struct.unpack_from("<IIII", raw, io + 72 + n * isz + 16 * k) for k in range(g)]
    if raw[vo:vo + 4] == b"BPVT":              # the newer container: two format names (64 bytes each) before the count
        vn = struct.unpack_from("<I", raw, vo + 132)[0]
        data = vo + 136
    else:
        vn = struct.unpack_from("<I", raw, vo + 64)[0]
        data = vo + 68
    stride = (vl - (data - vo)) // vn
    verts = [struct.unpack_from("<fff", raw, data + stride * k) + struct.unpack_from("<ff", raw, data + stride * k + 16) for k in range(vn)]
    return groups, idx, verts


def _kids_of(node, name):
    return [(n, c) for n, c in node[1] if n == name]


def _material_of(group_node):
    """(diffuse map path, tint [r, g, b, a]) of one primitiveGroup of a .visual_processed."""
    tex, tint = None, [1.0, 1.0, 1.0, 1.0]
    for _n, mat in _kids_of(group_node, "material"):
        for pname, prop in mat[1]:
            if pname != "property":
                continue
            key = prop[0]
            if not isinstance(key, type(u"")):         # a hashed (binary) property name
                continue
            for kind, val in prop[1]:
                if key == u"diffuseMap" and kind == "Texture":
                    tex = val[0]
                elif key == u"TintlColor" and kind == "Vector4":
                    try:
                        tint = [float(x) for x in val[0]][:4]
                    except Exception:
                        pass
    return tex, tint


def _byte(c):
    return ord(c) if isinstance(c, str) else c


def fit_canvas(width, height, rgba, cw=None, ch=None, pad=6):
    """PNG bytes: the picture scaled (bilinear) to fit a cw x ch canvas, centred, transparent around; the proportions are kept."""
    cw, ch = cw or BOX_W, ch or BOX_H
    rgba = bytes(rgba)
    k = min((cw - 2 * pad) / float(width), (ch - 2 * pad) / float(height))
    nw, nh = max(1, int(width * k)), max(1, int(height * k))
    ox, oy = (cw - nw) // 2, (ch - nh) // 2
    out = bytearray(cw * ch * 4)
    px = bytearray(rgba)
    yl = _Yield()
    for y in range(nh):
        yl.tick()
        sy = min(height - 1.001, y / k) if k else 0
        y0 = int(sy)
        fy = sy - y0
        for x in range(nw):
            sx = min(width - 1.001, x / k)
            x0 = int(sx)
            fx = sx - x0
            o = ((oy + y) * cw + ox + x) * 4
            acc = [0.0, 0.0, 0.0, 0.0]
            for dy, wy in ((0, 1 - fy), (1, fy)):
                for dx, wx in ((0, 1 - fx), (1, fx)):
                    q = ((y0 + dy) * width + x0 + dx) * 4
                    wgt = wy * wx
                    a_ = px[q + 3]
                    acc[3] += a_ * wgt
                    acc[0] += px[q] * a_ * wgt          # premultiplied, so a transparent neighbour does not darken the edge
                    acc[1] += px[q + 1] * a_ * wgt
                    acc[2] += px[q + 2] * a_ * wgt
            if acc[3] > 0.5:
                out[o] = int(min(255, acc[0] / acc[3]))
                out[o + 1] = int(min(255, acc[1] / acc[3]))
                out[o + 2] = int(min(255, acc[2] / acc[3]))
                out[o + 3] = int(min(255, acc[3]))
    return encode_png(cw, ch, bytes(out))


def render_gun_marks(tank, dirs=None):
    """PNG bytes of the three gun marks of ``tank`` (a key of GUN_MARK_TANKS) drawn from the client's model, or None."""
    seq_path = GUN_MARK_TANKS.get(tank)
    if not seq_path:
        return None
    dirs = dirs if dirs is not None else game_dirs()
    first = _read_particles([seq_path], dirs)
    if seq_path not in first:
        return None
    m = _MODEL_PATH.search(first[seq_path].decode("latin-1"))
    if not m:
        return None
    base = m.group(0)[:-len(".model")]
    files = _read_particles([base + ".visual_processed", base + ".primitives_processed"], dirs)
    vis, prim = files.get(base + ".visual_processed"), files.get(base + ".primitives_processed")
    if not vis or not prim:
        return None
    root = parse_packed_xml(vis)
    rset = _kids_of(root, "renderSet")
    geom = _kids_of(rset[0][1], "geometry") if rset else []
    mats = [_material_of(pg[1]) for pg in _kids_of(geom[0][1], "primitiveGroup")] if geom else []
    groups, idx, verts = parse_primitives(prim)
    textures = {}
    for path, raw in _read_particles(sorted(set(t for t, _c in mats if t)), dirs).items():
        textures[path] = decode_dds(raw)
    ys = [v[1] for v in verts]
    zs = [v[2] for v in verts]
    pad = 0.02
    z0, y1 = min(zs) - pad, max(ys) + pad
    W = int((max(zs) + pad - z0) * _GUN_SCALE) + 1
    H = int((y1 - (min(ys) - pad)) * _GUN_SCALE) + 1
    if W <= 0 or H <= 0 or W > 1200 or H > 600:
        return None
    # smooth vertex normals (the area weighted mean of the faces around a vertex), for a simple light on the relief
    nrm = [[0.0, 0.0, 0.0] for _v in verts]
    yl = _Yield()
    for gi0, (si0, npr0, _sv0, _nv0) in enumerate(groups):
        for t0 in range(npr0):
            yl.tick()
            ia, ib, ic = idx[si0 + 3 * t0], idx[si0 + 3 * t0 + 1], idx[si0 + 3 * t0 + 2]
            va, vb, vc = verts[ia], verts[ib], verts[ic]
            e1 = (vb[0] - va[0], vb[1] - va[1], vb[2] - va[2])
            e2 = (vc[0] - va[0], vc[1] - va[1], vc[2] - va[2])
            fx, fy, fz = e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]
            for k0 in (ia, ib, ic):
                nrm[k0][0] += fx
                nrm[k0][1] += fy
                nrm[k0][2] += fz
    for n0 in nrm:
        ln = (n0[0] * n0[0] + n0[1] * n0[1] + n0[2] * n0[2]) ** 0.5 or 1.0
        n0[0] /= ln
        n0[1] /= ln
        n0[2] /= ln
    colour = [None] * (W * H)              # (r, g, b, tint, light) of the nearest triangle
    depth = [1e9] * (W * H)
    for gi, (si, npr, _sv, _nv) in enumerate(groups):
        tex, tint = mats[gi] if gi < len(mats) else (None, [1.0, 1.0, 1.0, 1.0])
        tw, th, trgba = textures.get(tex, (0, 0, b""))
        for t in range(npr):
            pts = []
            tri = (idx[si + 3 * t], idx[si + 3 * t + 1], idx[si + 3 * t + 2])
            for k in tri:
                v = verts[k]
                pts.append(((v[2] - z0) * _GUN_SCALE, (y1 - v[1]) * _GUN_SCALE, v[0], v[3], v[4]))
            (ax, ay, ad, au, av), (bx, by, bd, bu, bv), (cx, cy, cd, cu, cv) = pts
            na, nb, nc = nrm[tri[0]], nrm[tri[1]], nrm[tri[2]]
            den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
            if abs(den) < 1e-9:
                continue
            for y in range(max(0, int(min(ay, by, cy))), min(H - 1, int(max(ay, by, cy)) + 1) + 1):
                yl.tick()
                for x in range(max(0, int(min(ax, bx, cx))), min(W - 1, int(max(ax, bx, cx)) + 1) + 1):
                    l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den
                    l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den
                    l3 = 1.0 - l1 - l2
                    if l1 < -0.001 or l2 < -0.001 or l3 < -0.001:
                        continue
                    d = l1 * ad + l2 * bd + l3 * cd
                    p = y * W + x
                    if d >= depth[p]:
                        continue
                    if tw:
                        u = (l1 * au + l2 * bu + l3 * cu) % 1.0
                        v = (l1 * av + l2 * bv + l3 * cv) % 1.0
                        o = (int(v * (th - 1)) * tw + int(u * (tw - 1))) * 4
                        r, gg, b, a = [_byte(c) for c in trgba[o:o + 4]]
                    else:
                        r = gg = b = a = 255
                    depth[p] = d
                    # light: from above, left and the viewer (the view runs along +x, the nearer side has the smaller x)
                    nx = l1 * na[0] + l2 * nb[0] + l3 * nc[0]
                    ny = l1 * na[1] + l2 * nb[1] + l3 * nc[1]
                    nz = l1 * na[2] + l2 * nb[2] + l3 * nc[2]
                    nl_ = (nx * nx + ny * ny + nz * nz) ** 0.5 or 1.0
                    lam = max(0.0, (-0.62 * nx + 0.62 * ny - 0.48 * nz) / nl_)
                    colour[p] = (r * tint[0] * a / 255.0, gg * tint[1] * a / 255.0, b * tint[2] * a / 255.0, tint, lam)
    out = bytearray(W * H * 4)
    for p in range(W * H):
        if p % 4096 == 0:
            yl.tick()
        c = colour[p]
        if c is None:
            continue
        r, gg, b, tint, lam = c
        o = p * 4
        # the body of the mark is lit (a dim metal in the tint colour, brighter where the surface faces the light); the glow texture
        # is added over it the way the game blends it additively
        body = 0.16 + 0.55 * lam
        glow = 1.05 + 0.6 * lam
        out[o] = int(min(255, tint[0] * 255 * body + r * glow))
        out[o + 1] = int(min(255, tint[1] * 255 * body + gg * glow))
        out[o + 2] = int(min(255, tint[2] * 255 * body + b * glow))
        out[o + 3] = 255
    cw, ch, crgba = crop_alpha(W, H, bytes(out))
    return fit_canvas(cw, ch, crgba)


def _read_gunmodel(rest, cache_root, dirs):
    """PNG bytes of gi/gunmodel/<tank>.png, or None; rendered once, then served from ``cache_root/gunmodel/<tank>.png``."""
    stem = rest.split("/")[-1]
    tank = stem[:-4] if stem.lower().endswith(".png") else stem
    if tank not in GUN_MARK_TANKS:
        return None
    cache = os.path.join(cache_root, "gunmodel2", tank + ".png")      # (gunmodel2: the first version drew 400 x 80 pictures)
    try:
        if os.path.isfile(cache) and os.path.getsize(cache) > 0:
            with open(cache, "rb") as fh:
                return fh.read()
    except Exception:
        pass
    try:
        png = render_gun_marks(tank, dirs if dirs is not None else game_dirs())
    except Exception:
        logs.exception("game_icons: gun marks of {0} not rendered", tank)
        return None
    if not png:
        return None
    try:
        folder = os.path.dirname(cache)
        if not os.path.isdir(folder):
            os.makedirs(folder)
        with open(cache, "wb") as fh:
            fh.write(png)
    except Exception:
        pass
    return png


def ensure_gunmodels(dest_dir, dirs=None):
    """Plain-browser report: write ``<dest_dir>/gunmodel_<tank>.png`` for every tank of GUN_MARK_TANKS; returns the tanks written."""
    done = []
    try:
        if not os.path.isdir(dest_dir):
            os.makedirs(dest_dir)
    except Exception:
        return done
    cache_root = os.path.join(dest_dir, "_cache")
    for tank in sorted(GUN_MARK_TANKS):
        out = os.path.join(dest_dir, "gunmodel2_%s.png" % tank)
        try:
            old = os.path.join(dest_dir, "gunmodel_%s.png" % tank)
            if os.path.isfile(old):
                os.remove(old)
        except Exception:
            pass
        try:
            if os.path.isfile(out) and os.path.getsize(out) > 0:
                done.append(tank)
                continue
            data = _read_gunmodel(tank, cache_root, dirs)
            if data:
                with open(out, "wb") as fh:
                    fh.write(data)
                done.append(tank)
        except Exception:
            logs.exception("game_icons: gun marks of {0} not written", tank)
    return done
