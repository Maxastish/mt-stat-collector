# -*- coding: utf-8 -*-
"""Persistence: per-battle JSON files, a lightweight index, running aggregates
and the "players seen" table. All writes are atomic (temp file + rename).
"""

import gzip
import json
import os
import time

from statcollector import paths
from statcollector import logs


def _read_json_retry(path):
    """(ok, value): like _read_json, but tells "file absent / empty" (ok, None) from "could not read it" (not ok) and
    retries a few times - a transient sharing violation must never be mistaken for an empty index."""
    for attempt in range(8):
        try:
            if not os.path.isfile(path):
                return True, None
            with open(path, "rb") as fh:
                raw = fh.read()
        except Exception:
            time.sleep(0.25)
            continue
        try:
            return True, json.loads(raw.decode("utf-8"))
        except ValueError:
            # really damaged (not just busy): keep the bytes, carry on with an empty list - reindex_missing()
            # rebuilds the entries from the battle files
            try:
                with open(path + ".corrupt-" + time.strftime("%Y%m%d_%H%M%S"), "wb") as out:
                    out.write(raw)
            except Exception:
                pass
            logs.error("storage: {0} is not valid JSON - copy kept as .corrupt-*, rebuilding from the battle files", path)
            return True, None
    logs.error("storage: could not read {0} (gave up after retries)", path)
    return False, None


def _read_json(path, default):
    try:
        if os.path.isfile(path):
            with open(path, "rb") as fh:
                return json.loads(fh.read().decode("utf-8"))
    except Exception:
        logs.exception("storage: could not read {0}", path)
    return default


def _read_battle_file(path):
    """Read a per-battle record from ``<path>`` (gzipped) or its ``.json`` twin."""
    try:
        if os.path.isfile(path):
            fh = gzip.open(path, "rb")
            try:
                return json.loads(fh.read().decode("utf-8"))
            finally:
                fh.close()
        plain = path[:-3] if path.endswith(".gz") else path
        if os.path.isfile(plain):
            return _read_json(plain, None)
    except Exception:
        logs.exception("storage: could not read battle {0}", path)
    return None


def _write_battle_file(path, obj):
    """Gzip a per-battle record. ~80% smaller than plain JSON."""
    tmp = path + ".tmp"
    try:
        blob = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        fh = gzip.open(tmp, "wb")
        try:
            fh.write(blob)
        finally:
            fh.close()
        if os.path.isfile(path):
            os.remove(path)
        os.rename(tmp, path)
        return True
    except Exception:
        logs.exception("storage: could not write battle {0}", path)
        try:
            if os.path.isfile(tmp):
                os.remove(tmp)
        except Exception:
            pass
        return False


def _replace_file(tmp, path):
    """tmp -> path, also when ``path`` exists. Windows refuses to delete / rename a file another process has open for a
    moment (antivirus, the dashboard's browser, a backup): real log 2026-09-30, WindowsError 32 on ``os.remove`` of
    index.json - the battle file was written but its index entry never was (5 of 239 battles). So retry for ~2 s."""
    last = None
    for attempt in range(10):
        try:
            if os.path.isfile(path):
                os.remove(path)
            os.rename(tmp, path)
            return
        except Exception as exc:  # WindowsError 32 / 5: somebody holds the file for a moment
            last = exc
            time.sleep(0.2)
    raise last


def _write_json(path, obj):
    tmp = path + ".tmp"
    try:
        blob = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
        with open(tmp, "wb") as fh:
            fh.write(blob.encode("utf-8"))
        _replace_file(tmp, path)
        return True
    except Exception:
        logs.exception("storage: could not write {0}", path)
        try:
            if os.path.isfile(tmp):
                os.remove(tmp)
        except Exception:
            pass
        return False


# ---------------------------------------------------------------------------

def save_battle(record):
    """Persist a full battle record and update derived files."""
    bid = str(record.get("id") or int(time.time()))
    month = time.strftime("%Y-%m", time.localtime(record.get("startedAt", time.time())))
    rel = month + "/" + bid + ".json.gz"
    path = os.path.join(paths.battles_dir(month), bid + ".json.gz")
    if os.path.isfile(path):
        logs.note("storage: battle {0} already saved", bid)
        return path
    if not _write_battle_file(path, record):
        return None
    indexed = _append_index(record, rel)
    _update_aggregate(record)
    _update_players_seen(record)
    _update_heatmap(record)
    _prune_full_battles()
    logs.note("storage: saved battle {0} ({1}){2}", bid, record.get("map", {}).get("name"),
              "" if indexed else " - NOT in index.json yet (re-indexed at the next start)")
    return path


def _spawn_side(record):
    # a bare spawn-point NUMBER doesn't tell you which physical side of the
    # map it is - useful for spotting respawn imbalance in Comp7/Вылазка, but
    # only if it's legible at a glance. Reuses the same (u,v) normalization
    # as the heat-map grid (_cell), which is already oriented the same way
    # as the route map's left/top percentages, so "право"/"низ" here matches
    # what the user would see if they opened the route map for that battle.
    try:
        pos = (record.get("spawn") or {}).get("pos")
        bounds = (record.get("stream") or {}).get("mapBounds")
        if not pos or not bounds or len(pos) < 3:
            return None
        _, u, v = _cell(bounds, pos[0], pos[2])
        du, dv = u - 0.5, v - 0.5
        if abs(du) >= abs(dv):
            return u"право" if du > 0 else u"лево"
        return u"низ" if dv > 0 else u"верх"
    except Exception:
        return None


def _spawn_uv(record):
    # normalized (u, v) of our spawn on the map, same orientation as the route
    # map / minimap thumbnail (u: left->right, v: top->bottom) - lets the
    # dashboard put a dot where we usually spawn instead of a coarse side name.
    try:
        pos = (record.get("spawn") or {}).get("pos")
        bounds = (record.get("stream") or {}).get("mapBounds")
        if not pos or not bounds or len(pos) < 3:
            return None
        _, u, v = _cell(bounds, pos[0], pos[2])
        return [round(u, 3), round(v, 3)]
    except Exception:
        return None


def _index_entry(record, rel):
    e = _index_entry_base(record, rel)
    if record.get("partial"):
        e["partial"] = True  # saved from the service-channel summary only (damage etc. unknown)
        e["assist"] = None   # unknown, not 0 - the dashboard keeps it out of averages
    mb = record.get("markBefore")
    if isinstance(mb, dict):
        # gun-mark state read when the battle loaded (mark_state.py): the baseline for the list's before -> after
        # and the installed style (own gun-mark art); only the three fields the list needs
        e["markBefore"] = {"marks": mb.get("marks"), "pct": mb.get("pct"), "style": mb.get("style")}
    return e


def _index_entry_base(record, rel):
    p = record.get("personal", {})
    veh = p.get("vehicle", {})
    m = record.get("map", {})
    sp = record.get("spawn", {})
    return {
        "id": str(record.get("id")),
        "file": rel,
        "ts": record.get("startedAt"),
        "duration": record.get("duration"),
        "map": m.get("geometry"),
        "mapName": m.get("name"),
        "mode": m.get("mode"),
        "modeName": m.get("modeName"),
        "battleType": record.get("battleType"),
        "result": record.get("result"),
        "tier": veh.get("tier"),
        "tank": veh.get("name"),
        "tankName": veh.get("userName"),
        "class": veh.get("class"),
        "nation": veh.get("nation"),
        "dmg": p.get("damage"),
        "frags": p.get("frags"),
        "assist": (p.get("assistRadio", 0) or 0) + (p.get("assistTrack", 0) or 0) + (p.get("assistStun", 0) or 0),
        "blocked": p.get("blocked"),
        "xp": p.get("xp"),
        # "xp" already includes every multiplier (premium account, personal
        # reserves, first-victory-of-day, ...); "originalXP" is the game's
        # own pre-multiplier figure - exposing both lets the dashboard show
        # "чистый"/"грязный" XP side by side instead of just the bonused one.
        "xpClean": p.get("originalXP"),
        "credits": p.get("credits"),
        "bonds": p.get("bonds"),
        "wn8": p.get("wn8"),
        "survived": p.get("survived"),
        "mastery": p.get("markOfMastery"),
        "marksOnGun": p.get("marksOnGun"),
        "medals": len(p.get("achievements", []) or []),
        "spawnTeam": sp.get("team"),
        "spawnPoint": sp.get("point"),
        "spawnSide": _spawn_side(record),
        "spawnUV": _spawn_uv(record),
        # raw Lesta peripheryID (realm/server) - no id->"EU1"-style name
        # mapping exists yet (see openPlayer()'s "Сервера" section in
        # dashboard.html, which already punted on this same question for
        # other players), so this stays a bare number until one's confirmed.
        "server": record.get("peripheryID"),
    }


def _append_index(record, rel):
    """True when index.json now lists the battle. On a failed read / write the index is left as it was (never replaced
    by a one-entry list) and reindex_missing() adds the battle from its file at the next start."""
    path = paths.index_file()
    ok, idx = _read_json_retry(path)
    if not ok:
        logs.error("storage: index.json unreadable - battle {0} stays unindexed until the next start", record.get("id"))
        return False
    if not isinstance(idx, list):
        idx = []
    bid = str(record.get("id"))
    idx = [e for e in idx if str(e.get("id")) != bid]
    idx.append(_index_entry(record, rel))
    idx.sort(key=lambda e: e.get("ts") or 0)
    if not _write_json(path, idx):
        logs.error("storage: index.json not written - battle {0} stays unindexed until the next start", bid)
        return False
    return True


def reindex_missing():
    """Add every battle file on disk that index.json does not list (an index write that failed, or a crash between the
    two writes). Cheap when nothing is missing: one directory listing. Returns how many entries were added."""
    try:
        base = paths.sub("battles")
        known = set(str(e.get("id")) for e in read_index())
        found = []
        for month in sorted(os.listdir(base)):
            mdir = os.path.join(base, month)
            if not os.path.isdir(mdir):
                continue
            for fn in os.listdir(mdir):
                if fn.endswith(".json.gz") and not fn.startswith("_"):
                    bid = fn[:-len(".json.gz")]
                    if bid not in known:
                        found.append((month + "/" + fn, bid))
        added = 0
        for rel, bid in found:
            record = _read_battle_file(os.path.join(base, rel.replace("/", os.sep)))
            if not record:
                continue
            if _append_index(record, rel):
                added += 1
                logs.note("storage: re-indexed battle {0} from its file ({1})", bid, rel)
        return added
    except Exception:
        logs.exception("storage: reindex_missing failed")
        return 0


def read_index():
    idx = _read_json(paths.index_file(), [])
    return idx if isinstance(idx, list) else []


def mark_replay_saved(arena_id):
    """Flag an index entry as having a permanently-saved replay copy (see
    replay_actions.save_battle_replay) - lets the dashboard show a "смотреть
    реплей" link only for battles that actually have one."""
    path = paths.index_file()
    idx = _read_json(path, [])
    if not isinstance(idx, list):
        return False
    changed = False
    for e in idx:
        if str(e.get("id")) == str(arena_id):
            if not e.get("hasReplay"):
                e["hasReplay"] = True
                changed = True
            break
    if changed:
        _write_json(path, idx)
    return changed


def battle_file(rel, base=None):
    """Absolute path of the stored file for index entry ``file`` value ``rel``
    (the gzipped file or its plain ``.json`` twin), or ``None`` if neither is
    on disk (pruned / deleted). ``base`` = ``paths.sub("battles")`` when the
    caller looks up many files."""
    if not rel:
        return None
    if base is None:
        base = paths.sub("battles")
    cands = [rel, rel[:-3] if rel.endswith(".gz") else rel + ".gz"]
    for cand in cands:
        fp = os.path.join(base, cand.replace("/", os.sep))
        if os.path.isfile(fp):
            return fp
    return None


def read_battle(rel_or_id, idx=None):
    """``idx`` (an already-read index) saves re-reading index.json on every call
    when many battles are read in a loop."""
    if idx is None:
        idx = read_index()
    rel = None
    for e in idx:
        if e.get("file") == rel_or_id or str(e.get("id")) == str(rel_or_id):
            rel = e.get("file")
            break
    if not rel:
        return None
    path = os.path.join(paths.sub("battles"), rel.replace("/", os.sep))
    return _read_battle_file(path)


# ---------------------------------------------------------------------------

# bumped whenever a field is added to _blank_totals() that an existing
# aggregate.json on disk wouldn't have - forces one rebuild_all() replay
# (see maybe_rebuild()) so historical data picks up the new field instead of
# staying silently stuck at whatever count it had when the field was added.
AGGREGATE_SCHEMA_VERSION = 2


def _blank_aggregate():
    agg = _blank_totals()
    agg["byType"] = {}
    agg["schemaVersion"] = AGGREGATE_SCHEMA_VERSION
    return agg


def _blank_totals():
    return {
        "battles": 0, "wins": 0, "draws": 0, "survived": 0,
        "damageSum": 0, "xpSum": 0, "creditsSum": 0, "bondsSum": 0, "assistSum": 0, "blockedSum": 0,
        "wn8Sum": 0.0, "wn8Count": 0,
        "byMap": {}, "byTier": {}, "byClass": {}, "byMode": {}, "byBattleType": {},
        "medals": {}, "medalIcons": {}, "marksOfMastery": {"1": 0, "2": 0, "3": 0, "4": 0},
        "killedMeBy": {}, "iKilled": {},
        "firstBattleTs": None, "lastBattleTs": None,
    }


def _upgrade_totals(bucket):
    """Merge in any keys added to _blank_totals() since ``bucket`` was written
    to disk, so bumping e.g. ``agg["bondsSum"]`` on an older bucket never
    KeyErrors. Real bug (2026-09, confirmed from a real python.log): an
    un-upgraded aggregate.json threw here uncaught inside save_battle(),
    which silently aborted the players_seen/heatmap updates that come after
    it too - not just the aggregate - for every battle since v0.3.23 added
    "bondsSum". See rebuild_all() for the one-time recovery of what that
    dropped."""
    for k, v in _blank_totals().items():
        bucket.setdefault(k, v)
    return bucket


def _text_key(x):
    """Dict key as text, safe for non-ASCII on Python 2.7."""
    try:
        if isinstance(x, unicode):  # noqa: F821 (py2)
            return x
    except NameError:
        pass
    if isinstance(x, bytes):
        return x.decode("utf-8", "replace")
    return u"{0}".format(x)


def _bump(bucket, key, result, rec_personal):
    key = _text_key(key)
    b = bucket.setdefault(key, {"battles": 0, "wins": 0, "damage": 0, "wn8Sum": 0.0, "wn8Count": 0})
    b["battles"] += 1
    if result == "win":
        b["wins"] += 1
    b["damage"] += rec_personal.get("damage", 0) or 0
    w = rec_personal.get("wn8")
    if w is not None:
        b["wn8Sum"] += w
        b["wn8Count"] += 1


def _apply_to_totals(agg, record):
    """Bump one aggregate bucket (shape of ``_blank_totals()``) with ``record``.
    Called once for the blended top-level totals and once per battleType
    bucket, so e.g. random/clan/onslaught win rates and medal tables don't
    get mixed together in the dashboard's Сводка tab."""
    p = record.get("personal", {})
    veh = p.get("vehicle", {})
    result = record.get("result")

    agg["battles"] += 1
    if result == "win":
        agg["wins"] += 1
    elif result == "draw":
        agg["draws"] += 1
    if p.get("survived"):
        agg["survived"] += 1
    agg["damageSum"] += p.get("damage", 0) or 0
    agg["xpSum"] += p.get("xp", 0) or 0
    agg["creditsSum"] += p.get("credits", 0) or 0
    agg["bondsSum"] += p.get("bonds", 0) or 0
    agg["assistSum"] += (p.get("assistRadio", 0) or 0) + (p.get("assistTrack", 0) or 0) + (p.get("assistStun", 0) or 0)
    agg["blockedSum"] += p.get("blocked", 0) or 0
    if p.get("wn8") is not None:
        agg["wn8Sum"] += p["wn8"]
        agg["wn8Count"] += 1

    _bump(agg["byMap"], record.get("map", {}).get("geometry") or "?", result, p)
    _bump(agg["byTier"], veh.get("tier") or 0, result, p)
    _bump(agg["byClass"], veh.get("class") or "?", result, p)
    _bump(agg["byMode"], record.get("map", {}).get("mode") or "?", result, p)
    _bump(agg["byBattleType"], record.get("battleType") or "?", result, p)

    for a in p.get("achievements", []) or []:
        k = _text_key(a.get("id"))
        agg["medals"][k] = agg["medals"].get(k, 0) + 1
        if a.get("icon"):
            agg.setdefault("medalIcons", {})[k] = a.get("icon")
    mom = p.get("markOfMastery")
    if mom in (1, 2, 3, 4):
        agg["marksOfMastery"][str(mom)] = agg["marksOfMastery"].get(str(mom), 0) + 1

    killer = record.get("killedMeBy")
    if killer and killer.get("name"):
        agg["killedMeBy"][killer["name"]] = agg["killedMeBy"].get(killer["name"], 0) + 1
    for v in record.get("iKilled", []) or []:
        if v.get("name"):
            agg["iKilled"][v["name"]] = agg["iKilled"].get(v["name"], 0) + 1

    ts = record.get("startedAt")
    if ts:
        agg["firstBattleTs"] = min(agg["firstBattleTs"] or ts, ts)
        agg["lastBattleTs"] = max(agg["lastBattleTs"] or ts, ts)


def _update_aggregate(record):
    try:
        path = paths.aggregate_file()
        agg = _read_json(path, None) or _blank_aggregate()
        if "byType" not in agg:
            agg["byType"] = {}  # upgrade an aggregate.json saved before this field existed
        _upgrade_totals(agg)
        agg["schemaVersion"] = AGGREGATE_SCHEMA_VERSION

        _apply_to_totals(agg, record)

        btype = _text_key(record.get("battleType") or "?")
        bucket = _upgrade_totals(agg["byType"].setdefault(btype, _blank_totals()))
        _apply_to_totals(bucket, record)

        _write_json(path, agg)
    except Exception:
        logs.exception("storage: _update_aggregate")


def read_aggregate():
    return _read_json(paths.aggregate_file(), None) or _blank_aggregate()


def maybe_rebuild():
    """Call once at startup: if aggregate.json predates AGGREGATE_SCHEMA_VERSION,
    replay every battle still on disk (via index.json) to rebuild aggregate.json
    / players_seen.json / heatmaps from scratch. Cheap no-op once caught up -
    only actually walks the battle history the one time the version bumps."""
    agg = _read_json(paths.aggregate_file(), None)
    if agg is not None and agg.get("schemaVersion") == AGGREGATE_SCHEMA_VERSION:
        return
    idx = read_index()
    logs.note("storage: aggregate schema outdated (have {0}, need {1}) - "
              "rebuilding aggregate/players_seen/heatmaps from {2} battles",
              agg.get("schemaVersion") if agg else None, AGGREGATE_SCHEMA_VERSION, len(idx))
    rebuild_all(idx)


def rebuild_all(idx=None):
    """Full rebuild of aggregate.json / players_seen.json / heatmaps from every
    battle still on disk. Individual battle files + index.json are untouched -
    this only resets and replays the *derived* stores, so it's safe to run
    whenever those fall out of sync with the index (see maybe_rebuild())."""
    idx = read_index() if idx is None else idx
    _write_json(paths.aggregate_file(), _blank_aggregate())
    _write_json(_players_seen_file(), {})
    heatmaps_dir = paths.sub("heatmaps")
    for fn in os.listdir(heatmaps_dir):
        if fn.endswith(".json.gz"):
            try:
                os.remove(os.path.join(heatmaps_dir, fn))
            except Exception:
                logs.exception("storage: rebuild_all could not remove heatmap {0}", fn)

    n = 0
    for e in idx:
        record = read_battle(e.get("file") or e.get("id"), idx)
        if not record:
            continue
        _update_aggregate(record)
        _update_players_seen(record)
        _update_heatmap(record)
        n += 1
    logs.note("storage: rebuild_all replayed {0}/{1} battles", n, len(idx))
    return n


# ---------------------------------------------------------------------------

def _players_seen_file():
    return os.path.join(paths.data_dir(), "players_seen.json")


_OPPOSITE_RESULT = {"win": "lose", "lose": "win"}


def _combined_battle_type(record):
    # Mirrors dashboard.html's combinedType()/modeSuffixText() exactly - the
    # "Тип боя" filter on Бои/Сводка treats "Случайный бой (Штурм)" and
    # "Случайный бой (Встречный бой)" as distinct from plain "Случайный бой".
    # Real bug (2026-09, "фильтр по типу боя в игроках применяется немного не
    # так"): players_seen's own "types" bucket used the bare battleType with
    # no gameplay-submode suffix, so the Игроки tab's "Тип боя" chips (built
    # from this same bucket) couldn't tell those apart - picking "Штурм"
    # there silently also matched players only ever met in a plain standard
    # battle or an Encounter, since all three collapsed into one "Случайный
    # бой" bucket. Must stay byte-for-byte in sync with the JS version.
    bt = record.get("battleType") or u""
    m = record.get("map") or {}
    mode = m.get("mode")
    if mode in ("domination", "assault"):
        suffix = m.get("modeName") or mode
        if bt:
            return u"{0} ({1})".format(bt, suffix)
        return bt
    return bt


def _blank_seen_entry(name):
    return {"name": name, "clan": u"", "met": 0, "ally": 0, "enemy": 0, "lastTs": 0,
            "tanks": {}, "maps": {}, "nations": {}, "classes": {}, "servers": {},
            "types": {}, "wins": 0, "losses": 0, "draws": 0}


def _bump_dict(d, key):
    if key:
        d[key] = d.get(key, 0) + 1


def _update_players_seen(record):
    path = _players_seen_file()
    seen = _read_json(path, {})
    if not isinstance(seen, dict):
        seen = {}
    my_id = str(record.get("personal", {}).get("accountId") or "")
    ts = record.get("startedAt") or int(time.time())
    result = record.get("result")
    m = record.get("map") or {}
    map_name = m.get("name") or m.get("geometry")
    # peripheryID (which Lesta server/realm this battle was on) - everyone
    # in the same battle is necessarily on the same server as us, so one
    # value per battle covers every encountered player at once. Best-effort
    # (see results._periphery_id()); may be None on older records or if the
    # API isn't available, in which case we just don't add a server count.
    periphery = record.get("peripheryID")
    for team_key, team in (record.get("teams") or {}).items():
        for pl in team.get("players", []) or []:
            aid = str(pl.get("accountId") or "")
            if not aid or aid == my_id:
                continue
            # prefer the real account name over whatever the anonymizer
            # showed in that specific battle - players_seen is a "who have
            # I met" tracker, and an anonymized in-battle nickname defeats
            # that purpose. Falls back to the in-battle name when a real
            # one isn't available (not anonymized, or realName unresolved).
            display_name = pl.get("realName") or pl.get("name")
            e = seen.setdefault(aid, _blank_seen_entry(display_name))
            for k, v in _blank_seen_entry(None).items():
                e.setdefault(k, v)  # upgrade an entry saved before these fields existed
            e["name"] = display_name or e.get("name")
            # clan tags change (people join/leave), so keep the most recently
            # seen one, same "don't let a blank erase a known value" rule as
            # name above - the alternative (always overwrite) would flash the
            # tag blank between battles for players outside a clan whose
            # earlier games happened to be captured before this field existed.
            e["clan"] = pl.get("clan") or e.get("clan")
            e["met"] += 1
            is_ally = str(record.get("myTeam")) == str(team_key)
            if is_ally:
                e["ally"] += 1
            else:
                e["enemy"] += 1
            e["lastTs"] = max(e.get("lastTs", 0), ts)
            _bump_dict(e["tanks"], pl.get("vehicleName") or pl.get("vehicle"))
            _bump_dict(e["maps"], map_name)
            _bump_dict(e["nations"], pl.get("nation"))
            _bump_dict(e["classes"], pl.get("class"))
            _bump_dict(e["types"], _combined_battle_type(record))
            if periphery is not None:
                _bump_dict(e["servers"], str(periphery))
            # "result" is *my* battle's outcome. For an ally that's also their
            # outcome, but an enemy was on the other side of the same result -
            # if I won, the enemy's team lost, and vice versa. Bug report
            # (2026-09, real dashboard): enemies were showing the exact same
            # win rate as allies because this used to apply `result` to both
            # sides unconditionally.
            pl_result = result if is_ally else _OPPOSITE_RESULT.get(result, result)
            if pl_result == "win":
                e["wins"] += 1
            elif pl_result == "lose":
                e["losses"] += 1
            elif pl_result == "draw":
                e["draws"] += 1
    _write_json(path, seen)


def read_players_seen():
    seen = _read_json(_players_seen_file(), {})
    return seen if isinstance(seen, dict) else {}


# ---------------------------------------------------------------------------
# heat-maps: accumulate an occupancy grid per map geometry
# ---------------------------------------------------------------------------

_GRID = 64


def _heatmap_path(geometry):
    return os.path.join(paths.sub("heatmaps"), geometry + ".json.gz")


def _read_heatmap(geometry):
    path = _heatmap_path(geometry)
    try:
        if os.path.isfile(path):
            fh = gzip.open(path, "rb")
            try:
                return json.loads(fh.read().decode("utf-8"))
            finally:
                fh.close()
    except Exception:
        logs.exception("storage: read heatmap {0}", geometry)
    return None


def _blank_bucket():
    z = _GRID * _GRID
    return {"battles": 0, "route": [0] * z, "death": [0] * z, "kill": [0] * z,
            "ally": [0] * z, "enemySpot": [0] * z, "deathSpots": [], "killSpots": []}


def _blank_heatmap(geometry, bounds):
    hm = _blank_bucket()
    hm.update({"geometry": geometry, "bounds": bounds, "grid": _GRID, "byType": {}})
    return hm


def _cell(bounds, x, z):
    (minx, minz), (maxx, maxz) = bounds
    dx, dz = (maxx - minx) or 1.0, (maxz - minz) or 1.0
    u = min(0.999, max(0.0, (x - minx) / dx))
    v = min(0.999, max(0.0, (z - minz) / dz))
    return int(v * _GRID) * _GRID + int(u * _GRID), round(u, 4), round(v, 4)


def _accumulate_bucket(bucket, bounds, st, record):
    z = _GRID * _GRID
    for key in ("route", "death", "kill", "ally", "enemySpot"):
        if key not in bucket or len(bucket[key]) != z:
            bucket[key] = [0] * z  # upgrade a bucket saved before this field existed
    bucket.setdefault("deathSpots", [])
    bucket.setdefault("killSpots", [])
    bucket["battles"] += 1
    for pt in st.get("route") or []:
        if len(pt) < 3:
            continue
        idx, _, _ = _cell(bounds, pt[1], pt[2])
        bucket["route"][idx] += 1
    for pts in (st.get("allyRoutes") or {}).values():
        for pt in pts:
            if len(pt) < 3:
                continue
            idx, _, _ = _cell(bounds, pt[1], pt[2])
            bucket["ally"][idx] += 1
    for pts in (st.get("enemySpots") or {}).values():
        for pt in pts:
            if len(pt) < 3:
                continue
            idx, _, _ = _cell(bounds, pt[1], pt[2])
            bucket["enemySpot"][idx] += 1
    for k in st.get("kills") or []:
        if k.get("iDied") and k.get("victimPos"):
            idx, u, v = _cell(bounds, k["victimPos"][0], k["victimPos"][1])
            bucket["death"][idx] += 1
            nm = _killer_name(record, k.get("attackerAcc"))
            bucket["deathSpots"] = (bucket["deathSpots"] + [[u, v, nm]])[-200:]
        elif k.get("mine") and k.get("victimPos"):
            idx, u, v = _cell(bounds, k["victimPos"][0], k["victimPos"][1])
            bucket["kill"][idx] += 1
            bucket["killSpots"] = (bucket["killSpots"] + [[u, v]])[-200:]


def _update_heatmap(record):
    try:
        st = record.get("stream") or {}
        bounds = st.get("mapBounds")
        geom = (record.get("map") or {}).get("geometry")
        if not geom or not bounds:
            return
        hm = _read_heatmap(geom) or _blank_heatmap(geom, bounds)
        if "byType" not in hm:
            hm["byType"] = {}  # upgrade a heatmap.json saved before the per-mode split existed
        hm["bounds"] = bounds
        # top-level grids stay a blend of every mode (existing behaviour/UI
        # default); byType additionally keeps the same grids split per
        # battleType, since blending e.g. Comp7 (7v7, small maps) with random
        # 15v15 battles on the same geometry mixes routes from very different
        # team sizes/spawn layouts - the Карты tab has a mode picker, so this
        # per-type split is what backs it.
        _accumulate_bucket(hm, bounds, st, record)
        btype = _text_key(record.get("battleType") or "?")
        bucket = hm["byType"].setdefault(btype, _blank_bucket())
        _accumulate_bucket(bucket, bounds, st, record)
        _write_gz(_heatmap_path(geom), hm)
    except Exception:
        logs.exception("storage: _update_heatmap")


def _killer_name(record, acc):
    if not acc:
        return None
    for team in (record.get("teams") or {}).values():
        for pl in team.get("players", []) or []:
            if str(pl.get("accountId")) == str(acc):
                return pl.get("name")
    km = record.get("killedMeBy") or {}
    return km.get("name")


def _write_gz(path, obj):
    tmp = path + ".tmp"
    try:
        blob = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        fh = gzip.open(tmp, "wb")
        try:
            fh.write(blob)
        finally:
            fh.close()
        if os.path.isfile(path):
            os.remove(path)
        os.rename(tmp, path)
    except Exception:
        logs.exception("storage: _write_gz {0}", path)


def read_heatmaps():
    out = {}
    d = paths.sub("heatmaps")
    try:
        for fn in os.listdir(d):
            if fn.endswith(".json.gz"):
                hm = _read_heatmap(fn[:-len(".json.gz")])
                if hm:
                    out[hm.get("geometry") or fn] = hm
    except Exception:
        logs.exception("storage: read_heatmaps")
    return out


# ---------------------------------------------------------------------------

def _prune_full_battles():
    from statcollector import config
    keep = int(config.get("keep_full_battles", 300) or 300)
    idx = read_index()
    live = [e for e in idx if not e.get("pruned")]
    if len(live) <= keep:
        return
    stale = live[:len(live) - keep]
    base = paths.sub("battles")
    for e in stale:
        rel = e.get("file")
        if not rel:
            continue
        for cand in (rel, rel[:-3] if rel.endswith(".gz") else rel + ".gz"):
            try:
                fp = os.path.join(base, cand.replace("/", os.sep))
                if os.path.isfile(fp):
                    os.remove(fp)
            except Exception:
                logs.exception("storage: prune failed for {0}", cand)
    # index keeps its lightweight entries; just mark them pruned
    for e in stale:
        e["pruned"] = True
    _write_json(paths.index_file(), idx)
