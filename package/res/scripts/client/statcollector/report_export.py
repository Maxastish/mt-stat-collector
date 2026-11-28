# -*- coding: utf-8 -*-
"""Assemble the dashboard and write it to ``data/report/``.

Layout (rebuilt in two stages so pressing F9 stays cheap, see write_report()):

    report/index.html            first-screen data only (battle index, aggregate,
                                 summary, ...) + the manifest of the lazy files;
                                 written in milliseconds, < 1 MB
    report/lazy/<YYYY-MM-DD>.js  full battle records of one calendar day (local
                                 time of this PC, the same key is written into
                                 every index entry as "day", so the page never
                                 has to compute a day itself); shared by every
                                 account - the index entry's "acc" says whose
    report/lazy/heat-<acc>-<geo>.js   the all-time heat map of one map geometry of ONE account
    report/lazy/players-<acc>.js      that account's players_seen + the cached stats of those players
    report/lazy/.manifest.json   what was generated (signature per file)

Accounts are never mixed (see accounts.py): the first screen carries the list of accounts, every index entry's
``acc`` and, per account, its own aggregate / summary / baseline (``byAccount``); the heavy per-account data (heat
maps, players) are separate lazy files, so the page loads only the account it shows.

``index.html`` is opened as ``file://`` so the page cannot ``fetch()`` the lazy
files; it adds ``<script src="lazy/....js?v=<sig>">`` tags and every file calls
``window.__lazy.<kind>(key, sig, generatedAt, payload)`` (see dashboard.html).
The signature of a file is a hash of its *inputs* (battle files' mtime/size,
heat-map files, players_seen.json + the player-cache directory), computed from a
handful of ``os.stat`` calls - a file is regenerated only when it changed, and
the signature in index.html tells the page which version it has to wait for.
The slow part (generating the lazy files) runs on a background thread in small
portions with sleeps in between, so the game thread is not starved of the GIL.
"""

import json
import os
import re
import threading
import time
import zlib

from statcollector import VERSION
from statcollector import accounts
from statcollector import battle_gate
from statcollector import cache
from statcollector import config
from statcollector import game_icons
from statcollector import logs
from statcollector import moe_snapshot
from statcollector import paths
from statcollector import missions
from statcollector import playtime
from statcollector import replay_finder
from statcollector import snapshot
from statcollector import storage

_PLACEHOLDER = "/*__STATCOLLECTOR_DATA__*/"
_write_lock = threading.Lock()

# bumped whenever the format/contents of a lazy file changes - part of every
# signature, so one bump regenerates everything once.
LAZY_FORMAT = 2   # 2: heat maps / players are per account (heat-<acc>-<geo>.js, players-<acc>.js)
LAZY_DIRNAME = "lazy"
_MANIFEST_NAME = ".manifest.json"

# Pacing of the background generator: after every ~_SLICE seconds of work it
# sleeps _REST seconds. A json/gzip call holds the GIL for its whole duration
# in Python 2, so the work is cut into small pieces (one battle record, a chunk
# of player-cache files, ...) and the game thread gets the GIL in between.
# Time-based on purpose: a fixed sleep per record would be rounded up to the
# ~15 ms Windows timer tick and dominate the run time.
_SLICE = 0.02
_REST = 0.015
_PLAYERS_CHUNK = 150

# No rebuild runs beside a battle (battle_gate.py has the measurements): one that is asked for meanwhile waits and starts this many
# seconds after the player is back in the garage, the lazy generator pauses between two small steps while a battle is on.
_BATTLE_END_DELAY = 20.0
_held = [False]             # a rebuild was asked for during a battle

_DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}\.js$")
_ACH_RE = re.compile(r'"achievements":(\[[^\]]*\])')
_SAFE_RE = re.compile(r"[^A-Za-z0-9_.-]")


# ---------------------------------------------------------------------------
# small helpers
# ---------------------------------------------------------------------------

def _text(x):
    if isinstance(x, bytes):
        return x.decode("utf-8", "replace")
    return u"{0}".format(x)


def _dumps(obj):
    """Compact JSON as *text* on both Python 2 and 3."""
    out = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    if isinstance(out, bytes):
        out = out.decode("utf-8")
    return out


def _js_safe(text):
    # U+2028/2029 are valid inside a JSON string but were line terminators in
    # JavaScript string literals before ES2019
    return text.replace(u"\u2028", u"\\u2028").replace(u"\u2029", u"\\u2029")


def _sig(parts):
    blob = u"|".join([_text(p) for p in parts] + [_text(LAZY_FORMAT)]).encode("utf-8")
    return "%08x" % (zlib.crc32(blob) & 0xffffffff)


def _stat_sig(path):
    """(mtime, size) of a file as a short text, or None."""
    try:
        st = os.stat(path)
        return u"{0}:{1}".format(int(st.st_mtime), st.st_size)
    except Exception:
        return None


def _day_key(ts):
    return time.strftime("%Y-%m-%d", time.localtime(ts))


def lazy_dir():
    return paths.sub("report", LAZY_DIRNAME)


def _write_atomic(path, data):
    tmp = path + ".tmp"
    with open(tmp, "wb") as fh:
        fh.write(data)
    if os.path.isfile(path):
        os.remove(path)
    os.rename(tmp, path)


# ---------------------------------------------------------------------------
# plan: what the report consists of (cheap - only os.stat calls)
# ---------------------------------------------------------------------------

def _make_plan():
    """Everything index.html needs plus the signature of every lazy file.
    Costs one index.json read and an ``os.stat`` per kept battle file."""
    idx = storage.read_index()
    keep = int(config.get("keep_full_battles_limit", 0) or 0)   # 0 = no limit (task J1)
    by_acc = {}
    for e in idx:
        if not e.get("pruned"):
            by_acc.setdefault(accounts.norm(e.get("acc")) or accounts.UNKNOWN, []).append(e)
    full_ids = set()
    for live in by_acc.values():   # the newest ``keep`` battles of EACH account have a full record (all when keep is 0)
        full_ids.update(id(e) for e in (live[-keep:] if keep > 0 else live))
    acc_list = accounts.account_list(idx)

    days = {}
    out_index = []
    base = paths.sub("battles")
    for e in idx:
        e2 = dict(e)
        e2["acc"] = accounts.norm(e.get("acc")) or accounts.UNKNOWN
        e2.pop("accName", None)   # names are in D.accounts; not repeated on every row
        if e2.get("pts") is None:   # Натиск rating points: the keys are in the report only for battles that have them
            e2.pop("pts", None)
            e2.pop("rating", None)
        if id(e) in full_ids and e.get("ts"):
            path = storage.battle_file(e.get("file") or e.get("id"), base)
            ss = _stat_sig(path) if path else None
            try:
                key = _day_key(e["ts"]) if ss else None
            except Exception:  # a nonsensical ts: such an entry just has no full record
                key = None
            if key:
                e2["day"] = key
                d = days.setdefault(key, {"items": [], "stats": []})
                d["items"].append((_text(e.get("id")), path))
                d["stats"].append(u"{0}:{1}".format(e.get("id"), ss))
        out_index.append(e2)
    for key, d in days.items():
        d["sig"] = _sig([key] + d["stats"])
        d["n"] = len(d["items"])
        del d["stats"]

    # per account: heat[acc][geo]. The account list = accounts with battles + the one logged in (it may have none yet)
    acc_ids = [a["id"] for a in acc_list]
    heat = {}
    for acc in acc_ids:
        hdir = paths.account_path(acc, "heatmaps")
        try:
            names = os.listdir(hdir)
        except Exception:
            names = []
        for fn in sorted(names):
            if not fn.endswith(".json.gz"):
                continue
            geo = fn[:-len(".json.gz")]
            path = os.path.join(hdir, fn)
            ss = _stat_sig(path)
            if ss:
                heat.setdefault(acc, {})[geo] = {
                    "f": "heat-" + _SAFE_RE.sub("_", acc) + "-" + _SAFE_RE.sub("_", geo) + ".js", "path": path,
                    "sig": _sig(["heat", acc, geo, ss])}

    stats_on = bool(config.get("kttc_enabled", True))
    cdir = paths.players_cache_dir()
    try:
        cnames = os.listdir(cdir) if stats_on else []
    except Exception:
        cnames = []
    # cache.write() replaces a file (remove + rename), which always bumps the
    # directory's own mtime - together with the entry count that is a one-stat
    # "did any cached player change" check instead of thousands of file stats.
    dir_ss = _stat_sig(cdir) or u""
    # the directory mtime has a coarse resolution on some file systems: a
    # change in the last couple of seconds could still be followed by another
    # one with the very same stamp, so such a signature is never reused
    dir_fresh = 0
    try:
        if stats_on and time.time() - os.stat(cdir).st_mtime < 3.0:
            dir_fresh = int(time.time() * 1000)
    except Exception:
        pass
    players = {}
    for acc in acc_ids:
        seen_ss = _stat_sig(storage._players_seen_file(acc)) or u""
        try:
            from statcollector import clan_elo
            clans_ss = _stat_sig(clan_elo.cache_file()) or u""
        except Exception:
            clans_ss = u""
        try:
            from statcollector import sprint_fame
            sprint_ss = _stat_sig(sprint_fame.cache_file()) or u""
        except Exception:
            sprint_ss = u""
        try:
            from statcollector import notice_tap
            notice_tap.ready()      # a file of an older parser is completed (and so changed) before its signature is taken
            notices_ss = _stat_sig(notice_tap.cache_file()) or u""
        except Exception:
            notices_ss = u""
        players[acc] = {"f": "players-" + _SAFE_RE.sub("_", acc) + ".js", "stats_on": stats_on, "acc": acc,
                        "sig": _sig(["players", acc, seen_ss, dir_ss.split(":")[0], len(cnames), int(stats_on),
                                     dir_fresh, clans_ss, sprint_ss, notices_ss])}

    return {"generatedAt": int(time.time()), "index": out_index, "days": days,
            "heat": heat, "players": players, "accounts": acc_list, "idx": idx}


# ---------------------------------------------------------------------------
# index.html
# ---------------------------------------------------------------------------

def build_data(plan=None):
    """The data block embedded in index.html: only what the first screen
    needs plus the manifest of the lazy files (never the battle records)."""
    plan = plan or _make_plan()
    man = _read_manifest()
    ach_meta = {}
    for key in plan["days"]:
        for k, v in ((man.get("days") or {}).get(key, {}).get("ach") or {}).items():
            e = ach_meta.setdefault(k, {})
            for f in ("icon", "name"):
                if v.get(f) and not e.get(f):
                    e[f] = v[f]
    lazy = {
        "dir": LAZY_DIRNAME,
        "days": dict((k, {"sig": d["sig"], "n": d["n"]}) for k, d in plan["days"].items()),
        # {acc: {geo: {f, sig}}} / {acc: {f, sig}} - one heat map per (account, map), one players file per account
        "heat": dict((a, dict((g, {"f": h["f"], "sig": h["sig"]}) for g, h in hs.items()))
                     for a, hs in plan["heat"].items()),
        "players": dict((a, {"f": p["f"], "sig": p["sig"]}) for a, p in plan["players"].items()),
    }
    accs = plan.get("accounts") or []
    by_account = {}
    for a in accs:
        aid = a["id"]
        by_account[aid] = {
            "aggregate": storage.read_aggregate(aid),
            "summary": _safe(lambda: snapshot.summary(aid, plan["idx"])),
            "baseline": _safe_none(lambda: snapshot.read_baseline(aid)),
        }
    return {
        "generatedAt": plan["generatedAt"],
        "version": VERSION,
        "index": plan["index"],
        # several accounts: [{id, name, hidden, battles, last}] (accounts with battles + the one logged in),
        # currentAccount = the one logged in when this report was built (null: unknown), defaultAccount = what to open
        # when the page has no other hint; byAccount[id] = {aggregate, summary, baseline} of that account only
        "accounts": accs,
        "currentAccount": _safe_none(accounts.current_id),
        "defaultAccount": _safe_none(lambda: accounts.default_id(plan["idx"])),
        "byAccount": by_account,
        "achievementsRu": _achievements_map(),
        "lazy": lazy,
        "achMeta": ach_meta,
        # real "отметка на орудии" (marks of excellence) percentage, captured
        # from the vehicle's own dossier in the garage - see moe_snapshot.py.
        # Garage-only data, only loosely time-correlated with any one battle
        # (timestamped independently whenever that tank was next selected).
        # _safe() isn't used here since it falls back to {} (a dict), but
        # this is a list - an empty dict would break the dashboard's .forEach.
        "moeSnapshots": _safe_list(moe_snapshot.read_snapshots),
        # task 14: {acc: {tank: {b: battles, d: damage dealt}}} over the whole life of the account (the garage's dossiers, moe_snapshot.py)
        "tankStats": _safe(moe_snapshot.read_all_account_stats),
        # T1: the client's running time with the mod, [[start, end, hangar_s, battle_s, account], ...] (playtime.py)
        "playtime": _safe_list(playtime.read),
        # the personal missions (ЛБЗ) per account id: {acc: {ts, quests: [...]}} (missions.py)
        "missions": _safe(missions.read_all),
        # the game's own replays (nothing is copied any more): replayFiles = {arenaUniqueID: file name} found by the
        # arenaUniqueID in each file's header (replay_finder), replaysDir = the folder they sit in. A browser cannot
        # start Explorer, so the plain page shows the path; in the game the button asks the mod to reveal the file.
        "replaysDir": _safe_str(lambda: replay_finder.replays_dir()),
        "replayFiles": _safe(replay_finder.scan),
    }


def _overall_from_entry(entry):
    if not entry:
        return None
    ov = entry.get("overall")
    if ov:
        ov = dict(ov)
        ov.setdefault("source", "cache")
        return ov
    return entry.get("kttcOverall")


def _account_overall(account_id):
    """The cached lifetime total if there is one, else the KTTC-sourced
    entry (windowed, see kttc_api.py's own docstring for why)."""
    return _overall_from_entry(cache.read(account_id))  # one disk read per account


def _compact_overall(ov):
    # exactly the fields the dashboard shows/uses (pl.stats of a roster row,
    # the Игроки table); nulls are dropped, they read as undefined in JS
    out = {}
    for k in ("battles", "winRate", "avgDamage", "wn8", "globalRating"):
        if ov.get(k) is not None:
            out[k] = ov[k]
    out["source"] = ov.get("source", "cache")
    return out


def _bundled_text(name):
    """Read a bundled asset. Prefer the generated ``assets`` module (works from
    inside a packed .mtmod, where the virtual filesystem may not expose data
    files); fall back to reading the file from disk (dev / .wotmod)."""
    try:
        from statcollector import assets
        val = {
            "dashboard.html": getattr(assets, "DASHBOARD_HTML", None),
            "achievements_ru.json": getattr(assets, "ACHIEVEMENTS_RU_JSON", None),
        }.get(name)
        if val:
            return val
    except Exception:
        pass
    blob = paths.read_bundled(name)
    if isinstance(blob, bytes):
        return blob.decode("utf-8")
    return blob


def _achievements_map():
    blob = _bundled_text("achievements_ru.json")
    if not blob:
        return {}
    try:
        return json.loads(blob)
    except Exception:
        return {}


def _safe(fn):
    try:
        return fn() or {}
    except Exception:
        logs.exception("report_export: {0} failed", getattr(fn, "__name__", fn))
        return {}


def _safe_list(fn):
    try:
        return fn() or []
    except Exception:
        logs.exception("report_export: {0} failed", getattr(fn, "__name__", fn))
        return []


def _safe_none(fn):
    try:
        return fn()
    except Exception:
        logs.exception("report_export: {0} failed", getattr(fn, "__name__", fn))
        return None


def _safe_str(fn):
    try:
        return fn() or None
    except Exception:
        logs.exception("report_export: {0} failed", getattr(fn, "__name__", fn))
        return None


def _copy_game_icons():
    """Copy the game's stat icons beside index.html (see game_icons.py); the
    dashboard falls back to built-in glyphs for anything missing."""
    game_icons.ensure_icons(os.path.join(paths.report_dir(), "game_icons"), game_icons.game_dirs())


# ---------------------------------------------------------------------------
# manifest + lazy files
# ---------------------------------------------------------------------------

def _manifest_path():
    return os.path.join(lazy_dir(), _MANIFEST_NAME)


def _read_manifest():
    try:
        p = _manifest_path()
        if os.path.isfile(p):
            with open(p, "rb") as fh:
                m = json.loads(fh.read().decode("utf-8"))
            if isinstance(m, dict) and m.get("fmt") == LAZY_FORMAT:
                return m
    except Exception:
        logs.exception("report_export: manifest unreadable, regenerating lazy files")
    return {"fmt": LAZY_FORMAT, "days": {}, "heat": {}, "players": {}}


def _write_manifest(man):
    try:
        _write_atomic(_manifest_path(), _dumps(man).encode("utf-8"))
    except Exception:
        logs.exception("report_export: manifest write failed")


def _read_raw_battle(path):
    """The stored record as JSON *text* without decoding it into objects
    (read + gunzip is ~15x cheaper than loads + dumps and holds the GIL far
    shorter). None when unreadable. A truncated gzip fails its CRC here."""
    try:
        if path.endswith(".gz"):
            import gzip
            fh = gzip.open(path, "rb")
            try:
                raw = fh.read().decode("utf-8")
            finally:
                fh.close()
        else:  # legacy plain-json twin: normalise through the parser
            rec = storage._read_battle_file(path)
            raw = _dumps(rec) if rec else None
        if raw and raw.lstrip()[:1] == u"{":
            return raw
    except Exception:
        logs.exception("report_export: unreadable battle file {0}", path)
    return None


def _collect_achievements(raw, ach):
    """id -> {icon, name} out of the "achievements" arrays of one record's JSON
    text (personal + every roster row), so the Сводка tab can still find the
    icon of a medal that its aggregate lost track of - see dashboard achMeta()."""
    for m in _ACH_RE.finditer(raw):
        try:
            arr = json.loads(m.group(1))
        except Exception:
            continue
        for a in arr:
            if not isinstance(a, dict) or a.get("id") is None:
                continue
            e = None
            for f in ("icon", "name"):
                if a.get(f):
                    if e is None:
                        e = ach.setdefault(_text(a["id"]), {})
                    if not e.get(f):
                        e[f] = a[f]


_slice_start = [0.0]


def _wait_out_battle(throttle):
    """The background generator does nothing while a battle is on: it waits here, between two small steps, until the player is back in
    the garage (a synchronous run - the game is closing, the dashboard was asked for - never waits)."""
    if not throttle or not battle_gate.in_battle():
        return
    logs.note("report_export: a battle is on, the lazy files wait for its end")
    while battle_gate.in_battle():
        time.sleep(0.5)
    _slice_start[0] = time.time()


def _pace(throttle):
    """Call between small steps of work; yields the GIL once a slice is used up."""
    if not throttle:
        return
    _wait_out_battle(throttle)
    now = time.time()
    if now - _slice_start[0] > _SLICE:
        time.sleep(_REST)
        _slice_start[0] = time.time()


def _build_day(key, sig, items, gen, throttle):
    parts = []
    ach = {}
    for bid, path in items:
        raw = _read_raw_battle(path)
        if raw is None:
            continue
        parts.append(_dumps(bid) + u":" + raw)
        _collect_achievements(raw, ach)
        _pace(throttle)
    text = u'window.__lazy&&window.__lazy.battles({0},{1},{2},{{{3}}});\n'.format(
        _dumps(key), _dumps(sig), gen, u",".join(parts))
    _write_atomic(os.path.join(lazy_dir(), key + ".js"), _js_safe(text).encode("utf-8"))
    return {"sig": sig, "gen": gen, "n": len(parts), "ach": ach}


def _build_heat(geo, h, gen, throttle, acc=None):
    import gzip
    fh = gzip.open(h["path"], "rb")
    try:
        raw = fh.read().decode("utf-8")
    finally:
        fh.close()
    if raw.lstrip()[:1] != u"{":
        raise ValueError("heatmap {0} is not a JSON object".format(geo))
    text = u'window.__lazy&&window.__lazy.heatmap({0},{1},{2},{3},{4});\n'.format(
        _dumps(geo), _dumps(h["sig"]), gen, raw, _dumps(acc))
    _write_atomic(os.path.join(lazy_dir(), h["f"]), _js_safe(text).encode("utf-8"))
    return {"sig": h["sig"], "gen": gen, "f": h["f"]}


# fn -> (mtime, size, compact overall or None); survives between rebuilds so a
# rebuild after one battle only re-reads the handful of changed cache files
_PC_MEMO = {}


def _build_player_cache(throttle):
    out = {}
    cdir = paths.players_cache_dir()
    try:
        names = os.listdir(cdir)
    except Exception:
        return out
    seen_names = set()
    n = 0
    for fn in names:
        if not fn.endswith(".json"):
            continue
        seen_names.add(fn)
        path = os.path.join(cdir, fn)
        try:
            st = os.stat(path)
        except Exception:
            continue
        stamp = (int(st.st_mtime), st.st_size)
        memo = _PC_MEMO.get(fn)
        if memo is not None and memo[0] == stamp:
            compact = memo[1]
        else:
            compact = None
            try:
                with open(path, "rb") as fh:
                    ov = _overall_from_entry(json.loads(fh.read().decode("utf-8")))
                if ov:
                    compact = _compact_overall(ov)
            except Exception:
                logs.exception("report_export: unreadable player cache {0}", fn)
            _PC_MEMO[fn] = (stamp, compact)
            n += 1
            if n % _PLAYERS_CHUNK == 0:
                _pace(throttle)
        if compact:
            out[fn[:-len(".json")]] = compact
    for fn in list(_PC_MEMO.keys()):
        if fn not in seen_names:
            del _PC_MEMO[fn]
    return out


def _clans_for(seen, acc):
    """The Elo cache of the clans (clan_elo.py) that stand in the Вылазка entries of this account's index: {tag: {id, esh10, rank, last,
    history}} - the Бои list adds the Elo of the two clans of a battle."""
    try:
        from statcollector import clan_elo
        tags = set()
        want = accounts.norm(acc) or accounts.UNKNOWN
        for e in storage.read_index():
            if (accounts.norm(e.get("acc")) or accounts.UNKNOWN) != want:
                continue
            c = (e.get("sk") or {}).get("c")
            if isinstance(c, list):
                tags.update(t for t in c if t)
        cache_ = clan_elo.read_cache()
        return dict((t, cache_[t]) for t in tags if t in cache_)
    except Exception:
        logs.exception("report_export: clans for the players file")
        return {}


def _sprint_for(acc):
    """The readings of the sprint tables (sprint_fame.py) for the clans that stand in this account's Вылазка battles and for the account itself:
    {event, stages, clans: {tag: {id, history}}, me: {name, clan, history}} - the Бои list adds the glory points of a battle (the change between
    the readings around it) - and, under ``notices``, the notices of the game's notification centre about the Спринт battles (notice_tap.py):
    the points of a battle as the game itself reports them. {} when there is neither."""
    out = {}
    try:
        from statcollector import sprint_fame
        tags = set()
        want = accounts.norm(acc) or accounts.UNKNOWN
        for e in storage.read_index():
            if (accounts.norm(e.get("acc")) or accounts.UNKNOWN) != want:
                continue
            c = (e.get("sk") or {}).get("c")
            if isinstance(c, list):
                tags.update(t for t in c if t)
        out = dict(sprint_fame.export_for(want, tags) or {})
    except Exception:
        logs.exception("report_export: sprint fame for the players file")
        out = {}
    try:
        from statcollector import notice_tap
        notices = notice_tap.notices_for(acc)
        if notices:
            out["notices"] = notices
    except Exception:
        logs.exception("report_export: sprint notices for the players file")
    return out


def _build_players(p, gen, throttle):
    """players-<acc>.js: that account's players_seen + the cached stats of exactly those players (and the
    account's own id) - the cache itself is shared by every account, but each file carries only what its page needs."""
    acc = p.get("acc")
    seen = storage.read_players_seen(acc)
    pcache = _build_player_cache(throttle) if p.get("stats_on") else {}
    pcache = dict((k, v) for k, v in pcache.items() if k in seen or k == acc)
    _pace(throttle)
    clans = _clans_for(seen, acc)
    sprint = _sprint_for(acc)
    text = u'window.__lazy&&window.__lazy.players({0},{1},{{"seen":{2},"cache":{3},"clans":{4},"sprint":{6}}},{5});\n'.format(
        _dumps(p["sig"]), gen, _dumps(seen), _dumps(pcache), _dumps(clans), _dumps(acc), _dumps(sprint))
    _write_atomic(os.path.join(lazy_dir(), p["f"]), _js_safe(text).encode("utf-8"))
    return {"sig": p["sig"], "gen": gen, "f": p["f"]}


_gen_lock = threading.Lock()
_state_lock = threading.Lock()
_pending_plan = [None]
_worker_alive = [False]


def _stale(entry, sig, path):
    return not entry or entry.get("sig") != sig or not os.path.isfile(path)


def _generate(plan, throttle):
    """Bring the lazy files in line with ``plan`` - newest battles first, only
    what changed. Returns the number of files written."""
    with _gen_lock:
        t0 = time.time()
        ldir = lazy_dir()
        try:
            _copy_game_icons()
        except Exception:
            logs.exception("report_export: copying game icons failed")
        man = _read_manifest()
        man_days = man.setdefault("days", {})
        man_heat = man.setdefault("heat", {})        # "<acc>/<geo>" -> entry
        man_players = man.setdefault("players", {})  # "<acc>" -> entry
        if not isinstance(man_players, dict) or "sig" in man_players:
            man_players = man["players"] = {}

        stale_days = [k for k in sorted(plan["days"], reverse=True)
                      if _stale(man_days.get(k), plan["days"][k]["sig"], os.path.join(ldir, k + ".js"))]
        # the logged-in / default account's files come first
        first = accounts.current_id() or (plan.get("accounts") or [{}])[0].get("id")
        acc_order = sorted(set(list(plan["heat"].keys()) + list(plan["players"].keys())),
                           key=lambda a: (a != first, a))
        stale_heat = [(a, g) for a in acc_order for g in sorted(plan["heat"].get(a) or {})
                      if _stale(man_heat.get(a + "/" + g), plan["heat"][a][g]["sig"],
                                os.path.join(ldir, plan["heat"][a][g]["f"]))]
        stale_players = [a for a in acc_order if a in plan["players"]
                         and _stale(man_players.get(a), plan["players"][a]["sig"],
                                    os.path.join(ldir, plan["players"][a]["f"]))]

        # the newest days first, then what the Maps/Players tabs need, then the
        # rest of the history
        tasks = [("day", k) for k in stale_days[:2]]
        tasks += [("heat", ag) for ag in stale_heat]
        tasks += [("players", a) for a in stale_players]
        tasks += [("day", k) for k in stale_days[2:]]

        written = 0
        last_manifest = time.time()
        for kind, key in tasks:
            _wait_out_battle(throttle)
            with _state_lock:
                if _pending_plan[0] is not None:
                    break  # a newer plan is waiting - restart from it
            gen = int(time.time())
            try:
                if kind == "day":
                    d = plan["days"][key]
                    man_days[key] = _build_day(key, d["sig"], d["items"], gen, throttle)
                elif kind == "heat":
                    a, g = key
                    man_heat[a + "/" + g] = _build_heat(g, plan["heat"][a][g], gen, throttle, a)
                else:
                    man_players[key] = _build_players(plan["players"][key], gen, throttle)
                written += 1
            except Exception:
                logs.exception("report_export: building lazy file {0}:{1} failed", kind, key)
            # the manifest only lets the next run skip files already built, so
            # a write every second is plenty (and once more at the end)
            if time.time() - last_manifest > 1.0:
                _write_manifest(man)
                last_manifest = time.time()
            _pace(throttle)
        if written:
            _write_manifest(man)

        # forget what no longer exists (battles pruned, heat map removed) -
        # but never on an empty index: index.json is rewritten with remove +
        # rename, so a read in that instant can come back empty, and that
        # must not wipe every lazy file that took a while to build
        if not plan["index"]:
            return written
        try:
            changed = False
            for k in list(man_days.keys()):
                if k not in plan["days"]:
                    del man_days[k]
                    changed = True
            wanted_heat = set(a + "/" + g for a, hs in plan["heat"].items() for g in hs)
            for g in list(man_heat.keys()):
                if g not in wanted_heat:
                    del man_heat[g]
                    changed = True
            for a in list(man_players.keys()):
                if a not in plan["players"]:
                    del man_players[a]
                    changed = True
            wanted = set([k + ".js" for k in plan["days"]] + [_MANIFEST_NAME] +
                         [h["f"] for hs in plan["heat"].values() for h in hs.values()] +
                         [p["f"] for p in plan["players"].values()])
            for fn in os.listdir(ldir):
                if fn in wanted:
                    continue
                if (_DAY_RE.match(fn) or fn.startswith("heat-") or fn.startswith("players") or fn.endswith(".tmp")):
                    os.remove(os.path.join(ldir, fn))
            if changed:
                _write_manifest(man)
        except Exception:
            logs.exception("report_export: lazy cleanup failed")
        if written:
            logs.note("report_export: {0} lazy file(s) written in {1}s", written, "%.2f" % (time.time() - t0))
        return written


def _worker_main():
    while True:
        with _state_lock:
            plan = _pending_plan[0]
            _pending_plan[0] = None
            if plan is None:
                _worker_alive[0] = False
                return
        try:
            _generate(plan, True)
        except Exception:
            logs.exception("report_export: lazy generation failed")


def _schedule_lazy(plan, background):
    if not background:
        _generate(plan, False)
        return
    with _state_lock:
        _pending_plan[0] = plan
        if _worker_alive[0]:
            return
        _worker_alive[0] = True
    t = threading.Thread(target=_worker_main, name="StatCollectorReportLazy")
    t.setDaemon(True)
    t.start()


def wait_lazy(timeout=60.0):
    """Block until the background generator is idle (tests / profiling)."""
    end = time.time() + timeout
    while time.time() < end:
        with _state_lock:
            idle = not _worker_alive[0] and _pending_plan[0] is None
        if idle:
            return True
        time.sleep(0.02)
    return False


# ---------------------------------------------------------------------------
# entry points
# ---------------------------------------------------------------------------

def write_report(background=True):
    """Render ``data/report/index.html`` and return its path (or None).

    Only the small first-screen file is written here (milliseconds), so the
    caller can open the browser right away; the lazy files are generated
    afterwards on a background thread (``background=False``: synchronously,
    for tests and the demo builder)."""
    with _write_lock:
        tpl = _bundled_text("dashboard.html")
        if not tpl:
            logs.error("report_export: dashboard.html not available")
            return None
        plan = _make_plan()
        data = build_data(plan)
        blob = _dumps(data)
        payload = u"window.__DATA__=" + _js_safe(blob) + u";"
        if _PLACEHOLDER in tpl:
            html = tpl.replace(_PLACEHOLDER, payload)
        else:
            html = tpl.replace("</head>", u"<script>{0}</script></head>".format(payload), 1)
        out = os.path.join(paths.report_dir(), "index.html")
        try:
            _write_atomic(out, html.encode("utf-8"))
            logs.note("report_export: wrote {0} ({1} battles in {2} day files)",
                      out, sum(d["n"] for d in plan["days"].values()), len(plan["days"]))
        except Exception:
            logs.exception("report_export: write failed")
            return None
    try:
        _schedule_lazy(plan, background)
    except Exception:
        logs.exception("report_export: scheduling lazy files failed")
    return out


_delayed = [None]


def write_report_delayed(seconds=12.0):
    """Rebuild the report ``seconds`` from now on a background thread; calls within that time collapse into one. The
    report file is what a browser opened outside the game shows, so it is brought up to date after every battle (a bit
    later, so it never competes with the results screen / the next load) and at game exit (flush_report).
    During a battle nothing is started: the rebuild waits for the end of the battle (_after_battle)."""
    try:
        old = _delayed[0]
        if old is not None:
            old.cancel()
            _delayed[0] = None
        if battle_gate.in_battle():
            _hold()
            return
        t = threading.Timer(seconds, _delayed_fire)
        t.setDaemon(True)
        _delayed[0] = t
        t.start()
    except Exception:
        logs.exception("report_export: could not schedule the report refresh")


def _hold():
    if not _held[0]:
        _held[0] = True
        logs.note("report_export: a battle is on, the report rebuild waits for its end")


def _delayed_fire():
    """The end of the timer: a battle that began meanwhile holds the rebuild back again."""
    _delayed[0] = None
    if battle_gate.in_battle():
        _hold()
        return
    write_report()


def _after_battle():
    """The player is out of the battle: the rebuild that was asked for during it starts a little later (the garage is loading)."""
    if _held[0]:
        _held[0] = False
        logs.note("report_export: the battle is over, the held-back report rebuild starts in {0} s", int(_BATTLE_END_DELAY))
        write_report_delayed(_BATTLE_END_DELAY)


battle_gate.on_leave(_after_battle)


def flush_report():
    """Synchronously bring the report up to date (game exit / logout): cancels a pending delayed rebuild and writes the
    first-screen file plus every stale lazy file before returning. Never raises."""
    t0 = time.time()
    try:
        old = _delayed[0]
        if old is not None:
            old.cancel()
            _delayed[0] = None
        _held[0] = False
        path = write_report(background=False)
        logs.note("report_export: report flushed at exit in {0}s ({1})", "%.2f" % (time.time() - t0), "ok" if path else "failed")
        return path
    except Exception:
        logs.exception("report_export: flush_report failed")
        return None


def write_report_async():
    """Regenerate the report on a background thread, without opening a browser
    or notifying - keeps an already-open dashboard tab current on a plain
    page reload (F5), without needing to press the hotkey first."""
    t = threading.Thread(target=write_report, name="StatCollectorAutoRefresh")
    t.setDaemon(True)
    t.start()
