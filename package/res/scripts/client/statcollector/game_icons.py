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
    return []


def read_icon(kind, rest, cache_root, dirs=None):
    """PNG bytes of one icon of the pack, or None. Cached under ``cache_root/<kind>/<rest>``."""
    if kind == "insignia":
        return _read_insignia(rest, cache_root, dirs)
    if kind == "minimap":
        return _read_minimap(rest, cache_root, dirs)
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
