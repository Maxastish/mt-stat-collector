# -*- coding: utf-8 -*-
"""Persistence: per-battle JSON files, a lightweight index, running aggregates
and the "players seen" table. All writes are atomic (temp file + rename).
"""

import gzip
import json
import os
import time

from statcollector import accounts
from statcollector import collect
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

def _stamp_owner(record):
    """Make sure the record says whose battle it is: ``acc`` (text id) + ``accName`` (the owner's display name,
    ``realName or name``). The owner is the record's own (``acc`` / ``personal.accountId``, which results.parse took from
    the battle's own capture, not from whoever is logged in now); only a record with neither gets the logged-in account
    (``accGuess``), and as the very last resort the ``unknown`` bucket - never 0 / None. Returns the id."""
    owner = accounts.record_owner(record)
    if not owner:
        owner = accounts.current_id() or accounts.default_id() or accounts.UNKNOWN
        record["accGuess"] = True
    record["acc"] = owner
    if not record.get("accName"):
        nm = accounts.owner_name(record, owner) or accounts.known_name(owner)
        if nm:
            record["accName"] = nm
    return owner


def save_battle(record):
    """Persist a full battle record and update derived files (of the owner's account only)."""
    acc = _stamp_owner(record)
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
    _update_aggregate(record, acc)
    if collect.enabled("players_seen"):
        _update_players_seen(record, acc)
    if collect.enabled("heatmaps"):
        _update_heatmap(record, acc)
    accounts.note_battle(acc, record.get("accName"), partial=bool(record.get("partial")))
    try:
        if (record.get("map") or {}).get("mode") == _SKIRMISH_MODE:
            from statcollector import clan_elo
            clan_elo.after_battle(clan_elo.tags_of_record(record))     # Elo of both clans of a Вылазка battle: now and again in 10 minutes (the change of the battle)
    except Exception:
        logs.exception("storage: clan_elo.enqueue")
    try:
        if (record.get("map") or {}).get("mode") == _SKIRMISH_MODE:
            from statcollector import sprint_fame
            sides = (_skirmish_fields(record).get("sk") or {}).get("c") or [None, None]
            sprint_fame.after_battle(sides[0], sides[1], acc if acc != accounts.UNKNOWN else None)   # clan and personal glory points of a sprint: now and after the next turns of the portal
    except Exception:
        logs.exception("storage: sprint_fame.after_battle")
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


_SKIRMISH_MODE = "assault2"      # the gameplay of "Вылазка" (results._GAMEPLAY_RU)


def _skirmish_fields(record):
    """The sides of a Вылазка battle for the list: {"sk": {"c": [my clan tag, the other tag], "m": [account ids of my side], "e": [... of
    the other side]}} - the page takes the Elo of the clans and the WN8 of the players from these. {} for other modes."""
    try:
        if (record.get("map") or {}).get("mode") != _SKIRMISH_MODE:
            return {}
        my = str(record.get("myTeam"))
        tags = {}
        ids = {}
        for tk, team in (record.get("teams") or {}).items():
            side = "m" if str(tk) == my else "e"
            cnt = {}
            lst = []
            for pl in team.get("players") or []:
                if pl.get("accountId"):
                    lst.append(str(pl.get("accountId")))
                if pl.get("clan"):
                    cnt[pl["clan"]] = cnt.get(pl["clan"], 0) + 1
            ids[side] = lst
            tags[side] = sorted(cnt.items(), key=lambda kv: (-kv[1], kv[0]))[0][0] if cnt else None
        return {"sk": {"c": [tags.get("m"), tags.get("e")], "m": ids.get("m", []), "e": ids.get("e", [])}}
    except Exception:
        logs.exception("storage: _skirmish_fields")
        return {}


def skirmish_clan_tags():
    """Every clan tag that stands in the Вылазка entries of the index, the clans of the newest battles first (for the Elo worker at the
    start: the battles the user looks at first get their Elo first)."""
    out, seen = [], set()
    for e in sorted(read_index(), key=lambda x: -(x.get("ts") or 0)):
        c = (e.get("sk") or {}).get("c")
        if isinstance(c, list):
            for t in c:
                if t and t not in seen:
                    seen.add(t)
                    out.append(t)
    return out


def latest_skirmish_clan(max_age_days=14):
    """(account id, tag of my clan) of the newest Вылазка battle of the index that is not older than ``max_age_days``, or (None, None): the
    reading of the sprint tables at the start of the client (the state before the first battle of the session) is made for that clan."""
    try:
        now = time.time()
        for e in sorted(read_index(), key=lambda x: -(x.get("ts") or 0)):
            if e.get("mode") != _SKIRMISH_MODE:
                continue
            if now - (e.get("ts") or 0) > max_age_days * 86400:
                break
            c = (e.get("sk") or {}).get("c")
            if isinstance(c, list) and c and c[0]:
                acc = accounts.norm(e.get("acc"))
                return (acc if acc and acc != accounts.UNKNOWN else None), c[0]
    except Exception:
        logs.exception("storage: latest_skirmish_clan")
    return None, None


def backfill_skirmish():
    """The Вылазка entries that predate ``sk`` get it from their battle files. An entry whose file is gone or has no teams gets
    ``sk: None`` so it is not read again. Only that key is touched; the index is rewritten only when something was filled."""
    try:
        idx = read_index()
        todo = [e for e in idx if e.get("mode") == _SKIRMISH_MODE and "sk" not in e]
        if not todo:
            return 0
        base = paths.sub("battles")
        got = 0
        for e in todo:
            record = None
            fp = battle_file(e.get("file") or e.get("id"), base)
            if fp:
                record = _read_battle_file(fp)
            f = _skirmish_fields(record or {})
            e["sk"] = f.get("sk")
            if e["sk"]:
                got += 1
        ok, fresh = _read_json_retry(paths.index_file())
        if not ok or not isinstance(fresh, list):
            return 0
        by_id = dict((str(e.get("id")), e) for e in todo)
        for e in fresh:
            t = by_id.get(str(e.get("id")))
            if t is not None and "sk" not in e:
                e["sk"] = t["sk"]
        if _write_json(paths.index_file(), fresh):
            logs.note("storage: Vylazka sides backfilled for {0} of {1} battles", got, len(todo))
            return got
    except Exception:
        logs.exception("storage: backfill_skirmish failed")
    return 0


def _index_entry(record, rel):
    e = _index_entry_base(record, rel)
    e.update(_skirmish_fields(record))
    if record.get("partial"):
        e["partial"] = True  # saved from the service-channel summary only (the player left before the end)
        if record.get("partialLive"):
            e["partialLive"] = True  # ... but damage, shots, duration etc. come from the live record of the battle
        e["assist"] = None   # unknown, not 0 - the dashboard keeps it out of averages
    mb = record.get("markBefore")
    if isinstance(mb, dict):
        # gun-mark state read when the battle loaded (mark_state.py): the baseline for the list's before -> after
        # and the installed style (own gun-mark art); only the three fields the list needs
        e["markBefore"] = {"marks": mb.get("marks"), "pct": mb.get("pct"), "style": mb.get("style")}
    return e


_NATISK = u"Натиск"   # modeName of the comp7 queue (results._GAMEPLAY_RU)


def _comp7_fields(record):
    """(pts, rating) of a Натиск battle: the rating-points delta of the battle and the rating after it, or (None, None)
    when the record has no comp7 block (not a Натиск battle, or saved before the block was captured)."""
    c = (record.get("personal") or {}).get("comp7")
    if not isinstance(c, dict) or c.get("ratingDelta") is None:
        return None, None
    return c.get("ratingDelta"), c.get("rating")


_MISSION_FIELDS_VERSION = 2   # 1: spotted, assist, hits, places by experience and damage; 2: + places by frags and blocked damage,
                              #    classes of the destroyed vehicles, capture points, record names of the medals


def _killed_classes(record):
    """How many different vehicle classes are among the enemy vehicles the player destroyed (the missions "destroy vehicles of N
    different classes"). None when the record has no kill list or the list is shorter than the frags of the result (a live capture
    that missed kills would count too few classes)."""
    stream = record.get("stream") or {}
    kills = stream.get("kills")
    if not isinstance(kills, list):
        return None
    my_team = record.get("myTeam")
    classes = {}
    for tid, team in (record.get("teams") or {}).items():
        if my_team is not None and str(tid) == str(my_team):
            continue
        for pl in (team or {}).get("players") or []:
            if pl.get("class"):
                classes[str(pl.get("accountId"))] = pl.get("class")
    mine = [k for k in kills if isinstance(k, dict) and k.get("mine")]
    if len(mine) < ((record.get("personal") or {}).get("frags") or 0):
        return None
    seen = set()
    for k in mine:
        cls = classes.get(str(k.get("victimAcc")))
        if cls:
            seen.add(cls)
    return len(seen)


def _mission_fields(record):
    """The per-battle numbers the personal missions (ЛБЗ) count and the index did not carry: spotted, assist by radio / by tracks,
    hits, penetrations, my place in my team by experience / damage / frags / blocked damage (1 = the best; ties share the better
    place), how many classes of vehicles I destroyed, capture points, and the record names of the medals.
    ``mf`` = the version of this set; it also marks "looked" (an entry without the numbers - a summary-only battle - is not read
    again until the version grows)."""
    out = {"mf": _MISSION_FIELDS_VERSION}
    try:
        p = record.get("personal") or {}
        for key, name in (("spot", "spotted"), ("rad", "assistRadio"), ("trk", "assistTrack"), ("hits", "hits"), ("pens", "pens"),
                          ("tgt", "damagedTargets")):
            if p.get(name) is not None:
                out[key] = p.get(name)
        for key, name in (("cap", "capturePoints"), ("dcap", "droppedCapturePoints")):
            if p.get(name) is not None:
                out[key] = p.get(name)
        if isinstance(p.get("achievements"), list):
            # the icon is the record name of the medal ("shootToKill"); an empty list means "looked, no medals"
            out["ach"] = [a.get("icon") for a in p.get("achievements") if isinstance(a, dict) and a.get("icon")]
        kcls = _killed_classes(record)
        if kcls is not None:
            out["kcls"] = kcls
        acc = p.get("accountId")
        my_team = record.get("myTeam")
        team = (record.get("teams") or {}).get(str(my_team)) if my_team is not None else None
        players = (team or {}).get("players") or []
        me = None
        for pl in players:
            if acc is not None and str(pl.get("accountId")) == str(acc):
                me = pl
        if me is not None:
            for key, name in (("xpPos", "xp"), ("dmgPos", "damage"), ("fragsPos", "frags"), ("blockPos", "blocked")):
                mine = me.get(name)
                if mine is not None:
                    out[key] = 1 + sum(1 for pl in players if (pl.get(name) or 0) > mine)
    except Exception:
        logs.exception("storage: _mission_fields")
    return out


_ACTION_START = 40.0   # seconds of the arena clock before the tanks start (the "Вперёд" signal): measured, median 40.3


def _died_at(record):
    """Seconds from the start of the action to the death of the owner's tank, or None (survived / not known). The arena clock of
    deathAt includes the ~40 s countdown; the start is the first movement of the route when it is there."""
    try:
        p = record.get("personal") or {}
        acc = p.get("accountId")
        t = None
        for team in (record.get("teams") or {}).values():
            for pl in team.get("players", []) or []:
                if acc is not None and str(pl.get("accountId")) == str(acc) and pl.get("deathAt") is not None:
                    t = float(pl["deathAt"])
        if t is None:
            for k in (record.get("stream") or {}).get("kills") or []:
                if k.get("iDied") and k.get("t") is not None:
                    t = float(k["t"])
        if t is None or p.get("survived"):
            return None
        start = _ACTION_START
        route = (record.get("stream") or {}).get("route") or []
        if len(route) > 3:
            x0, z0 = route[0][1], route[0][2]
            for pt in route[1:]:
                if len(pt) >= 3 and abs(pt[1] - x0) + abs(pt[2] - z0) > 1.0:
                    if 30.0 <= pt[0] <= 60.0:
                        start = float(pt[0])
                    break
        return max(0, int(round(t - start)))
    except Exception:
        return None


def _index_entry_base(record, rel):
    p = record.get("personal", {})
    veh = p.get("vehicle", {})
    m = record.get("map", {})
    sp = record.get("spawn", {})
    out = {
        "id": str(record.get("id")),
        "acc": accounts.record_owner(record) or accounts.UNKNOWN,   # whose battle (text dbid)
        "accName": record.get("accName"),                           # the owner's display name when played
        "file": rel,
        "ts": record.get("startedAt"),
        "duration": record.get("duration"),
        "map": m.get("geometry"),
        "mapName": m.get("name"),
        "mode": m.get("mode"),
        "modeName": m.get("modeName"),
        "battleType": record.get("battleType"),
        "ver": record.get("gameVersion"),     # the game's version when it was played ("1.46.0.0"): statistics by patch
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
    pts, rating = _comp7_fields(record)
    if pts is not None:
        out["pts"] = pts          # Натиск rating points of the battle (+41 / -26) and the rating after it
        out["rating"] = rating
    elif out["modeName"] == _NATISK:
        out["pts"] = None         # "looked, there is none" - backfill_points() does not re-read this file at every start
    out.update(_mission_fields(record))
    bp = ((p.get("points") or {}).get("bp") or {}).get("diff")
    if bp is not None:
        out["bp"] = bp            # battle-pass points of the battle (11 for the battle + the daily task's), from the newer records only
    mine = (p.get("vehicles") or []) if isinstance(p.get("vehicles"), list) else []
    if len(mine) > 1:
        # a battle in which the owner played several tanks (Линия фронта): the headline numbers above are one tank's, this is
        # every tank of the battle in short (the dashboard counts them per tank once it knows the field)
        out["tanks"] = [{"tank": v.get("name"), "tankName": v.get("userName"), "class": v.get("class"), "tier": v.get("tier"),
                         "dmg": v.get("damage"), "frags": v.get("frags"), "xp": v.get("xp")} for v in mine]
        if p.get("lives"):
            out["lives"] = p.get("lives")
    died = _died_at(record)
    if died is not None:
        out["diedAt"] = died      # seconds from the start of the action to my death (the "price of death" block)
    if record.get("accGuess"):
        out["accGuess"] = True   # the owner was not in the record: the logged-in account was assumed
    if not out["accName"]:
        del out["accName"]
    return out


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
        backfill_points()   # older Натиск entries get their rating points (does not count as "added")
        backfill_died_at()  # older entries get the time of the owner's death
        backfill_mission_fields()   # ... and the numbers the personal missions count (spotted, hits, place by experience ...)
        backfill_skirmish()         # ... and the two sides of the Вылазка battles (clan tags, account ids)
        relabel_types()     # "Бой #100" -> the name learned later (results._BONUS_TYPE_RU)
        added = 0
        for rel, bid in found:
            record = _read_battle_file(os.path.join(base, rel.replace("/", os.sep)))
            if not record:
                continue
            _stamp_owner(record)   # in memory only: the entry gets the owner's acc / accName
            if _append_index(record, rel):
                added += 1
                logs.note("storage: re-indexed battle {0} from its file ({1})", bid, rel)
        return added
    except Exception:
        logs.exception("storage: reindex_missing failed")
        return 0


def relabel_types():
    """Index entries saved under the raw label "Бой #<bonusType>" get the real name once ``results._BONUS_TYPE_RU`` knows
    it (the label is only a display name; the entry's other fields are untouched). Returns the number of entries changed."""
    try:
        from statcollector import results
        names = results._BONUS_TYPE_RU
        pref = u"Бой #"
        idx = read_index()
        change = {}
        for e in idx:
            bt = e.get("battleType")
            if isinstance(bt, type(u"")) and bt.startswith(pref):
                try:
                    new = names.get(int(bt[len(pref):]))
                except ValueError:
                    new = None
                if new:
                    change[str(e.get("id"))] = new
            elif isinstance(bt, type(u"")) and bt in results._LABEL_RENAMES:
                change[str(e.get("id"))] = results._LABEL_RENAMES[bt]
        if not change:
            return 0
        ok, fresh = _read_json_retry(paths.index_file())
        if not ok or not isinstance(fresh, list):
            return 0
        n = 0
        for e in fresh:
            new = change.get(str(e.get("id")))
            old = e.get("battleType")
            if new and old != new and ((isinstance(old, type(u"")) and old.startswith(pref)) or old in results._LABEL_RENAMES):
                e["battleType"] = new
                n += 1
        if n and _write_json(paths.index_file(), fresh):
            logs.note("storage: {0} battle label(s) renamed from the raw 'Бой #N' form", n)
            return n
    except Exception:
        logs.exception("storage: relabel_types failed")
    return 0


def backfill_died_at():
    """Fill ``diedAt`` of the entries that predate it (the key is missing and the battle was lost with the tank): read from the
    battle file; an entry whose file is gone / has no death time gets ``diedAt: None`` (not read again). Returns the number filled."""
    try:
        idx = read_index()
        todo = [e for e in idx if "diedAt" not in e and e.get("survived") is False]
        if not todo:
            return 0
        base = paths.sub("battles")
        got = {}
        for e in todo:
            record = None
            fp = battle_file(e.get("file") or e.get("id"), base)
            if fp:
                record = _read_battle_file(fp)
            got[str(e.get("id"))] = _died_at(record or {})
        ok, fresh = _read_json_retry(paths.index_file())
        if not ok or not isinstance(fresh, list):
            return 0
        n = 0
        for e in fresh:
            k = str(e.get("id"))
            if k in got and "diedAt" not in e:
                if got[k] is not None:
                    e["diedAt"] = got[k]
                    n += 1
                else:
                    e["diedAt"] = None
        if _write_json(paths.index_file(), fresh):
            logs.note("storage: death time backfilled for {0} of {1} battles", n, len(todo))
            return n
    except Exception:
        logs.exception("storage: backfill_died_at failed")
    return 0


_MISSION_BACKFILL_SECONDS = 4.0   # one start reads battle files for this long at most (the rest follows at the next starts)


def backfill_mission_fields():
    """Fill the ``mf`` numbers (see _mission_fields) of the entries that predate them or carry an older version of the set,
    from the battle files, the newest battles first. One call works for _MISSION_BACKFILL_SECONDS at most (reading ~1000 files
    takes about 10 s, too long to hold the start of the game); what is left is done at the next starts. Returns how many."""
    try:
        idx = read_index()
        todo = [e for e in idx if (e.get("mf") or 0) < _MISSION_FIELDS_VERSION]
        if not todo:
            return 0
        todo.sort(key=lambda e: -(e.get("ts") or 0))
        base = paths.sub("battles")
        got = {}
        deadline = time.time() + _MISSION_BACKFILL_SECONDS
        for e in todo:
            if got and time.time() > deadline:
                break
            record = None
            fp = battle_file(e.get("file") or e.get("id"), base)
            if fp:
                record = _read_battle_file(fp)
            got[str(e.get("id"))] = _mission_fields(record) if record else {"mf": _MISSION_FIELDS_VERSION}
        ok, fresh = _read_json_retry(paths.index_file())
        if not ok or not isinstance(fresh, list):
            return 0
        n = 0
        for e in fresh:
            k = str(e.get("id"))
            if k in got and (e.get("mf") or 0) < _MISSION_FIELDS_VERSION:
                e.update(got[k])
                n += 1
        if n and _write_json(paths.index_file(), fresh):
            logs.note("storage: mission numbers backfilled for {0} battles, {1} still waiting", n, max(0, len(todo) - n))
            return n
    except Exception:
        logs.exception("storage: backfill_mission_fields failed")
    return 0


def backfill_points():
    """Fill ``pts`` / ``rating`` of the Натиск entries that predate the fields (the key is missing) from their battle
    files. Entries whose file has no comp7 block (saved before it was captured) or is gone get ``pts: None`` so they
    are not read again. Only those keys are touched; the index is rewritten only when something was filled. Returns the
    number of entries that got real points."""
    try:
        idx = read_index()
        todo = [e for e in idx if e.get("modeName") == _NATISK and "pts" not in e]
        if not todo:
            return 0
        base = paths.sub("battles")
        got = 0
        for e in todo:
            record = None
            fp = battle_file(e.get("file") or e.get("id"), base)
            if fp:
                record = _read_battle_file(fp)
            pts, rating = _comp7_fields(record or {})
            e["pts"] = pts
            if pts is not None:
                e["rating"] = rating
                got += 1
        # re-read right before the write: a battle saved meanwhile must not be lost; patch by id
        ok, fresh = _read_json_retry(paths.index_file())
        if not ok or not isinstance(fresh, list):
            return 0
        by_id = dict((str(e.get("id")), e) for e in todo)
        for e in fresh:
            t = by_id.get(str(e.get("id")))
            if t is not None and "pts" not in e:
                e["pts"] = t["pts"]
                if "rating" in t:
                    e["rating"] = t["rating"]
        if _write_json(paths.index_file(), fresh):
            logs.note("storage: Natisk points backfilled for {0} of {1} battles", got, len(todo))
            return got
    except Exception:
        logs.exception("storage: backfill_points failed")
    return 0


def read_index():
    idx = _read_json(paths.index_file(), [])
    return idx if isinstance(idx, list) else []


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
# (3 = the aggregate lives per account: data/accounts/<acc>/aggregate.json; same totals shape as 2)
AGGREGATE_SCHEMA_VERSION = 4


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


def _acc_arg(acc):
    """``acc`` as a text id; None -> the default account (logged in, else the owner of the newest battle); None when
    there is no account at all."""
    return accounts.norm(acc) or accounts.default_id()


def _update_aggregate(record, acc=None):
    try:
        acc = accounts.norm(acc) or accounts.record_owner(record) or accounts.UNKNOWN
        path = paths.aggregate_file(acc)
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


def read_aggregate(acc=None):
    """The running totals of ONE account (default: the logged-in / newest one); blank when it has none."""
    acc = _acc_arg(acc)
    if not acc:
        return _blank_aggregate()
    return _read_json(paths.account_path(acc, "aggregate.json"), None) or _blank_aggregate()


def account_ids():
    """Ids of the accounts that have a folder under data/accounts/ (sorted)."""
    try:
        base = os.path.join(paths.data_dir(), "accounts")
        return sorted(d for d in os.listdir(base) if os.path.isdir(os.path.join(base, d)))
    except Exception:
        return []


def maybe_rebuild():
    """Call once at startup. 1) Data written before accounts existed (one aggregate / players_seen / heat map /
    baseline for everybody, index entries without ``acc``) is split per account (migrate_accounts.py - idempotent,
    backs up first, a no-op on an empty or already migrated data folder). 2) If an account's aggregate predates
    AGGREGATE_SCHEMA_VERSION or is missing while the index lists its battles, replay every battle still on disk to
    rebuild the derived stores from scratch. Cheap no-op once caught up."""
    try:
        from statcollector import migrate_accounts
        migrate_accounts.run()
    except Exception:
        logs.exception("storage: accounts migration failed")
    idx = read_index()
    have = set(accounts.norm(e.get("acc")) or accounts.UNKNOWN for e in idx)
    stale = []
    for acc in sorted(have):
        agg = _read_json(paths.account_path(acc, "aggregate.json"), None)
        if agg is None or agg.get("schemaVersion") != AGGREGATE_SCHEMA_VERSION:
            stale.append((acc, agg.get("schemaVersion") if agg else None))
    if not stale:
        _maybe_rebuild_players_seen(idx, have)
        return
    logs.note("storage: aggregate missing / outdated for {0} (need schema {1}) - "
              "rebuilding aggregate/players_seen/heatmaps from {2} battles",
              stale, AGGREGATE_SCHEMA_VERSION, len(idx))
    rebuild_all(idx)


def _seen_needs_types(seen):
    """True when some player of a saved players_seen has no per-type counters (the file predates them)."""
    if not isinstance(seen, dict):
        return False
    for e in seen.values():
        if isinstance(e, dict) and (e.get("tv") or 0) < 2:      # tv 2 = per-type counters under the current labels of the types
            return True
    return False


def _maybe_rebuild_players_seen(idx, accs):
    """The per-type counters of players_seen (``byType``) exist only in files written since they were added: replay the
    battles of the accounts whose file lacks them. Done in memory with ONE write per account (rebuild_all rewrites the whole
    file after every battle), and only players_seen is touched."""
    todo = [a for a in sorted(accs) if _seen_needs_types(_read_json(_players_seen_file(a), {}))]
    if not todo:
        return
    logs.note("storage: players_seen without per-type counters for {0} - rebuilding it from the battles", todo)
    fresh = dict((a, {}) for a in todo)
    n = 0
    for e in idx:
        acc0 = accounts.norm(e.get("acc"))
        if acc0 and acc0 not in fresh:
            continue
        record = read_battle(e.get("file") or e.get("id"), idx)
        if not record:
            continue
        acc = accounts.norm(e.get("acc")) or accounts.record_owner(record) or accounts.UNKNOWN
        if acc not in fresh:
            continue
        _apply_players_seen(fresh[acc], record, acc)
        n += 1
    for acc, seen in fresh.items():
        _write_json(_players_seen_file(acc), seen)
    logs.note("storage: players_seen rebuilt from {0} battles", n)


def _remove_derived(acc_dir):
    """Delete the derived stores (aggregate, players seen, heat maps) inside one account folder."""
    for fn in ("aggregate.json", "players_seen.json"):
        fp = os.path.join(acc_dir, fn)
        try:
            if os.path.isfile(fp):
                os.remove(fp)
        except Exception:
            logs.exception("storage: rebuild_all could not remove {0}", fp)
    hdir = os.path.join(acc_dir, "heatmaps")
    if os.path.isdir(hdir):
        for fn in os.listdir(hdir):
            if fn.endswith(".json.gz"):
                try:
                    os.remove(os.path.join(hdir, fn))
                except Exception:
                    logs.exception("storage: rebuild_all could not remove heatmap {0}", fn)


def rebuild_all(idx=None):
    """Full rebuild of every account's aggregate.json / players_seen.json / heatmaps from every
    battle still on disk. Individual battle files + index.json are untouched -
    this only resets and replays the *derived* stores, so it's safe to run
    whenever those fall out of sync with the index (see maybe_rebuild()). Each
    battle is replayed into the store of its own account (the index entry's ``acc``)."""
    idx = read_index() if idx is None else idx
    for acc in account_ids():
        _remove_derived(paths.account_path(acc))

    n = 0
    for e in idx:
        record = read_battle(e.get("file") or e.get("id"), idx)
        if not record:
            continue
        acc = accounts.norm(e.get("acc")) or accounts.record_owner(record) or accounts.UNKNOWN
        _update_aggregate(record, acc)
        _update_players_seen(record, acc)
        _update_heatmap(record, acc)
        n += 1
    # an account whose battles all lost their files still gets a (blank) aggregate, so maybe_rebuild() does not
    # replay everything again at every start
    for acc in set(accounts.norm(e.get("acc")) or accounts.UNKNOWN for e in idx):
        if not os.path.isfile(paths.account_path(acc, "aggregate.json")):
            _write_json(paths.aggregate_file(acc), _blank_aggregate())
    logs.note("storage: rebuild_all replayed {0}/{1} battles", n, len(idx))
    return n


# ---------------------------------------------------------------------------

def _players_seen_file(acc=None):
    """data/accounts/<acc>/players_seen.json (``acc`` None = the default account). Not created by this call."""
    return paths.account_path(_acc_arg(acc) or accounts.UNKNOWN, "players_seen.json")


_OPPOSITE_RESULT = {"win": "lose", "lose": "win"}


def _current_type_label(bt):
    """The label of a battle type as the INDEX carries it (relabel_types): a record written by an older version still says "Бой #29" or
    "Ваффентрагер. Резонанс", and the type tabs of the page (built from the index) know only the current name. Without this a player met in
    such a battle never matched the tab of its type (found 2026-11-02, on the first live look at the per-type counters)."""
    try:
        from statcollector import results
        pref = u"Бой #"
        if isinstance(bt, type(u"")) and bt.startswith(pref):
            try:
                new = results._BONUS_TYPE_RU.get(int(bt[len(pref):]))
            except ValueError:
                new = None
            if new:
                return new
        return results._LABEL_RENAMES.get(bt, bt)
    except Exception:
        return bt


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
    bt = _current_type_label(record.get("battleType") or u"")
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
            "types": {}, "wins": 0, "losses": 0, "draws": 0,
            # the same counters per battle type (the key is the combined type of "types"): the Игроки tab follows the type tabs of the page
            "byType": {}, "tv": 2}


def _blank_type_counters():
    return {"met": 0, "ally": 0, "enemy": 0, "wins": 0, "losses": 0, "draws": 0}


def _bump_dict(d, key):
    if key:
        d[key] = d.get(key, 0) + 1


def _update_players_seen(record, acc=None):
    """"Who have I met" - per account: the table of the account that played this battle."""
    acc = accounts.norm(acc) or accounts.record_owner(record) or accounts.UNKNOWN
    paths.account_dir(acc)   # make sure the folder exists
    path = _players_seen_file(acc)
    seen = _read_json(path, {})
    if not isinstance(seen, dict):
        seen = {}
    _apply_players_seen(seen, record, acc)
    _write_json(path, seen)


def _apply_players_seen(seen, record, acc):
    """Add one battle record to the players_seen dict ``seen`` (in memory)."""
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
            if not aid or aid == my_id or aid == acc:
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
            btype = _combined_battle_type(record)
            if btype:
                tc = e["byType"].setdefault(btype, _blank_type_counters())
                tc["met"] += 1
                tc["ally" if is_ally else "enemy"] += 1
                if pl_result in ("win", "lose", "draw"):
                    tc[{"win": "wins", "lose": "losses", "draw": "draws"}[pl_result]] += 1


def read_players_seen(acc=None):
    seen = _read_json(_players_seen_file(acc), {})
    return seen if isinstance(seen, dict) else {}


# ---------------------------------------------------------------------------
# deleting battles (the dashboard's "danger zone"): the file is MOVED to data/deleted/, the index entry goes, and the effect of the
# battle is taken out of the derived stores (aggregate / players_seen / heat maps) by subtracting the same delta the battle added.
# A battle whose full record is already pruned cannot be subtracted: it only leaves the list (the totals keep it).
# ---------------------------------------------------------------------------

_NO_SUBTRACT = ("firstBattleTs", "lastBattleTs", "schemaVersion", "lastTs", "tv", "grid", "geometry", "bounds", "deathSpots", "killSpots", "medalIcons")


def _subtract(a, b):
    """a -= b for nested dicts / lists of numbers (counters never go below zero; emptied counter-dict keys are dropped)."""
    if not isinstance(a, dict) or not isinstance(b, dict):
        return
    for k, v in list(b.items()):
        if k in _NO_SUBTRACT or k not in a:
            continue
        cur = a[k]
        if isinstance(v, dict) and isinstance(cur, dict):
            _subtract(cur, v)
            # a group that lost its last battle disappears (byMap / byTier / ... entries)
            for kk in [x for x, y in cur.items() if isinstance(y, dict) and (not y or y.get("battles", 1) == 0)]:
                del cur[kk]
        elif isinstance(v, list) and isinstance(cur, list) and len(v) == len(cur) and all(isinstance(x, (int, float)) for x in v):
            for i in range(len(cur)):
                cur[i] = max(0, cur[i] - v[i])
        elif isinstance(v, (int, float)) and not isinstance(v, bool) and isinstance(cur, (int, float)):
            nv = cur - v
            a[k] = max(0, nv) if not isinstance(cur, float) else max(0.0, nv)
    # a counter that fell to zero inside a dict of counters is dropped (medals / nemesis names / maps ...)
    for k in list(a.keys()):
        if isinstance(a[k], dict) and k in ("medals", "killedMeBy", "iKilled"):
            for kk in [x for x, y in a[k].items() if isinstance(y, (int, float)) and y <= 0]:
                del a[k][kk]


def _unapply_battle(record, acc):
    """Take the effect of one full battle record out of the account's aggregate.json / players_seen.json / heat map."""
    acc = accounts.norm(acc) or accounts.record_owner(record) or accounts.UNKNOWN
    # aggregate
    path = paths.aggregate_file(acc)
    agg = _read_json(path, None)
    if isinstance(agg, dict):
        delta = _blank_totals()
        _apply_to_totals(delta, record)
        _subtract(agg, delta)
        btype = _text_key(record.get("battleType") or "?")
        bucket = (agg.get("byType") or {}).get(btype)
        if isinstance(bucket, dict):
            d2 = _blank_totals()
            _apply_to_totals(d2, record)
            _subtract(bucket, d2)
            if not bucket.get("battles"):
                del agg["byType"][btype]
        _write_json(path, agg)
    # players met
    pp = _players_seen_file(acc)
    seen = _read_json(pp, None)
    if isinstance(seen, dict):
        delta = {}
        _apply_players_seen(delta, record, acc)
        for aid, d in delta.items():
            cur = seen.get(aid)
            if not isinstance(cur, dict):
                continue
            _subtract(cur, d)
            if (cur.get("met") or 0) <= 0:
                del seen[aid]
        _write_json(pp, seen)
    # heat map
    st = record.get("stream") or {}
    bounds = st.get("mapBounds")
    geom = (record.get("map") or {}).get("geometry")
    if geom and bounds:
        hm = _read_heatmap(geom, acc)
        if isinstance(hm, dict):
            d = _blank_bucket()
            _accumulate_bucket(d, bounds, st, record)
            _subtract(hm, d)
            for key in ("deathSpots", "killSpots"):
                for spot in d.get(key) or []:
                    try:
                        hm.get(key, []).remove(spot)
                    except ValueError:
                        pass
            btype = _text_key(record.get("battleType") or "?")
            bt = (hm.get("byType") or {}).get(btype)
            if isinstance(bt, dict):
                d2 = _blank_bucket()
                _accumulate_bucket(d2, bounds, st, record)
                _subtract(bt, d2)
            _write_gz(_heatmap_path(geom, acc, create=True), hm)


def deleted_dir():
    return paths.sub("deleted")


def _send_to_recycle_bin(path):
    """Send one file to the Windows Recycle Bin (it can be restored from there: the file comes back to its folder and
    ``reindex_missing()`` puts the battle back at the next start). True only when it really went to the bin (the item count of
    the bin went up); False on any doubt (no bin on that drive, PowerShell missing, a timeout ...) - the caller keeps its own copy.

    The client's Python has no ctypes (``_ctypes`` is missing), so this asks PowerShell (the .NET FileSystem.DeleteFile with
    SendToRecycleBin); the path travels in an environment variable, not in the command line."""
    try:
        import subprocess
        import threading
        if isinstance(path, bytes):
            try:
                path = path.decode("mbcs")
            except Exception:
                path = path.decode("utf-8", "replace")
        path = os.path.abspath(path)
        script = ("$ErrorActionPreference='Stop';"
                  "$sh=New-Object -ComObject Shell.Application;"
                  "$n0=@($sh.NameSpace(10).Items()).Count;"
                  "Add-Type -AssemblyName Microsoft.VisualBasic;"
                  "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:SC_RECYCLE_PATH,'OnlyErrorDialogs','SendToRecycleBin');"
                  "$n1=@($sh.NameSpace(10).Items()).Count;"
                  "if($n1 -gt $n0){'RECYCLED'}else{'NOT_RECYCLED'}")
        env = dict(os.environ)
        env["SC_RECYCLE_PATH"] = path.encode("mbcs") if str is bytes else path
        flags = 0x08000000 if os.name == "nt" else 0   # CREATE_NO_WINDOW
        p = subprocess.Popen(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, creationflags=flags)
        timer = threading.Timer(40.0, lambda: p.kill())
        timer.start()
        try:
            out, err = p.communicate()
        finally:
            timer.cancel()
        text = out.decode("utf-8", "replace") if isinstance(out, bytes) else out
        return bool("RECYCLED" in text and "NOT_RECYCLED" not in text and not os.path.exists(path))
    except Exception:
        logs.exception("storage: the Recycle Bin is not available")
        return False


# the hook the tests replace; (path) -> True when the file is in the Recycle Bin
_trash = _send_to_recycle_bin


def delete_battles(ids):
    """Delete battles by id (text). Returns ``{"deleted": n, "unapplied": m, "unknown": k, "recycled": r}``. Soft: every battle
    file goes to the Windows Recycle Bin (restore it there and the next start re-indexes it); when the bin cannot take it, the
    file moves to data/deleted/battles/<month>/ instead. The index before the change is kept in data/deleted, the replay file
    is not touched."""
    import shutil
    ids = [str(i) for i in ids if str(i).isdigit()][:200]
    out = {"deleted": 0, "unapplied": 0, "unknown": 0, "recycled": 0}
    if not ids:
        return out
    ok, idx = _read_json_retry(paths.index_file())
    if not ok or not isinstance(idx, list):
        logs.error("storage: delete_battles: index.json unreadable")
        return out
    base = paths.sub("battles")
    ddir = deleted_dir()
    stamp = time.strftime("%Y%m%d_%H%M%S")
    try:
        if not os.path.isdir(ddir):
            os.makedirs(ddir)
        shutil.copy2(paths.index_file(), os.path.join(ddir, "index_before_%s.json" % stamp))
    except Exception:
        logs.exception("storage: delete_battles: could not keep a copy of the index")
        return out
    want = set(ids)
    keep = []
    for e in idx:
        bid = str(e.get("id"))
        if bid not in want:
            keep.append(e)
            continue
        fp = battle_file(e.get("file") or bid, base)
        record = _read_battle_file(fp) if fp else None
        if record:
            try:
                _unapply_battle(record, e.get("acc"))
                out["unapplied"] += 1
            except Exception:
                logs.exception("storage: delete_battles: could not take battle {0} out of the totals", bid)
        if fp:
            try:
                # a safety copy first; it stays only when the file did not reach the Recycle Bin
                month = os.path.basename(os.path.dirname(fp))
                tdir = os.path.join(ddir, "battles", month)
                if not os.path.isdir(tdir):
                    os.makedirs(tdir)
                keep_copy = os.path.join(tdir, os.path.basename(fp))
                shutil.copy2(fp, keep_copy)
                if _trash(fp):
                    os.remove(keep_copy)
                    out["recycled"] += 1
                else:
                    if os.path.exists(fp):
                        os.remove(fp)
                    logs.warn("storage: battle {0} is in {1} (the Recycle Bin did not take it)", bid, keep_copy)
            except Exception:
                logs.exception("storage: delete_battles: could not remove the file of battle {0}", bid)
        out["deleted"] += 1
        want.discard(bid)
    out["unknown"] = len(want)
    if out["deleted"]:
        ok2, fresh = _read_json_retry(paths.index_file())
        if ok2 and isinstance(fresh, list):
            gone = set(ids) - want
            fresh = [e for e in fresh if str(e.get("id")) not in gone]
            _write_json(paths.index_file(), fresh)
        logs.note("storage: {0} battle(s) deleted ({1} to the Recycle Bin, the rest kept in {2}), {3} taken out of the totals",
                  out["deleted"], out["recycled"], ddir, out["unapplied"])
    return out


# ---------------------------------------------------------------------------
# heat-maps: accumulate an occupancy grid per map geometry
# ---------------------------------------------------------------------------

_GRID = 64


def _heatmap_path(geometry, acc, create=False):
    """data/accounts/<acc>/heatmaps/<geometry>.json.gz - a heat map is per account (my route / deaths / kills are
    mine; ally / enemy density is what that account saw)."""
    d = paths.account_dir(acc, "heatmaps") if create else paths.account_path(acc, "heatmaps")
    return os.path.join(d, geometry + ".json.gz")


def _read_heatmap(geometry, acc):
    path = _heatmap_path(geometry, acc)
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
            "ally": [0] * z, "enemySpot": [0] * z, "dmgIn": [0] * z, "dmgOut": [0] * z,
            "deathSpots": [], "killSpots": []}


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
    for key in ("route", "death", "kill", "ally", "enemySpot", "dmgIn", "dmgOut"):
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
    # damage RECEIVED: the drop of my hit points (percent of the tank's strength) between two samples of the route, put at the
    # place of the later sample (the route is sampled once a second: [t, x, z, hp 0..1])
    prev_hp = None
    for pt in st.get("route") or []:
        if len(pt) < 4 or pt[3] is None:
            continue
        if prev_hp is not None and pt[3] < prev_hp - 0.0005:
            idx, _, _ = _cell(bounds, pt[1], pt[2])
            bucket["dmgIn"][idx] += int(round((prev_hp - pt[3]) * 100))
        prev_hp = pt[3]
    # damage DEALT: the record keeps where every shot was fired from, not what it did - the battle's damage is spread evenly over
    # its shots (an estimate: "from where does my damage come")
    shots = st.get("shots") or []
    dmg = (record.get("personal") or {}).get("damage") or 0
    if shots and dmg:
        each = float(dmg) / len(shots)
        for sh in shots:
            if len(sh) < 3:
                continue
            idx, _, _ = _cell(bounds, sh[1], sh[2])
            bucket["dmgOut"][idx] += int(round(each))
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


def _update_heatmap(record, acc=None):
    try:
        acc = accounts.norm(acc) or accounts.record_owner(record) or accounts.UNKNOWN
        st = record.get("stream") or {}
        bounds = st.get("mapBounds")
        geom = (record.get("map") or {}).get("geometry")
        if not geom or not bounds:
            return
        hm = _read_heatmap(geom, acc) or _blank_heatmap(geom, bounds)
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
        _write_gz(_heatmap_path(geom, acc, create=True), hm)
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


def read_heatmaps(acc=None):
    """{geometry: heat map} of ONE account (default: the logged-in / newest one)."""
    out = {}
    acc = _acc_arg(acc)
    if not acc:
        return out
    d = paths.account_path(acc, "heatmaps")
    if not os.path.isdir(d):
        return out
    try:
        for fn in os.listdir(d):
            if fn.endswith(".json.gz"):
                hm = _read_heatmap(fn[:-len(".json.gz")], acc)
                if hm:
                    out[hm.get("geometry") or fn] = hm
    except Exception:
        logs.exception("storage: read_heatmaps")
    return out


# ---------------------------------------------------------------------------

def _prune_full_battles():
    """Keep the newest ``keep_full_battles`` full records of EACH account (a busy account must not evict another's)."""
    from statcollector import config
    keep = int(config.get("keep_full_battles_limit", 0) or 0)
    if keep <= 0:   # 0 (the default) = keep every full record: collected data is never thrown away (task J1)
        return
    idx = read_index()
    by_acc = {}
    for e in idx:
        if not e.get("pruned"):
            by_acc.setdefault(accounts.norm(e.get("acc")) or accounts.UNKNOWN, []).append(e)
    stale = []
    for live in by_acc.values():
        if len(live) > keep:
            stale.extend(live[:len(live) - keep])
    if not stale:
        return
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
