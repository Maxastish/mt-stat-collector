# -*- coding: utf-8 -*-
"""Parse a battle-results payload into our own battle record.

Written defensively: every field access is guarded, because the exact shape of
the payload drifts between client versions. On the very first battle the raw
payload is dumped to ``data/debug/first_result_dump.json`` so the selectors can
be adjusted against a real client if needed.
"""

import time

from statcollector import accounts
from statcollector import logs
from statcollector import roster
from statcollector import wn8 as wn8mod

_BONUS_TYPE_RU = {
    1: u"Случайный бой",
    2: u"Тренировочный",
    4: u"Ротная",
    5: u"Турнир",
    6: u"Клановые",
    7: u"Тренировочный",
    20: u"Вылазка",  # gameplay=assault2, 7v7 - the RU client calls this "Вылазка", not "Натиск" (confirmed in game)
    22: u"Ранговый бой",
    23: u"Ранговый бой",
    27: u"Линия фронта",  # gameplay=epic, confirmed in game (2026-10-27): "Бой #27" in the real data
    30: u"Линия фронта",
    41: u"Натиск",
    # gameplay=comp7 - user calls it "Натиск" too (2026-09), so both share
    # this label now. If bonusType 41 ever actually shows up in real data,
    # this collision would merge two mechanically different queues under
    # one name in the byType/heat-map breakdowns - not observed yet.
    43: u"Натиск",
    50: u"Полигон",  # ctf gameplay on ordinary maps (Himmelsdorf/Lakeville) - confirmed in game (2026-09)
    21: u"Наступление",  # confirmed in game (2026-09); real data had 5 battles; "(клан)" dropped on request (2026-10-09)
                                 # falling back to the raw "Бой #21" label
    52: u"Ваффентрагер",  # confirmed in game (2026-09); shortened from "Ваффентрагер. Резонанс" on request (2026-10-09); a special/event
                                     # queue - real data had 52 battles falling
                                     # back to the raw "Бой #52" label
    53: u"Алаид Б",  # confirmed in game (2026-09); real data had 1 battle falling
                      # back to the raw "Бой #53" label
    29: u"Стальной охотник",  # confirmed in game (2026-10-09): "Бой #29" in the real data
    100: u"Сценарии",         # confirmed in game (2026-10-09): "Бой #100" in the real data
    42: u"Аркада",            # confirmed in game (2026-11-18): "Бой #42" in the real data (20.10 and 23.10)
    61: u"Разлом",            # confirmed in game (2026-11-18): "Бой #61" in the real data (65 battles on Территория зла, event tanks)
}

# Labels written by earlier versions -> the current ones (storage.relabel_types applies this to the saved index entries)
_LABEL_RENAMES = {
    u"Ваффентрагер. Резонанс": u"Ваффентрагер",
    u"Наступление (клан)": u"Наступление",
}

# Correction for the route/heat-map coordinate stream: world Z runs opposite
# to the Lesta CDN minimap image's vertical axis, so drawing a raw (x,z) route
# on top of it comes out mirrored top/bottom. Confirmed independently on 3
# very recognisable maps (Pearl River, Himmelsdorf, Monastery - all reported
# live, by comparing real spawn.pos/route data against screenshots), on
# every one it was the same flip - so instead of a per-map guess table this is
# now a single default applied to every map. Per-map *overrides* only exist
# for the rare map that genuinely needs something else (or nothing); an empty
# override still gets the default, not identity.
_DEFAULT_ORIENTATION = {"flipZ": True}
_MAP_ORIENTATION = {
    # "<geometry key>": {"swapXZ": True, "flipX": True, "flipZ": False},  # example override
}


def _orientation_for(geometry):
    return _MAP_ORIENTATION.get(geometry, _DEFAULT_ORIENTATION)


def _orient_xz(geometry, x, z):
    o = _orientation_for(geometry)
    if o.get("swapXZ"):
        x, z = z, x
    if o.get("flipX"):
        x = -x
    if o.get("flipZ"):
        z = -z
    return x, z


def _orient_bounds(geometry, bounds):
    if not bounds:
        return bounds
    (x0, z0), (x1, z1) = bounds
    ax, az = _orient_xz(geometry, x0, z0)
    bx, bz = _orient_xz(geometry, x1, z1)
    return [[min(ax, bx), min(az, bz)], [max(ax, bx), max(az, bz)]]


def _oriented_spawn_pos(geometry, pos):
    # spawn.pos was the one place still storing raw, unflipped world coords
    # while route/kills/mapBounds all got the orientation fix - confirmed
    # from a real battle where route[0]'s z was the exact negation of
    # spawn.pos's z (they're the same physical spot, sampled seconds apart),
    # which is exactly what a missing flip looks like.
    if not pos or len(pos) < 3:
        return pos
    x, z = _orient_xz(geometry, pos[0], pos[2])
    return [x, pos[1], z]


def _oriented_route(geometry, pts):
    out = []
    for pt in pts or []:
        if len(pt) < 3:
            out.append(pt)
            continue
        x, z = _orient_xz(geometry, pt[1], pt[2])
        out.append([pt[0], x, z] + list(pt[3:]))
    return out


def _oriented_route_dict(geometry, routes):
    return dict((acc, _oriented_route(geometry, pts)) for acc, pts in (routes or {}).items())


def _oriented_stream(geometry, capture):
    kills = []
    for k in capture.get("kills") or []:
        k2 = dict(k)
        for key in ("victimPos", "attackerPos"):
            pos = k2.get(key)
            if pos:
                x, z = _orient_xz(geometry, pos[0], pos[1])
                k2[key] = [x, z]
        kills.append(k2)
    return {
        "mapBounds": _orient_bounds(geometry, capture.get("mapBounds")),
        "route": _oriented_route(geometry, capture.get("route")),
        "allyRoutes": _oriented_route_dict(geometry, capture.get("allyRoutes")),
        "enemySpots": _oriented_route_dict(geometry, capture.get("enemySpots")),
        "kills": kills,
        # same [t, x, z] shape as "route" (mine only, see battle_capture.py's
        # _on_show_shooter_tracer) - _oriented_route already orients a 3-tuple
        # point generically, no dedicated helper needed.
        "shots": _oriented_route(geometry, capture.get("shots")),
        "deathAt": capture.get("deathAt"),
        # FE5: [[t_on, t_off], ...] intervals in which the enemy saw my vehicle (t_off None = until the end); absent in old battles
        "observedBy": capture.get("observedBy"),
        # DC1-DC6: damage events, HP series, shells, equipment, ping / FPS (capture_extras.py); absent in old battles
        "extras": capture.get("extras"),
        # vehicle id -> account id of this battle: stream.extras.hp is keyed by vehicle id (the map shows other players' health)
        "vidAcc": capture.get("vehicleIdToAccount"),
        "bases": _oriented_bases(geometry, (capture.get("basePositions") or {}).get("bases")),
        "neutralPoints": _oriented_points(geometry, (capture.get("basePositions") or {}).get("neutral")),
    }


def _oriented_points(geometry, pts):
    out = []
    for p in pts or []:
        x, z = _orient_xz(geometry, p[0], p[1])
        out.append([x, z])
    return out


def _oriented_bases(geometry, bases):
    out = []
    for b in bases or []:
        x, z = _orient_xz(geometry, b["pos"][0], b["pos"][1])
        out.append({"team": b.get("team"), "id": b.get("id"), "pos": [x, z]})
    return out


_GAMEPLAY_RU = {
    "ctf": u"Стандартный бой",
    "domination": u"Встречный бой",
    "assault": u"Штурм",
    "assault2": u"Штурм",
    "nations": u"Противостояние",
    "ctf30x30": u"Линия фронта",
    "epic": u"Линия фронта",
    "maps_training": u"Полигон",
    "comp7": u"Натиск",  # confirmed in game: this is what the client calls it (2026-09)
}


def _g(obj, *names, **kw):
    """getattr / getitem chain with a default."""
    default = kw.get("default")
    for n in names:
        try:
            if isinstance(obj, dict):
                if n in obj:
                    return obj[n]
            else:
                if hasattr(obj, n):
                    return getattr(obj, n)
        except Exception:
            pass
    return default


def _looks_like_results(d):
    return isinstance(d, dict) and ("common" in d or ("personal" in d and "vehicles" in d))


def normalize_payload(*args):
    """Accept the various shapes ``onResultPosted`` / ``onBattleResultsReceived``
    hand us and return a plain ``dict`` or ``None``."""
    for a in args:
        if _looks_like_results(a):
            return a
    for a in args:
        for meth in ("getRawResults", "getResultsData", "getResults", "_asDict",
                     "asDict", "getArenaData"):
            try:
                fn = getattr(a, meth, None)
                if callable(fn):
                    r = fn()
                    if _looks_like_results(r):
                        return r
            except Exception:
                pass
        # name-mangled / private attributes on the reusable wrapper
        for attr in ("_ReusableInfo__results", "_CommonBattleResults__results",
                     "__results", "results", "_results", "_rawResults", "rawResults"):
            try:
                r = getattr(a, attr, None)
                if _looks_like_results(r):
                    return r
            except Exception:
                pass
        # brute force: any dict-valued attribute that looks like results
        try:
            d = getattr(a, "__dict__", None) or {}
            for v in d.values():
                if _looks_like_results(v):
                    return v
                if isinstance(v, dict):
                    for vv in v.values():
                        if _looks_like_results(vv):
                            return vv
        except Exception:
            pass
    return None


_unnamed_types_logged = set()


def _battle_type_name(bonus_type):
    """The display name of a bonusType; a type that is not in the table is "Бой #N" (it is named in _BONUS_TYPE_RU) and the log
    says so once, so a new queue does not stay unnoticed."""
    name = _BONUS_TYPE_RU.get(bonus_type)
    if name:
        return name
    if bonus_type not in _unnamed_types_logged:
        _unnamed_types_logged.add(bonus_type)
        logs.note("results: battle type {0} has no name in _BONUS_TYPE_RU - saved as 'Бой #{0}'; please report it", bonus_type)
    return u"Бой #{0}".format(bonus_type)


def parse(payload, expected_values, capture=None, my_account_id=None):
    """``payload``   : raw results dict (see normalize_payload)
       ``expected_values`` : wn8.ExpectedValues
       ``capture``   : dict from battle_capture for this arena (may be None)
       -> battle record dict, or None
    """
    if not isinstance(payload, dict):
        return None
    capture = capture or {}
    # the owner of the battle is whoever was logged in when it LOADED (battle_capture writes cap["accountId"] at avatar
    # ready) - not whoever is logged in now: an early-exit battle of account A is pulled after logging into B
    my_account_id = capture.get("accountId") or my_account_id
    common = payload.get("common", {}) or {}
    players = payload.get("players", {}) or {}
    vehicles = payload.get("vehicles", {}) or {}
    personal = payload.get("personal", {}) or {}

    arena_unique_id = (payload.get("arenaUniqueID")
                       or common.get("arenaUniqueID")
                       or capture.get("arenaUniqueID")
                       or int(time.time()))
    arena_type_id = common.get("arenaTypeID") or capture.get("arenaTypeID")
    started_at = (common.get("arenaCreateTime")
                  or capture.get("startedAt")
                  or int(time.time()))
    duration = common.get("duration") or 0
    winner_team = common.get("winnerTeam", 0)
    bonus_type = common.get("bonusType") or capture.get("bonusType") or common.get("guiType")

    geometry, gameplay, map_name = _map_info(arena_type_id)
    geometry = geometry or capture.get("geometry")
    map_name = map_name or _map_name(geometry)

    me_id, me_veh, me_key = _find_personal(personal, my_account_id)
    kind = "epic" if gameplay == "epic" else "skirmish" if gameplay == "assault2" else "advance" if bonus_type == 21 else None
    if kind:
        try:
            from statcollector import debug
            debug.dump_mode_results(kind, arena_unique_id, payload)     # raw answer of the game: the all-tanks record, sprint points, the industrial resource
        except Exception:
            logs.exception("results: mode dump")

    # ``vehicles`` is keyed by in-arena vehicleID, NOT accountDBID. Each entry is
    # a one-item list holding the full per-vehicle stats (incl. accountDBID).
    veh_by_acc, vid_to_acc, my_vehicle_id = {}, {}, capture.get("playerVehicleID")
    for vid, vlist in vehicles.items():
        vd = _first(vlist)
        acc = vd.get("accountDBID")
        vid_to_acc[str(vid)] = str(acc) if acc is not None else None
        if acc is not None:
            veh_by_acc[str(acc)] = vd
            if me_id and str(acc) == str(me_id):
                my_vehicle_id = vid
    id_to_account = dict(capture.get("vehicleIdToAccount", {}) or {})
    id_to_account.update(vid_to_acc)

    # team is "1"/"2" everywhere else in this payload (players/vehicles dicts,
    # common.winnerTeam, the teams["1"/"2"] blocks below) - prefer sources that
    # share that convention over capture["team"], which is BigWorld's *live*
    # player.team read during the battle and, on at least some maps/arenas,
    # doesn't line up with it (this is what was making spawn.team show the
    # wrong side).
    my_team = (_int_or_none(me_veh.get("team") if me_veh else None)
               or _g(personal.get("avatar", {}), "team")
               or _int_or_none((veh_by_acc.get(str(me_id)) or {}).get("team"))
               or capture.get("team"))

    winner_team = winner_team
    result = _result(winner_team, my_team)

    teams = {"1": _team_block(), "2": _team_block()}
    all_resolved = {"1": [], "2": []}
    death_time_by_acc = _death_time_by_acc(capture, id_to_account)

    for acc_dbid, plr in players.items():
        acc_s = str(acc_dbid)
        vd = veh_by_acc.get(acc_s, {})
        team = str(plr.get("team") or vd.get("team") or "1")
        if team not in teams:
            continue
        tcd = vd.get("typeCompDescr") or _tcd_from_capture(capture, acc_s)
        rv = roster.resolve(tcd, hints=_capture_hint(capture, acc_s))
        rec_pl = {
            "accountId": _int(acc_dbid),
            "name": plr.get("name") or plr.get("realName") or plr.get("fakeName") or u"",
            "realName": _real_name(plr),
            "clan": plr.get("clanAbbrev") or u"",
            "prebattleId": plr.get("prebattleID") or 0,
            "vehicle": rv.get("name"),
            "vehicleName": rv.get("userName"),
            "tier": rv.get("tier"),
            "class": rv.get("class"),
            "nation": rv.get("nation"),
            "survived": _survived(vd),
            "damage": vd.get("damageDealt", 0) or 0,
            "frags": vd.get("kills", 0) or 0,
            "assist": _assist(vd),
            "blocked": vd.get("damageBlockedByArmor", 0) or 0,
            "received": vd.get("damageReceived", 0) or 0,
            "spotted": vd.get("spotted", 0) or 0,
            "xp": vd.get("xp", 0) or 0,
            "deathAt": death_time_by_acc.get(acc_s),
            "achievements": _achievements_from_ids(vd.get("achievements")),
            "stats": None,
        }
        teams[team]["players"].append(rec_pl)
        all_resolved[team].append(rv)

    for tk in ("1", "2"):
        teams[tk]["tierHistogram"] = roster.tier_histogram(all_resolved[tk])
        teams[tk]["classHistogram"] = roster.class_histogram(all_resolved[tk])
        teams[tk]["players"].sort(key=lambda p: p.get("damage", 0), reverse=True)

    personal_block, i_killed, killed_me_by = _personal_block(
        me_veh, me_id, my_vehicle_id, vehicles, players, id_to_account,
        result, expected_values, _capture_hint(capture, str(me_id)),
        me_key, capture, personal.get("avatar", {}))
    try:
        # every tank of the owner in this battle (Линия фронта: a new tank at every respawn) and the number of lives
        mine = _my_vehicles(personal, vehicles, me_id, capture, expected_values, result)
        if mine["vehicles"]:
            personal_block["vehicles"] = mine["vehicles"]
        if mine["lives"]:
            personal_block["lives"] = mine["lives"]
    except Exception:
        logs.exception("results: _my_vehicles")

    owner = accounts.norm(me_id) or accounts.norm(my_account_id)
    record = {
        "id": _int(arena_unique_id),
        "startedAt": _int(started_at),
        "duration": _int(duration),
        "map": {
            "geometry": geometry,
            "name": map_name,
            "mode": gameplay,
            "modeName": _GAMEPLAY_RU.get(gameplay, gameplay),
        },
        "battleType": _battle_type_name(bonus_type),
        "battleTypeId": bonus_type,
        "result": result,
        "myTeam": _int(my_team),
        "spawn": {
            "team": _int(my_team),
            "point": capture.get("spawnPoint"),
            "pos": _oriented_spawn_pos(geometry, capture.get("spawnPos")),
        },
        "personal": personal_block,
        "iKilled": i_killed,
        "killedMeBy": killed_me_by,
        "teams": teams,
        "stream": _oriented_stream(geometry, capture),
        "peripheryID": _periphery_id(),
        # the game's version at the time of the battle ("1.46.0.0"): statistics by patch. A capture written by a version of the mod that
        # did not know it has none: the version of the client that parses the results is the best guess then (same session in practice).
        "gameVersion": capture.get("gameVersion") or _client_version(),
        "collectedAt": int(time.time()),
        "schema": 2,
    }
    # gun-mark state of my tank read when the battle loaded (battle_capture / mark_state.py): the baseline of
    # the "before -> after" mark / percent, present for every battle played with this version on, also the
    # first one on a tank and early exits (nothing to recover for older battles)
    if isinstance(capture.get("markBefore"), dict):
        record["markBefore"] = dict(capture["markBefore"])
    # whose battle this is: "acc" (text dbid) + "accName" (realName or name of the owner's roster row; in anonymiser
    # mode the in-battle name is a random fake and realName is the stable one). Absent when the owner is unknown -
    # storage.save_battle then falls back to the logged-in account and flags accGuess.
    if owner:
        record["acc"] = owner
        nm = accounts.owner_name(record, owner)
        if nm:
            record["accName"] = nm
    return record


def payload_from_service_channel(data, capture=None):
    """Shape a service-channel battleResults message (our own summary only:
    xp/credits/bonds/mark/popUpRecords/isWinner/team, no damage and no other
    players) plus what the live capture knows (roster, kills, death) into the
    ``common/players/vehicles/personal`` layout parse() understands. This is
    the only data an early exit ever gets - the full results are never
    delivered to a client that left the battle."""
    capture = capture or {}
    pvs = data.get("playerVehicles") or {}
    tcd, pv = None, {}
    for k, v in pvs.items():
        if isinstance(v, dict):
            tcd, pv = _int(k), v
            break
    team = _int_or_none(data.get("team")) or _int_or_none(capture.get("team"))
    iw = data.get("isWinner")
    if iw == 1:
        winner = team or 0
    elif iw is not None and iw < 0 and team in (1, 2):
        winner = 2 if team == 1 else 1
    else:
        winner = 0
    kills = capture.get("kills") or []
    my_vid = capture.get("playerVehicleID")
    i2a = capture.get("vehicleIdToAccount") or {}
    i2t = capture.get("vehicleIdToTeam") or {}
    names = capture.get("accountNames") or {}
    a2tcd = capture.get("accountToTcd") or {}
    killed_by, kills_of = {}, {}
    for k in kills:
        killed_by[str(k.get("victimVid"))] = k.get("attackerVid")
        a = str(k.get("attackerVid"))
        kills_of[a] = kills_of.get(a, 0) + 1
    players, vehicles = {}, {}
    for vid, acc in i2a.items():
        nm = names.get(str(acc)) or {}
        players[str(acc)] = {"name": nm.get("name") or u"", "clanAbbrev": nm.get("clan") or u"",
                             "team": _int_or_none(i2t.get(vid))}
        vd = {"accountDBID": _int(acc), "typeCompDescr": a2tcd.get(str(acc)),
              "team": _int_or_none(i2t.get(vid)), "kills": kills_of.get(str(vid), 0),
              "deathReason": 0 if str(vid) in killed_by else -1}
        if str(vid) in killed_by:
            vd["killerID"] = _int(killed_by[str(vid)])
        vehicles[str(vid)] = [vd]
    me = {"typeCompDescr": tcd, "team": team,
          "xp": pv.get("xp", data.get("xp", 0)) or 0,
          "freeXP": data.get("freeXP", 0) or 0,
          "credits": pv.get("credits", data.get("credits", 0)) or 0,
          "crystal": data.get("crystal", 0) or 0,
          "markOfMastery": pv.get("markOfMastery", 0) or 0,
          "marksOnGun": pv.get("marksOnGun", 0) or 0,
          "dossierPopUps": pv.get("popUpRecords") or data.get("popUpRecords") or [],
          "kills": kills_of.get(str(my_vid), 0) if my_vid is not None else 0,
          "piggyBank": data.get("piggyBank", 0) or 0,
          "deathReason": 0 if any(k.get("iDied") for k in kills) else -1}
    for k in kills:
        if k.get("iDied"):
            me["killerID"] = _int(k.get("attackerVid"))
    if my_vid is not None and str(my_vid) in vehicles:
        vehicles[str(my_vid)][0].update({"kills": me["kills"]})
    return {
        "arenaUniqueID": data.get("arenaUniqueID"),
        "common": {"arenaUniqueID": data.get("arenaUniqueID"), "arenaTypeID": data.get("arenaTypeID"),
                   "arenaCreateTime": data.get("arenaCreateTime"), "duration": 0,
                   "winnerTeam": winner, "bonusType": data.get("bonusType"),
                   "guiType": data.get("guiType")},
        "players": players, "vehicles": vehicles,
        "personal": {tcd: me, "avatar": _service_avatar(data, team)},
    }


def _service_avatar(data, team):
    """The avatar part of a summary-only result: the team and the points the service-channel message carries (battle pass)."""
    av = {"team": team}
    for key in ("sumPoints", "bpTopPoints", "bpNonChapterPointsDiff", "bpBonusPoints", "battlePassPoints", "bpChapter"):
        if data.get(key) is not None:
            av[key] = data.get(key)
    return av


# stats the summary does not carry - left empty (None), never faked as 0, so
# averages and WN8 are not dragged down by a battle whose damage is unknown
_UNKNOWN_PERSONAL = ("damage", "assistRadio", "assistTrack", "assistStun", "blocked",
                     "shots", "hits", "pens", "spotted", "capturePoints", "droppedCapturePoints", "originalXP", "wn8")
_UNKNOWN_PLAYER = ("damage", "assist", "blocked", "received", "spotted", "xp")


_HIT_CODES_ANY = ("hit", "pen", "crit", "ctrk", "ptrk", "scr")     # my shot reached an enemy vehicle (a ricochet / a miss did not)
_HIT_CODES_PEN = ("pen", "crit", "ptrk")                             # ... and went through the armour


def live_stats(capture):
    """What the live capture (or its last checkpoint on disk) knows about MY battle: for a battle saved from the service-channel summary
    only (the player left before the end and the game does not send the numbers then). Only what the capture really holds is returned
    (a missing key = unknown, never 0): damage dealt, damage my armour blocked, the three kinds of assist, vehicles I spotted, my shots and
    hits / penetrations, how long I was in the battle, and whether I died."""
    cap = capture or {}
    ex = cap.get("extras") or {}
    out = {}
    feat = ex.get("feat") or {}
    events = ex.get("dmg")
    if feat.get("dmg") and isinstance(events, list):
        dealt = blocked = radio = track = stun = spotted = hits = pens = 0
        for ev in events:
            try:
                kind, val = ev[1], ev[3]
                fl = ev[6] if len(ev) > 6 else 0
            except Exception:
                continue
            if kind == "d" and isinstance(val, (int, float)) and not (fl & 2):
                dealt += val                      # not friendly fire
            elif kind == "b" and isinstance(val, (int, float)):
                blocked += val
            elif kind == "ra" and isinstance(val, (int, float)):
                radio += val
            elif kind == "ta" and isinstance(val, (int, float)):
                track += val
            elif kind == "sa" and isinstance(val, (int, float)):
                stun += val
            elif kind == "sp":
                spotted += 1
            elif kind == "h":
                if val in _HIT_CODES_ANY:
                    hits += 1
                if val in _HIT_CODES_PEN:
                    pens += 1
        out.update({"damage": int(dealt), "blocked": int(blocked), "assistRadio": int(radio), "assistTrack": int(track),
                    "assistStun": int(stun), "spotted": spotted, "hits": hits, "pens": pens})
    shots = ex.get("shotShells") if isinstance(ex.get("shotShells"), list) else cap.get("shots")
    if isinstance(shots, list) and (shots or feat.get("dmg")):
        out["shots"] = len(shots)
    # how long: the last time stamp any series reached (seconds since the avatar became a player)
    ts = []
    route = cap.get("route") or []
    if route:
        ts.append(route[-1][0])
    perf = ex.get("perf") or []
    if perf:
        ts.append(perf[-1][0])
    for key in ("fps1", "ping1"):
        v = ex.get(key)
        if isinstance(v, list) and len(v) > 1 and isinstance(v[1], list) and v[1]:
            ts.append((v[0] or 0) + len(v[1]))
    if events:
        try:
            ts.append(events[-1][0])
        except Exception:
            pass
    if cap.get("elapsed"):
        ts.append(cap["elapsed"])
    ts = [t for t in ts if isinstance(t, (int, float))]
    if ts:
        out["duration"] = int(max(ts))
    if cap.get("deathAt") is not None:
        out["diedAt"] = cap["deathAt"]
    return out


def parse_service_channel(data, expected_values, capture=None, my_account_id=None):
    """Battle record from the service-channel summary only (see
    payload_from_service_channel); flagged ``partial`` so the dashboard says so."""
    payload = payload_from_service_channel(data, capture)
    my_account_id = (capture or {}).get("accountId") or my_account_id   # the account that played, not the one logged in now
    record = parse(payload, expected_values, capture=capture, my_account_id=my_account_id)
    if not record:
        return None
    p = record["personal"]
    for k in _UNKNOWN_PERSONAL:
        p[k] = None
    p["accountId"] = p.get("accountId") or _int(my_account_id)
    owner = accounts.norm(p.get("accountId"))
    if owner and not record.get("acc"):
        record["acc"] = owner
    if owner:
        # the roster names of a summary come from the live capture - possibly the anonymiser's fake: prefer the
        # stable name already known for this account
        nm = accounts.known_name(owner) or record.get("accName")
        if nm:
            record["accName"] = nm
    if not (capture or {}).get("kills") and not (capture or {}).get("playerVehicleID"):
        p["frags"] = None  # no live capture (client restarted) - unknown, not 0
    for team in (record.get("teams") or {}).values():
        for pl in team.get("players", []) or []:
            for k in _UNKNOWN_PLAYER:
                pl[k] = None
    live = live_stats(capture)
    if live:
        # the numbers the summary lacks, from the live record of the battle up to the moment the player left
        for k in ("damage", "blocked", "assistRadio", "assistTrack", "assistStun", "spotted", "hits", "pens", "shots"):
            if k in live:
                p[k] = live[k]
        if live.get("duration") and not record.get("duration"):
            record["duration"] = live["duration"]
        if live.get("diedAt") is not None:
            p["survived"] = False
        record["partialLive"] = True       # the numbers above are from the live record, not from the final results
    record["partial"] = True
    return record


_client_version_cache = []


def _client_version():
    """The game's version text ("1.46.0.0"), read once per run; None when the client does not say."""
    if not _client_version_cache:
        v = None
        try:
            from statcollector import backup
            v = backup.game_version()
        except Exception:
            v = None
        _client_version_cache.append(v)
    return _client_version_cache[0]


def _periphery_id():
    # which Lesta server/realm this battle was played on - reverse-
    # engineered from a real third-party mod (SessionStatistic) that reads
    # this the same way. Read at parse time (garage context, after the
    # battle), not during the battle itself, so no new capture hook is
    # needed. Best-effort: not yet confirmed against a real python.log.
    try:
        from helpers import dependency
        from skeletons.connection_mgr import IConnectionManager
        return dependency.instance(IConnectionManager).peripheryID
    except Exception:
        return None


# ---------------------------------------------------------------------------

def _team_block():
    return {"tierHistogram": {}, "classHistogram": {}, "players": []}


def _death_time_by_acc(capture, id_to_account=None):
    # capture["kills"] (battle_capture.py) already carries "t" (seconds since
    # battle start) and "victimAcc" for every kill the local client saw - the
    # same feed the route map's kill markers use. Not every death necessarily
    # has a matching entry (a kill can happen outside what the client's arena
    # events cover), so a missing account here just means "unknown", not
    # "survived" - _survived(vd) is the actual source of truth for that.
    #
    # Real gap (task "death time missing for anonymized players", 2026-10):
    # a victim with WG's "скрыть боевую статистику" enabled has accountDBID
    # reported as 0 in the *live* arena.vehicles for the whole battle (see
    # battle_capture._refresh_roster), so victimAcc above comes back None for
    # them specifically - the per-battle route heat-map has the same hard
    # limitation and is correctly left unfixable (no live position was ever
    # observable to begin with), but a kill's *timestamp* doesn't have that
    # problem: battle_capture._on_vehicle_killed now also keeps the raw
    # victimVid, and id_to_account (built above from the post-battle
    # "vehicles" payload, which is never anonymized) can resolve the real
    # account from it after the fact.
    id_to_account = id_to_account or {}
    out = {}
    for k in capture.get("kills") or []:
        acc = k.get("victimAcc")
        if acc is None:
            vvid = k.get("victimVid")
            if vvid is not None:
                acc = id_to_account.get(str(vvid))
        if acc is not None:
            out[str(acc)] = k.get("t")
    return out


def _map_info(arena_type_id):
    if not arena_type_id:
        return (None, None, None)
    try:
        import ArenaType
    except ImportError:
        return (None, None, None)
    try:
        at = ArenaType.g_cache[arena_type_id]
        geometry = getattr(at, "geometryName", None) or getattr(at, "geometry", None)
        # getGameplayName() (confirmed real, izeberg/wot-src ArenaType.py) is a
        # *module-level* function, not an ArenaType method - at.getGameplayName
        # always resolves via ArenaType.__getattr__'s cfg-dict fallback (which
        # returns None for anything absent) then raises calling None(). The
        # gameplayName attribute below is the one __readGameplayCfg actually sets.
        gameplay = getattr(at, "gameplayName", None)
        # real bug (2026-09, confirmed from real battles): winter/event map
        # variants (geometry ending "_wt" etc.) have no "#arenas:<geometry>/
        # name" localization key, so _map_name()'s hand-built guess falls
        # back to the raw unresolved key string ("11_murovanka_wt/name"
        # literally shown as the map name). ArenaType's own "name" attribute
        # (izeberg/wot-src ArenaType.py: __readGeometryCfg sets
        # cfg['name'] = i18n.makeString(_readString('name', section, ...))
        # - already resolved from whatever key the map's own XML config
        # actually specifies, which correctly points a variant at its base
        # map's name) is the same __getattr__ pattern already confirmed
        # working for gameplayName above - use it instead of guessing.
        name = getattr(at, "name", None)
        return (geometry, gameplay, name)
    except Exception:
        logs.exception("results: map info failed for arenaTypeID={0}", arena_type_id)
        return (None, None, None)


def _map_name(geometry):
    if not geometry:
        return u"?"
    try:
        from helpers import i18n
        return i18n.makeString("#arenas:%s/name" % geometry)
    except Exception:
        return geometry


def _find_personal(personal, my_account_id):
    best = (None, None)
    for k, v in personal.items():
        if k in ("avatar", "totalAvatars"):
            continue
        if not isinstance(v, dict):
            continue
        if "damageDealt" in v or "xp" in v or "kills" in v:
            acc = v.get("accountDBID") or my_account_id
            if my_account_id and acc and str(acc) == str(my_account_id):
                return (acc, v, k)
            best = (acc, v, k)
    return best


_unresolved_tanks_logged = set()


def _note_uncovered_tank(tcd, rv):
    if tcd in _unresolved_tanks_logged:
        return
    _unresolved_tanks_logged.add(tcd)
    logs.note("results: WN8 is None for tank_id={0} ({1}) - not present in the"
              " current wn8exp.json (seed table until the background refresh"
              " lands, or a genuinely uncovered/new vehicle)",
              tcd, rv.get("name") or "?")


def _damaged_targets(me_veh):
    try:
        det = (me_veh or {}).get("details")
        if not isinstance(det, dict):
            return None
        return sum(1 for v in det.values() if isinstance(v, dict) and (v.get("damageDealt") or 0) > 0)
    except Exception:
        return None


def _personal_block(me_veh, me_id, my_vehicle_id, vehicles, players, id_to_account,
                    result, expected_values, hint=None, me_key=None, capture=None,
                    avatar=None):
    me_veh = me_veh or {}
    capture = capture or {}
    avatar = avatar or {}
    # the personal dict is keyed by the vehicle's type-compact-descr, which for
    # vehicles equals the WG/Lesta tank_id used by the WN8 expected-values table
    tcd = me_veh.get("typeCompDescr") or _int(me_key)
    rv = roster.resolve(tcd, hints=hint)
    spotted = me_veh.get("spotted", 0) or 0
    dmg = me_veh.get("damageDealt", 0) or 0
    frags = me_veh.get("kills", 0) or 0
    dropped = me_veh.get("droppedCapturePoints", 0) or 0
    captured = me_veh.get("capturePoints", 0) or 0
    win = result == "win"

    battle_wn8 = None
    try:
        if rv.get("tier") is not None:
            battle_wn8 = wn8mod.wn8_single_battle(tcd, dmg, frags, spotted, dropped, win, expected_values)
            if battle_wn8 is None and not expected_values.has(tcd):
                _note_uncovered_tank(tcd, rv)
    except Exception:
        logs.exception("results: battle wn8 failed")

    # who killed me: killerID is an in-arena vehicleID
    killed_me_by = None
    killer_vid = me_veh.get("killerID")
    if killer_vid:
        killed_me_by = _mini_player(id_to_account.get(str(killer_vid)),
                                    players, vehicles, capture, id_to_account)

    # whom I killed: enemy vehicles whose killerID == my vehicleID
    i_killed = []
    if my_vehicle_id is not None:
        for vid, vlist in vehicles.items():
            vd = _first(vlist)
            if vd.get("killerID") and str(vd.get("killerID")) == str(my_vehicle_id):
                acc = vd.get("accountDBID") or id_to_account.get(str(vid))
                i_killed.append(_mini_player(acc, players, vehicles, capture, id_to_account))

    block = {
        "accountId": _int(me_id),
        "vehicle": {
            "name": rv.get("name"),
            "userName": rv.get("userName"),
            "tier": rv.get("tier"),
            "class": rv.get("class"),
            "nation": rv.get("nation"),
            # raw compact descriptor, kept alongside the resolved fields above
            # so callers that need to look the tank back up against a live
            # client API (e.g. main._pending_moe_tcd -> moe_snapshot.
            # capture_tank_soon()) don't have to re-derive it from scratch.
            "typeCompDescr": tcd,
        },
        "damage": dmg,
        "frags": frags,
        "assistRadio": me_veh.get("damageAssistedRadio", 0) or 0,
        "assistTrack": me_veh.get("damageAssistedTrack", 0) or 0,
        "assistStun": me_veh.get("damageAssistedStun", 0) or 0,
        "blocked": me_veh.get("damageBlockedByArmor", 0) or 0,
        "shots": me_veh.get("shots", 0) or 0,
        "hits": me_veh.get("directHits", 0) or 0,
        # how many different enemy vehicles I damaged (from the per-target "details"; the personal missions count it); None = unknown
        "damagedTargets": _damaged_targets(me_veh),
        "pens": me_veh.get("piercings", 0) or 0,
        "spotted": spotted,
        "capturePoints": captured,
        "droppedCapturePoints": dropped,
        "xp": me_veh.get("xp", 0) or 0,
        "originalXP": me_veh.get("originalXP", 0) or 0,
        # "crystal" is the raw payload's actual field name for what the game
        # UI itself labels "Бонды"/Bonds - confirmed from a real payload dump
        # (personal[tcd]["crystal"], alongside originalCrystal/subtotalCrystal/
        # eventCrystal siblings). Only Ranked Battles and some special modes
        # award bonds at all, so 0 here is usually a genuine "not this mode",
        # not a data gap - same as WN8 being a real None for uncovered tanks,
        # this is left as a plain number rather than papered over.
        "bonds": me_veh.get("crystal", 0) or 0,
        # "credits"/"factualCredits" are both *pre*-repair reward amounts -
        # confirmed from a real payload dump where a battle with
        # autoRepairCost=13488, autoLoadCost=[96680,0], autoEquipCost=
        # [20000,0,0] still reported factualCredits=38280, i.e. neither field
        # subtracts the post-battle auto-repair/reload/re-equip charges that
        # the client actually deducts from the account. "credits" (net) below
        # is what the player's balance actually changes by; creditsEarned/
        # creditsSpent expose the breakdown for a "Заработано / Ремонт и
        # снаряды" split in the UI.
        "credits": _credits_net(me_veh),
        "creditsEarned": _credits_gross(me_veh),
        "creditsSpent": _credits_spent(me_veh),
        "freeXP": me_veh.get("freeXP", 0) or 0,
        "survived": _survived(me_veh),
        "wn8": battle_wn8,
        "markOfMastery": me_veh.get("markOfMastery", 0) or 0,
        # "marks on gun" (отметки на орудии/стволе) - a *different* rolling
        # percentile system from markOfMastery (overall battle-performance
        # class): 0-3 stars, awarded at 65/85/95% accuracy percentile vs
        # other players on the same gun. Confirmed real field name from a
        # real payload dump (personal[tcd]["marksOnGun"]) - unlike
        # markOfMastery there's no "prevMarksOnGun" sibling, so any per-
        # battle delta has to be derived by comparing against this tank's
        # previous battle in our own history, not read directly.
        "marksOnGun": me_veh.get("marksOnGun", 0) or 0,
        "achievements": _achievements(me_veh),
        "comp7": _comp7_block(avatar, me_veh),
    }
    pts = _points_block(avatar, me_veh)
    if pts:
        block["points"] = pts        # battle-pass points, points of the base fight, piggy bank (see _points_block)
    return block, i_killed, killed_me_by


def _my_vehicles(personal, vehicles, me_id, capture, expected_values, result):
    """{"vehicles": [one dict per tank of the owner in the battle], "lives": number of in-arena vehicles of the owner}.

    ``personal`` is keyed by the compact descriptor of the tank, so a battle in which the owner respawned on other tanks has several
    entries; ``_find_personal`` keeps only one of them for the headline numbers. The list has every entry (name, class, tier and the
    numbers of that tank); it is written only when there is more than one tank. ``lives`` counts the entries of ``vehicles`` (keyed by
    the in-arena id) that belong to the owner: one per respawn."""
    out = []
    for key, v in (personal or {}).items():
        if key in ("avatar", "totalAvatars") or not isinstance(v, dict):
            continue
        if not ("damageDealt" in v or "xp" in v or "kills" in v):
            continue
        tcd = v.get("typeCompDescr") or _int(key)
        rv = roster.resolve(tcd, hints=_capture_hint(capture, str(me_id)))
        out.append({
            "typeCompDescr": tcd, "name": rv.get("name"), "userName": rv.get("userName"), "tier": rv.get("tier"),
            "class": rv.get("class"), "nation": rv.get("nation"),
            "damage": v.get("damageDealt", 0) or 0, "frags": v.get("kills", 0) or 0,
            "assistRadio": v.get("damageAssistedRadio", 0) or 0, "assistTrack": v.get("damageAssistedTrack", 0) or 0,
            "assistStun": v.get("damageAssistedStun", 0) or 0, "blocked": v.get("damageBlockedByArmor", 0) or 0,
            "shots": v.get("shots", 0) or 0, "hits": v.get("directHits", 0) or 0, "pens": v.get("piercings", 0) or 0,
            "spotted": v.get("spotted", 0) or 0, "xp": v.get("xp", 0) or 0, "originalXP": v.get("originalXP", 0) or 0,
            "credits": _credits_net(v), "survived": _survived(v),
        })
    lives = 0
    for vid, vlist in (vehicles or {}).items():
        vd = _first(vlist)
        if me_id is not None and vd.get("accountDBID") is not None and str(vd.get("accountDBID")) == str(me_id):
            lives += 1
    return {"vehicles": out if len(out) > 1 else [], "lives": lives if lives > 1 else 0}


def _comp7_block(avatar, me_veh=None):
    # bug report (2026-10-01, "в Натиске не показываются очки"): Натиск is
    # WG/Lesta's "comp7" gameplay (see bonusType 41/43 -> "Натиск" above) and
    # its rating-points delta was never captured at all - we only ever
    # parsed the ordinary damage/frags/xp fields every mode shares.
    # Field names (comp7RatingDelta/comp7Rating under personal.avatar, and
    # that "rating" = pre-battle comp7Rating + comp7RatingDelta) are taken
    # from github.com/wotstat/wotstat-analytics's onBattleResultLogger.py
    # (confirmed working real code, not a guess) - NOT yet independently
    # confirmed against this project's own real payload dump, since the one
    # real dump on hand (data/debug/first_result_dump.json) happens to be
    # from an ordinary random battle, not a Натиск one. debug.
    # dump_dict_once() below captures one real Натиск payload the next time
    # this fires, the same cautious pattern used for the service-channel
    # investigation, so this can be verified rather than trusted blind.
    if not avatar:
        return None
    delta = avatar.get("comp7RatingDelta")
    if delta is None:
        return None
    pre_rating = avatar.get("comp7Rating", 0) or 0
    try:
        from statcollector import debug
        debug.dump_dict_once("comp7Avatar", avatar)
    except Exception:
        pass
    out = {
        "ratingDelta": delta,
        "rating": pre_rating + delta,
        "qualBattleIndex": avatar.get("comp7QualBattleIndex", 0) or 0,
        "qualActive": bool(avatar.get("comp7QualActive", False)),
    }
    # what the client sends besides the delta (a research of 2026-10-20: the client has NO breakdown of the points; the server
    # computes them): the rank before the battle (rank id, division index), the place in the team by prestige, my prestige points
    try:
        rank = avatar.get("comp7Rank")
        if rank is not None:
            out["rankBefore"] = [rank[0], rank[1]]
        pos = avatar.get("fareTeamPrestigePointsPosition")
        if pos is not None:
            out["teamPos"] = pos
        if me_veh:
            pp = me_veh.get("comp7PrestigePoints")
            if pp is not None:
                out["prestige"] = pp
            ru = me_veh.get("roleSkillUsed")
            if ru is not None:
                out["roleSkillUsed"] = ru
    except Exception:
        pass
    return out


# The kinds of points a result carries besides experience and credits, found in the real answers of Вылазка / Наступление of 2026-11-20..23
# (data/debug/*_results_*.json, event_onBattleResultsReceived.json): the personal ones (the avatar part) and the tank's own (capture of the base).
# The clan and personal "очки славы" of a Спринт are NOT in the answer: they are counted by the clan service and published on the portal
# (sprint_fame.py).
_BP_KEYS = (("sum", "sumPoints"), ("avail", "availablePoints"), ("top", "bpTopPoints"), ("diff", "bpNonChapterPointsDiff"),
            ("quest", "battlePassPoints"), ("bonus", "bpBonusPoints"), ("paragon", "paragonCoins"), ("paragonChapter", "paragonChapter"))
_FORT_KEYS = (("capture", "capturePoints"), ("dropped", "droppedCapturePoints"), ("win", "winPoints"), ("resource", "resourceAbsorbed"),
              ("defended", "numDefended"), ("recovered", "numRecovered"), ("flag", "flagCapture"), ("flagSolo", "soloFlagCapture"),
              ("poi", "poiCapturedByOwnTeam"), ("captured", "vehicleNumCaptured"))


def _real(v):
    """The number in v (int / long / float, never a bool), or None; a dict like {"vehicles": {"0": 35}} (the service channel's form of the
    battle-pass points) counts as the sum of its values."""
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)) or type(v).__name__ == "long":
        return v
    if isinstance(v, dict):
        inner = v.get("vehicles") if isinstance(v.get("vehicles"), dict) else v
        got = [x for x in inner.values() if _real(x) is not None] if isinstance(inner, dict) else []
        return sum(got) if got else None
    return None


def _points_block(avatar, me_veh):
    """{"bp": {sum, avail, top, diff, quest, bonus, paragon, paragonChapter}, "fort": {capture, dropped, ...}, "piggy": n} of one battle,
    or None when the result has none of it. ``bp`` = the battle-pass points (``top`` for the battle itself, ``quest`` from the daily
    task, ``diff`` = both, ``sum`` = the account's total after the battle, ``avail`` = the part of it over the first 3000); ``fort`` =
    the points of the base fight (only what is not zero); ``piggy`` = the credits that went into the piggy bank of the premium account."""
    out = {}
    try:
        bp = {}
        for name, key in _BP_KEYS:
            v = _real((avatar or {}).get(key))
            if v is not None:
                bp[name] = v
        if bp:
            out["bp"] = bp
        fort = {}
        for name, key in _FORT_KEYS:
            v = _real((me_veh or {}).get(key))
            if v:
                fort[name] = v
        if fort:
            out["fort"] = fort
        piggy = _real((me_veh or {}).get("piggyBank"))
        if piggy:
            out["piggy"] = piggy
    except Exception:
        logs.exception("results: _points_block")
    return out or None


def _credits_gross(me_veh):
    return me_veh.get("factualCredits", me_veh.get("credits", 0)) or 0


def _sum_cost(v):
    if isinstance(v, (list, tuple)):
        return sum(x or 0 for x in v)
    return v or 0


def _credits_spent(me_veh):
    return (_sum_cost(me_veh.get("autoRepairCost"))
            + _sum_cost(me_veh.get("autoLoadCost"))
            + _sum_cost(me_veh.get("autoEquipCost"))
            + _sum_cost(me_veh.get("autoEquipBoostersCost")))


def _credits_net(me_veh):
    return _credits_gross(me_veh) - _credits_spent(me_veh)


def _mini_player(acc_dbid, players, vehicles, capture=None, id_to_account=None):
    if not acc_dbid:
        return {"accountId": None, "name": u"?", "vehicle": None, "tier": None}
    capture = capture or {}
    acc_s = str(acc_dbid)
    plr = (players.get(acc_dbid) or players.get(acc_s)
           or players.get(_int(acc_dbid)) or {})
    vd = {}
    for vlist in vehicles.values():
        cand = _first(vlist)
        if str(cand.get("accountDBID")) == acc_s:
            vd = cand
            break
    tcd = vd.get("typeCompDescr") or _tcd_from_capture(capture, acc_s)
    rv = roster.resolve(tcd, hints=_capture_hint(capture, acc_s))
    return {
        "accountId": _int(acc_dbid),
        "name": plr.get("name") or plr.get("realName") or plr.get("fakeName") or u"?",
        "realName": _real_name(plr),
        "vehicle": rv.get("name"),
        "vehicleName": rv.get("userName"),
        "tier": rv.get("tier"),
    }


_unresolved_medals_logged = set()

# Known alternate homes for the achievement factory across client versions -
# the dossier package has moved before, and unlike the map bounds vector shape
# (see battle_capture._bounding_box) we have no real dump yet to confirm which
# one this client actually needs, so we just try each and note which worked.
_ACHIEVEMENT_FACTORY_PATHS = (
    "gui.shared.gui_items.dossier.factories",
    "gui.shared.gui_items.dossier.achievement_factories",
    "gui.shared.gui_items.dossier",
)

# Real battles confirm the payload's "achievements" entries are raw numeric
# dossier ids (150, 1614, 1616, 1619, 1620, 38, 39, 521-527, ...), not string
# tokens like the "warrior"/"sniper" our sample fixture used - so the section
# name paired with the id in getAchievementFactory((section, id)) matters too,
# not just which module has the factory. Try the plausible ones; still just a
# best effort without a real client to confirm the exact dossier API.
_ACHIEVEMENT_SECTIONS = ("achievements", "achievements18", "epicAchievements", "battleAchievements")


# A real, currently-working third-party mod (SessionStatistic) resolves
# achievements correctly using a completely different path than what we'd
# been guessing all along: the personal vehicle block's "dossierPopUps" (not
# "achievements") is a list of (recordIdx, value) pairs, and recordIdx looks
# up a (section, name) *tuple* in dossiers2.custom.records.DB_ID_TO_RECORD -
# that tuple, not the raw numeric id, is what getAchievementFactory() wants.
# This would explain why every attempt at resolving a raw id directly never
# worked. Tried defensively (falls back to the old "achievements" array if
# dossierPopUps isn't there) with logging at each step, since this hasn't
# been confirmed against our own real python.log yet - only reverse-
# engineered from another mod's decompiled source.
_SKIP_RECORD_NAMES = ("maxXP", "maxFrags", "maxDamage", "markOfMastery")


def _achievements(me_veh):
    pop_ups = me_veh.get("dossierPopUps")
    if pop_ups:
        resolved = _achievements_from_pop_ups(pop_ups)
        if resolved is not None:
            return resolved
    return _achievements_from_ids(me_veh.get("achievements"))


def _achievements_from_ids(raw):
    # Every player's vehicle result block (not just "me") carries a plain
    # list of raw numeric dossier ids under "achievements" - confirmed from a
    # real payload dump. dossierPopUps (recordIdx+value pairs, resolved above)
    # is only ever present for "me", so other players' medal badges have to
    # go through this id-only path; same DB_ID_TO_RECORD lookup, just without
    # a value (fine for one-off/boolean medals - tiered records are excluded
    # via _SKIP_RECORD_NAMES either way).
    out = []
    for a in raw or []:
        token = a[0] if isinstance(a, (list, tuple)) and a else a
        d = _achievement_dict(token, _resolve_record(token), None)
        if d:
            out.append(d)
    return out


def _resolve_record(record_idx):
    """dossierPopUps/achievements numeric id -> (section, name) tuple, or None."""
    try:
        from dossiers2.custom.records import DB_ID_TO_RECORD
        return DB_ID_TO_RECORD[record_idx]
    except Exception:
        return None


def _achievement_dict(token, record_name, value):
    if record_name is not None and len(record_name) > 1 and record_name[1] in _SKIP_RECORD_NAMES:
        return None
    tid = token if not isinstance(token, (int, long)) else int(token)
    if record_name is None:
        # DB_ID_TO_RECORD didn't have this id (or isn't available at all,
        # e.g. outside a real client) - fall back to the old raw-id guessing
        # path rather than losing the medal entirely.
        return {"id": tid, "name": _achievement_name(token), "icon": None}
    return {"id": tid, "name": _achievement_name_from_record(record_name, value),
            # the record name's second element (e.g. "fighter", "duelist") is
            # also the exact filename Lesta's own CDN serves the medal's icon
            # under - confirmed live: glossary-static-cdn.lesta.ru/icons/wot/
            # current/achievement/big/<name>.png returned 200 for every medal
            # name in a real post-battle screen dump (fighter,
            # duelist, shootToKill, bonecrusher), and .../achievement/
            # markOfMastery{1..4}.png (no "big") for the class marks.
            "icon": record_name[1] if len(record_name) > 1 else None}


def _achievements_from_pop_ups(pop_ups):
    out = []
    resolved_any = False
    for record_idx, value in pop_ups:
        record_name = _resolve_record(record_idx)
        if record_name is None:
            logs.note("results: no DB_ID_TO_RECORD entry for dossierPopUps id {0!r}", record_idx)
            continue
        resolved_any = True
        d = _achievement_dict(record_idx, record_name, value)
        if d:
            out.append(d)
    if not resolved_any and pop_ups:
        return None
    logs.note("results: resolved {0}/{1} achievements from dossierPopUps",
              sum(1 for a in out if a["name"]), len(out))
    return out


def _achievement_name_from_record(record_name, value):
    # gui.shared.gui_items.dossier.getAchievementFactory(record) is the
    # confirmed-correct path (2026-09, real decompiled client source: this
    # is byte-for-byte the same call the client's own
    # gui/battle_results/reusable/shared.py::makeAchievementFromPersonal
    # makes) - still falls through to the other guessed paths below in case
    # a future client version moves it again, same as the legacy
    # _achievement_name() fallback already does.
    try:
        from gui.shared.gui_items.dossier import getAchievementFactory
        ach = getAchievementFactory(record_name).create(value=value)
        return ach.getUserName()
    except Exception:
        pass
    for modpath in _ACHIEVEMENT_FACTORY_PATHS:
        try:
            mod = __import__(modpath, fromlist=["getAchievementFactory"])
        except Exception:
            continue
        try:
            f = mod.getAchievementFactory(record_name)
            ach = f.create(value=value)
            return ach.getUserName()
        except Exception:
            continue
    if record_name not in _unresolved_medals_logged:
        _unresolved_medals_logged.add(record_name)
        logs.note("results: could not resolve achievement name for record {0!r}"
                  " via any known factory path", record_name)
    return None


def _achievement_name(token):
    for modpath in _ACHIEVEMENT_FACTORY_PATHS:
        try:
            mod = __import__(modpath, fromlist=["getAchievementFactory"])
        except Exception:
            continue
        for section in _ACHIEVEMENT_SECTIONS:
            for args in ((section, token), (token,)):
                try:
                    f = mod.getAchievementFactory(*args)
                    ach = f.create()
                    return ach.getUserName()
                except Exception:
                    continue
    if token not in _unresolved_medals_logged:
        _unresolved_medals_logged.add(token)
        logs.note("results: could not resolve achievement name for {0!r}"
                  " via any known factory path/section - dashboard will show"
                  " the raw token/id until achievements_ru.json is calibrated"
                  " for it", token)
    return None


def _result(winner_team, my_team):
    if not my_team:
        if winner_team == 0:
            return "draw"
        return "unknown"
    if winner_team == 0:
        return "draw"
    return "win" if int(winner_team) == int(my_team) else "lose"


def _real_name(plr):
    # the payload carries "name" (what the battle UI actually showed - the
    # anonymizer's fake nickname, if that player used one) and "realName"
    # (their genuine account name) as separate fields; confirmed from real
    # data that these *do* differ for an anonymized player. Only meaningful
    # to report when it actually differs from the displayed name.
    real = plr.get("realName")
    shown = plr.get("name") or plr.get("fakeName")
    if real and shown and real != shown:
        return real
    return None


def _survived(vd):
    if not vd:
        return False
    dr = vd.get("deathReason", -1)
    if dr is not None and dr >= 0:
        return False
    h = vd.get("health")
    if h is not None:
        return h > 0
    return dr < 0


def _first(vlist):
    """The per-vehicle stats dict from a ``vehicles[vid]`` value (a 1-item list)."""
    if isinstance(vlist, dict):
        return vlist
    if isinstance(vlist, (list, tuple)) and vlist and isinstance(vlist[0], dict):
        return vlist[0]
    return {}


def _assist(vd):
    return ((vd.get("damageAssistedRadio", 0) or 0)
            + (vd.get("damageAssistedTrack", 0) or 0)
            + (vd.get("damageAssistedStun", 0) or 0)
            + (vd.get("damageAssistedInspire", 0) or 0)
            + (vd.get("damageAssistedSmoke", 0) or 0))


def _int_or_none(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def _tcd_from_capture(capture, acc_dbid_s):
    return (capture.get("accountToTcd", {}) or {}).get(acc_dbid_s)


def _capture_hint(capture, acc_dbid_s):
    return (capture.get("accountHints", {}) or {}).get(acc_dbid_s)


def _isint(v):
    try:
        int(v)
        return True
    except (TypeError, ValueError):
        return False


def _int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return v


try:
    long
except NameError:  # py3 self-test
    long = int
