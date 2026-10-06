# -*- coding: utf-8 -*-
"""Diagnostics for "not all battles are saved".

Nothing in here changes how a battle is stored. Two independent parts:

1. A tiny battle journal (data/battle_journal.json) and one INFO line per battle
   that started but never got a stored result, with the reason when it is known
   (left before the end, mod stopped / client closed mid-battle, the summary
   arrived but nothing was saved, last pull errorCode). The journal outlives the
   session on purpose: python.log is a rolling file and the in-memory capture is
   gone after a re-login, so "which battle started and never arrived" could not
   be answered afterwards (real data, 2026-09-30: two battles started, no result
   ever logged, and nothing left to tell why).

2. ``find_gaps`` - a pure function that compares index.json with the replay
   folders (our data/replays and the game's own replays/) and with the battle
   files on disk. A replay carries its battle's arenaUniqueID in its header, so
   a replay can be matched to a battle exactly instead of by file name.

Every public function here swallows its own errors: a diagnostic must never
break the mod.
"""

import io
import json
import os
import struct
import threading
import time

from statcollector import logs
from statcollector import paths

JOURNAL_NAME = "battle_journal.json"
_MAX_JOURNAL = 300
_REPORTED_KEEP_SECONDS = 14 * 24 * 3600
_STILL_MISSING_AFTER = 1200.0       # seconds after leaving the arena: one more look
_MAX_LINES = 25                     # per-candidate log lines per category
_MAX_REPLAYS_SCANNED = 800
_REPLAY_MAGIC = 0x11343212
_MAX_HEADER = 4 * 1024 * 1024

# constants.ARENA_PERIOD
_PERIOD_NAMES = {0: "IDLE", 1: "WAITING", 2: "PREBATTLE", 3: "BATTLE", 4: "AFTERBATTLE"}
_PERIOD_AFTERBATTLE = 4

_state = {}         # arenaUniqueID (str) -> journal entry of THIS process
_active = False


# ---------------------------------------------------------------------------
# pure helpers (selftested)
# ---------------------------------------------------------------------------

def _s(x):
    return None if x is None else str(x)


def parse_replay_header(blob):
    """First JSON block of a .mtreplay as a dict, or None. Layout (verified on
    real files): uint32 magic 0x11343212, uint32 block count, uint32 length of
    block 1, block 1 = JSON (arenaUniqueID, playerVehicle, mapName, dateTime,
    playerName, ...)."""
    try:
        if not blob or len(blob) < 12:
            return None
        magic, _blocks = struct.unpack("<II", blob[:8])
        if magic != _REPLAY_MAGIC:
            return None
        length = struct.unpack("<I", blob[8:12])[0]
        if length <= 0 or length > _MAX_HEADER or len(blob) < 12 + length:
            return None
        return json.loads(blob[12:12 + length].decode("utf-8"))
    except Exception:
        return None


def read_replay_header(path):
    try:
        fh = open(path, "rb")
        try:
            head = fh.read(12)
            if len(head) < 12:
                return None
            length = struct.unpack("<I", head[8:12])[0]
            if length <= 0 or length > _MAX_HEADER:
                return None
            return parse_replay_header(head + fh.read(length))
        finally:
            fh.close()
    except Exception:
        return None


def replay_info(name, folder, header):
    """One row for find_gaps from a replay file name + its parsed header."""
    h = header or {}
    return {"name": name, "folder": folder,
            "arena": _s(h.get("arenaUniqueID")),
            "vehicle": h.get("playerVehicle"), "map": h.get("mapName"),
            "time": h.get("dateTime"), "player": h.get("playerName")}


def find_gaps(index, replays, battle_file_ids=None):
    """Compare the index with the replays (and the battle files on disk).

    index           list of index entries (``id``, ``hasReplay``, ``ts``, ...)
    replays         list of ``replay_info`` rows; ``folder`` is "saved" (our
                    data/replays/<id>.mtreplay, where the file name IS the claimed
                    battle id) or "game" (the client's own replays folder)
    battle_file_ids ids that have a battle file on disk (or None = unknown)

    -> dict of lists:
      replay_without_entry   the replay's battle has no index entry (a battle we
                             have no record of; ``battle_file`` is True when the
                             record is on disk and only the index lost it)
      misfiled               a saved replay whose header says it belongs to another
                             battle (``owner_in_index``: that battle exists)
      unlinked               a game-folder replay of an indexed battle that has no
                             correct saved copy (candidate to attach)
      entries_without_replay indexed battles with no correctly filed replay (``misfiled_as``
                             names the saved file that actually holds it, else None = no
                             replay anywhere)
      flag_wrong             ``hasReplay`` set, but no saved file holds that battle
      battle_files_without_entry  ids on disk but missing from the index
      unreadable             replays whose header could not be read
    """
    ids = set(_s(e.get("id")) for e in index or [])
    files = set(_s(i) for i in battle_file_ids) if battle_file_ids is not None else None
    out = {"replay_without_entry": [], "misfiled": [], "unlinked": [],
           "entries_without_replay": [], "flag_wrong": [],
           "battle_files_without_entry": [], "unreadable": []}
    good_saved = set()
    good_game = {}
    for r in replays or []:
        arena = r.get("arena")
        if not arena:
            out["unreadable"].append(r)
            continue
        stem = r["name"][:-len(".mtreplay")] if r["name"].endswith(".mtreplay") else r["name"]
        if r.get("folder") == "saved":
            if stem == arena:
                good_saved.add(arena)
            else:
                out["misfiled"].append({"name": r["name"], "claimed": stem, "arena": arena,
                                        "owner_in_index": arena in ids,
                                        "vehicle": r.get("vehicle"), "map": r.get("map"),
                                        "time": r.get("time")})
        else:
            good_game.setdefault(arena, r)
        if arena not in ids:
            row = dict(r)
            row["battle_file"] = (arena in files) if files is not None else None
            out["replay_without_entry"].append(row)
    for arena, r in sorted(good_game.items()):
        if arena in ids and arena not in good_saved:
            out["unlinked"].append(r)
    misfiled_as = dict((m["arena"], m["name"]) for m in out["misfiled"])
    for e in index or []:
        i = _s(e.get("id"))
        if i not in good_saved and i not in good_game:
            out["entries_without_replay"].append({"id": i, "ts": e.get("ts"), "tank": e.get("tank"),
                                                  "map": e.get("map"), "hasReplay": bool(e.get("hasReplay")),
                                                  "misfiled_as": misfiled_as.get(i)})
        if e.get("hasReplay") and i not in good_saved:
            out["flag_wrong"].append(i)
    if files is not None:
        out["battle_files_without_entry"] = sorted(files - ids)
    return out


def reason_for(entry, session_ended=False):
    """Why a started battle has no stored result, from what the journal knows."""
    bits = []
    if entry.get("left") is None:
        if session_ended:
            bits.append("the mod stopped (game closed or crashed, or logout) while the battle was running")
        else:
            bits.append("still in the battle")
    else:
        p = entry.get("period")
        if p is not None and p < _PERIOD_AFTERBATTLE:
            bits.append("left before the battle ended (arena period {0})".format(_PERIOD_NAMES.get(p, p)))
        elif p is not None:
            bits.append("left after the battle ended, the results never arrived")
        else:
            bits.append("left the arena (period unknown)")
    if entry.get("summary"):
        bits.append("the service-channel summary DID arrive at {0} but nothing was saved".format(
            time.strftime("%H:%M:%S", time.localtime(entry["summary"]))))
    pull = entry.get("pull")
    if pull:
        bits.append("last active pull: errorCode={0} after {1} tries".format(pull[1], pull[0]))
    return "; ".join(bits)


def unresolved(journal, stored_ids):
    """Journal entries (uid -> entry) with no stored result: [(uid, entry)], oldest first."""
    stored = set(_s(i) for i in stored_ids)
    out = [(u, e) for u, e in (journal or {}).items() if _s(u) not in stored]
    out.sort(key=lambda p: p[1].get("start") or 0)
    return out


def trim_journal(journal, stored_ids, now, keep_reported=_REPORTED_KEEP_SECONDS, limit=_MAX_JOURNAL):
    """Drop stored battles, old already-reported ones, and the oldest beyond ``limit``."""
    stored = set(_s(i) for i in stored_ids)
    out = {}
    for u, e in (journal or {}).items():
        if _s(u) in stored:
            continue
        if e.get("reported") and now - (e.get("start") or 0) > keep_reported:
            continue
        out[u] = e
    if len(out) > limit:
        for u, _e in sorted(out.items(), key=lambda p: p[1].get("start") or 0)[:len(out) - limit]:
            out.pop(u, None)
    return out


# ---------------------------------------------------------------------------
# journal file
# ---------------------------------------------------------------------------

def _journal_path():
    return os.path.join(paths.data_dir(), JOURNAL_NAME)


def _load():
    try:
        p = _journal_path()
        if os.path.isfile(p):
            with io.open(p, "r", encoding="utf-8") as fh:
                d = json.load(fh)
            if isinstance(d, dict):
                d.setdefault("battles", {})
                d.setdefault("scanReported", [])
                return d
    except Exception:
        pass
    return {"v": 1, "battles": {}, "scanReported": []}


def _save(d):
    try:
        p = _journal_path()
        tmp = p + ".tmp"
        blob = json.dumps(d, ensure_ascii=False, separators=(",", ":"))
        if not isinstance(blob, bytes):
            blob = blob.encode("utf-8")
        with open(tmp, "wb") as fh:
            fh.write(blob)
        if os.path.isfile(p):
            os.remove(p)
        os.rename(tmp, p)
    except Exception:
        # never raise, never log an exception here: a locked file is the very
        # thing this module is about, not a reason to add noise
        pass


def _read_index_entries():
    """index.json as a list, or None when it cannot be read right now (locked while the
    main thread swaps it, see storage._write_json) - callers then say nothing rather
    than claim a battle is missing."""
    try:
        p = paths.index_file()
        for _ in range(3):
            if os.path.isfile(p):
                try:
                    with io.open(p, "r", encoding="utf-8") as fh:
                        idx = json.load(fh)
                    return idx if isinstance(idx, list) else None
                except Exception:
                    time.sleep(0.05)
            else:
                return []
    except Exception:
        pass
    return None


def _index_ids():
    idx = _read_index_entries()
    return None if idx is None else [_s(e.get("id")) for e in idx]


def _flush_state(d):
    for u, e in _state.items():
        d["battles"][u] = e
    return d


# ---------------------------------------------------------------------------
# hooks called from main.py (all guarded)
# ---------------------------------------------------------------------------

def on_battle_start(uid, cap=None):
    global _active
    try:
        _active = True
        uid = _s(uid)
        if not uid:
            return
        e = {"start": int(time.time()), "map": (cap or {}).get("geometry"),
             "left": None, "period": None, "summary": None, "pull": None, "reported": False}
        _state[uid] = e
        d = _load()
        d["battles"][uid] = e
        _save(d)
    except Exception:
        pass


def on_battle_left(uid):
    try:
        uid = _s(uid)
        e = _state.get(uid)
        if not e:
            return
        e["left"] = int(time.time())
        e["period"] = _arena_period()
        d = _load()
        d["battles"][uid] = e
        _save(d)
        ids = _index_ids()
        if ids is None or uid in ids:
            return  # the normal case: results were stored before the avatar left
        logs.note("missing: battle {0} ({1}) left the arena (period {2}) with no stored result yet - "
                  "waiting for a deferred delivery ({3})", uid, e.get("map"),
                  _PERIOD_NAMES.get(e["period"], e["period"]), reason_for(e))
        _schedule(_STILL_MISSING_AFTER, lambda: _check_later(uid))
    except Exception:
        pass


def note_summary(uid):
    try:
        e = _state.get(_s(uid))
        if e is not None:
            e["summary"] = int(time.time())
    except Exception:
        pass


def note_pull(uid, error_code):
    try:
        e = _state.get(_s(uid))
        if e is not None:
            tries = (e.get("pull") or [0, None])[0] + 1
            e["pull"] = [tries, error_code]
    except Exception:
        pass


def _check_later(uid):
    try:
        if not _active:
            return
        e = _state.get(uid)
        ids = _index_ids()
        if not e or ids is None or uid in ids:
            return
        logs.note("missing: battle {0} ({1}) STILL has no stored result {2} min after leaving the arena: {3}",
                  uid, e.get("map"), int((time.time() - (e.get("left") or time.time())) / 60),
                  reason_for(e))
    except Exception:
        pass


def on_shutdown():
    """The mod stops (game closed, logout/account switch, reload): every battle of this
    process that still has no stored result gets its line now, and stays in the
    journal for the next start to confirm."""
    global _active
    try:
        if not _active and not _state:
            return
        ids = _index_ids()
        if ids is None:
            return
        stored = set(ids)
        d = _load()
        d = _flush_state(d)
        n = 0
        for uid, e in unresolved(_state, stored):
            logs.note("missing: battle {0} ({1}, started {2}) has NO stored result at shutdown: {3}",
                      uid, e.get("map"), time.strftime("%H:%M:%S", time.localtime(e.get("start") or 0)),
                      reason_for(e, session_ended=True))
            e["reported"] = True
            d["battles"][uid] = e
            n += 1
        d["battles"] = trim_journal(d["battles"], stored, time.time())
        _save(d)
        _state.clear()
        _active = False
    except Exception:
        pass


def report_previous_sessions():
    """At start: battles journaled by an earlier session (or one that ended without a clean
    stop - crash) that are still not in the index. One INFO line each, once."""
    try:
        ids = _index_ids()
        if ids is None:
            return
        stored = set(ids)
        d = _load()
        changed = False
        for uid, e in unresolved(d["battles"], stored):
            if e.get("reported"):
                continue
            logs.note("missing: battle {0} ({1}, started {2}) has no stored result (an earlier session "
                      "ended without it): {3}", uid, e.get("map"),
                      time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(e.get("start") or 0)),
                      reason_for(e, session_ended=True))
            e["reported"] = True
            changed = True
        for uid, e in d["battles"].items():
            if e.get("reported") and _s(uid) in stored:
                logs.note("missing: battle {0} (reported missing earlier) is stored now", uid)
        trimmed = trim_journal(d["battles"], stored, time.time())
        if changed or len(trimmed) != len(d["battles"]):
            d["battles"] = trimmed
            _save(d)
    except Exception:
        pass


def _arena_period():
    try:
        import BigWorld
        return int(BigWorld.player().arena.period)
    except Exception:
        return None


def _schedule(delay, fn):
    try:
        import BigWorld
        BigWorld.callback(delay, fn)
    except Exception:
        pass


# ---------------------------------------------------------------------------
# folder scan (background thread; read-only)
# ---------------------------------------------------------------------------

def _list_replays(folder, tag):
    rows = []
    try:
        if not os.path.isdir(folder):
            return rows
        names = sorted(n for n in os.listdir(folder) if n.lower().endswith(".mtreplay"))
        for n in names[:_MAX_REPLAYS_SCANNED]:
            full = os.path.join(folder, n)
            try:
                if os.path.getsize(full) < 12:
                    continue  # temp.mtreplay of a battle in progress (0 bytes)
            except Exception:
                continue
            rows.append(replay_info(n, tag, read_replay_header(full)))
    except Exception:
        pass
    return rows


def _list_battle_ids():
    ids = []
    try:
        base = paths.sub("battles")
        for month in os.listdir(base):
            mdir = os.path.join(base, month)
            if os.path.isdir(mdir):
                for n in os.listdir(mdir):
                    if n.endswith(".json.gz"):
                        ids.append(n[:-8])
                    elif n.endswith(".json"):
                        ids.append(n[:-5])
    except Exception:
        pass
    return ids


def scan(index):
    """Read-only: the folders on disk -> find_gaps(). ``index`` is passed in (the caller
    read it) so a background thread never races the main thread's index writes."""
    rows = _list_replays(paths.sub("replays"), "saved")
    rows += _list_replays(os.path.join(paths.game_dir(), "replays"), "game")
    return find_gaps(index, rows, _list_battle_ids())


def _scan_and_log(index):
    try:
        gaps = scan(index)
        logs.note("missing: scan - {0} battles indexed; replays: {1} without a battle entry, {2} filed under "
                  "another battle's id, {3} game-folder replays not linked, {4} battles without a correct "
                  "replay ({5} flagged hasReplay wrongly); {6} battle files without an index entry",
                  len(index), len(gaps["replay_without_entry"]), len(gaps["misfiled"]), len(gaps["unlinked"]),
                  len(gaps["entries_without_replay"]), len(gaps["flag_wrong"]),
                  len(gaps["battle_files_without_entry"]))
        d = _load()
        seen = set(d.get("scanReported") or [])
        fresh = []
        for r in gaps["replay_without_entry"]:
            key = "r:" + (r.get("arena") or "")
            if key not in seen:
                fresh.append(key)
                if len(fresh) <= _MAX_LINES:
                    logs.note("missing: replay {0} ({1}, {2}, {3}) belongs to battle {4} which has no index "
                              "entry (battle file on disk: {5})", r.get("name"), r.get("folder"),
                              r.get("vehicle"), r.get("time"), r.get("arena"), r.get("battle_file"))
        for i in gaps["battle_files_without_entry"]:
            key = "b:" + i
            if key not in seen:
                fresh.append(key)
                if len(fresh) <= _MAX_LINES:
                    logs.note("missing: battle file {0} exists but the index has no entry for it", i)
        if fresh:
            d["scanReported"] = (list(seen) + fresh)[-500:]
            _save(d)
    except Exception:
        pass


def scan_in_background(index=None):
    """Called once at start: the scan runs on a daemon thread (header reads of a few hundred
    replays must not hitch the client)."""
    try:
        if index is None:
            index = _read_index_entries()
        if index is None:
            return
        t = threading.Thread(target=_scan_and_log, args=(index,), name="StatCollectorMissingScan")
        t.setDaemon(True)
        t.start()
    except Exception:
        pass
