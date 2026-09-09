# -*- coding: utf-8 -*-
"""Battle-side capture.

Two jobs:

1. Context missing from the post-battle payload - the arena roster
   (vehicleID <-> account), spawn position, spawn-point number, map bounds.
2. A live stream for heat-maps and the battle timeline - the player's route
   (t, x, z, hp) sampled once a second, plus the arena kill feed with positions.

Everything is guarded and gated by ``config.enable_battle_tracking``; if a
client internal differs the capture just ends up partially filled and
``results.parse`` / the dashboard cope with the missing keys.
"""

import time

from statcollector import config
from statcollector import logs

# arenaUniqueID -> capture dict
_captures = {}
_current_uid = None
_tick_gen = 0          # invalidates stale BigWorld.callback ticks
_battle_start_mono = 0.0


def get(arena_unique_id):
    if arena_unique_id in _captures:
        return _captures[arena_unique_id]
    if _current_uid is not None:
        return _captures.get(_current_uid)
    return None


def latest():
    return _captures.get(_current_uid) if _current_uid is not None else None


def forget(arena_unique_id):
    _captures.pop(arena_unique_id, None)


def install():
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onAvatarReady += _on_avatar_ready
        g_playerEvents.onAvatarBecomePlayer += _on_become_player
        g_playerEvents.onArenaPeriodChange += _on_period_change
        logs.note("battle_capture: hooks installed")
    except Exception:
        logs.exception("battle_capture: could not install hooks")


def remove():
    global _tick_gen
    _tick_gen += 1
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onAvatarReady -= _on_avatar_ready
        g_playerEvents.onAvatarBecomePlayer -= _on_become_player
        g_playerEvents.onArenaPeriodChange -= _on_period_change
    except Exception:
        pass


def _new_capture():
    return {
        "arenaUniqueID": None,
        "arenaTypeID": None,
        "startedAt": int(time.time()),
        "team": None,
        "playerVehicleID": None,
        "vehicleIdToAccount": {},
        "accountToTcd": {},
        "accountHints": {},
        "spawnPos": None,
        "spawnPoint": None,
        "geometry": None,
        "mapBounds": None,          # [[minX,minZ],[maxX,maxZ]]
        "route": [],                # [[t, x, z, hpRatio], ...]
        "kills": [],                # [{t, victimAcc, attackerAcc, victimPos, attackerPos, mine}]
        "deathAt": None,
        "myMaxHealth": None,
    }


# ---------------------------------------------------------------------------
# lifecycle
# ---------------------------------------------------------------------------

def _on_become_player():
    global _current_uid, _tick_gen, _battle_start_mono
    try:
        import BigWorld
        player = BigWorld.player()
        cap = _new_capture()
        cap["playerVehicleID"] = getattr(player, "playerVehicleID", None)
        arena = getattr(player, "arena", None)
        if arena is not None:
            cap["arenaUniqueID"] = getattr(arena, "arenaUniqueID", None)
            at = getattr(arena, "arenaType", None)
            cap["arenaTypeID"] = getattr(at, "id", None)
            cap["geometry"] = (getattr(at, "geometryName", None)
                               or getattr(at, "geometry", None))
            cap["mapBounds"] = _bounding_box(at)
        uid = cap["arenaUniqueID"] or int(time.time())
        _current_uid = uid
        _captures[uid] = cap
        _tick_gen += 1
        _battle_start_mono = time.time()
        logs.note("battle_capture: new arena {0}", uid)
    except Exception:
        logs.exception("battle_capture: _on_become_player")


def _on_avatar_ready():
    try:
        import BigWorld
        player = BigWorld.player()
        cap = latest() or _new_capture()
        arena = getattr(player, "arena", None)
        if arena is None:
            return
        cap["team"] = getattr(player, "team", cap.get("team"))
        vehicles = getattr(arena, "vehicles", {}) or {}
        for vid, info in vehicles.items():
            acc = info.get("accountDBID")
            if acc is None:
                continue
            cap["vehicleIdToAccount"][str(vid)] = str(acc)
            vt = info.get("vehicleType")
            tcd = _tcd_of(vt)
            if tcd is not None:
                cap["accountToTcd"][str(acc)] = tcd
            hint = _hint_of(vt)
            if hint:
                cap["accountHints"][str(acc)] = hint
        logs.note("battle_capture: roster of {0} vehicles", len(vehicles))

        if config.get("enable_battle_tracking", True):
            try:
                arena.onVehicleKilled += _on_vehicle_killed
            except Exception:
                logs.exception("battle_capture: onVehicleKilled hook failed")
            BigWorld.callback(2.0, _make_tick(_tick_gen))
        BigWorld.callback(3.0, _capture_spawn)
    except Exception:
        logs.exception("battle_capture: _on_avatar_ready")


def _on_period_change(*args):
    try:
        _capture_spawn()
    except Exception:
        pass
    # stop sampling once the battle is over
    try:
        from constants import ARENA_PERIOD
        import BigWorld
        if getattr(BigWorld.player().arena, "period", None) == ARENA_PERIOD.AFTERBATTLE:
            global _tick_gen
            _tick_gen += 1
    except Exception:
        pass


# ---------------------------------------------------------------------------
# live stream
# ---------------------------------------------------------------------------

def _make_tick(gen):
    def _tick():
        _sample(gen)
    return _tick


def _sample(gen):
    if gen != _tick_gen:
        return  # superseded (battle ended / new battle)
    try:
        import BigWorld
        player = BigWorld.player()
        cap = latest()
        if cap is None:
            return
        dt = float(config.get("route_sample_seconds", 1.0) or 1.0)
        maxp = int(config.get("route_max_points", 900) or 900)

        pos = _own_pos(player)
        hp = _own_hp_ratio(player, cap)
        if pos is not None and len(cap["route"]) < maxp:
            t = round(time.time() - _battle_start_mono, 1)
            cap["route"].append([t, round(pos[0], 1), round(pos[2], 1),
                                 round(hp, 3) if hp is not None else None])
        if len(cap["route"]) < maxp:
            BigWorld.callback(dt, _make_tick(gen))
    except Exception:
        logs.exception("battle_capture: _sample")


def _on_vehicle_killed(victim_id, attacker_id, *rest):
    try:
        import BigWorld
        cap = latest()
        if cap is None:
            return
        my_vid = cap.get("playerVehicleID")
        t = round(time.time() - _battle_start_mono, 1)
        i2a = cap.get("vehicleIdToAccount", {})
        rec = {
            "t": t,
            "victimAcc": i2a.get(str(victim_id)),
            "attackerAcc": i2a.get(str(attacker_id)),
            "victimPos": _entity_xz(victim_id),
            "attackerPos": _entity_xz(attacker_id),
            "mine": (attacker_id == my_vid),
            "iDied": (victim_id == my_vid),
        }
        cap["kills"].append(rec)
        if rec["iDied"]:
            cap["deathAt"] = t
    except Exception:
        logs.exception("battle_capture: _on_vehicle_killed")


def _own_pos(player):
    for getter in ("getOwnVehiclePosition",):
        try:
            p = getattr(player, getter)()
            if p is not None:
                return p
        except Exception:
            pass
    try:
        import BigWorld
        ent = BigWorld.entity(player.playerVehicleID)
        return getattr(ent, "position", None)
    except Exception:
        return None


def _own_hp_ratio(player, cap):
    try:
        import BigWorld
        ent = BigWorld.entity(player.playerVehicleID)
        hp = getattr(ent, "health", None)
        mx = getattr(ent, "maxHealth", None) or cap.get("myMaxHealth")
        if mx and cap.get("myMaxHealth") is None:
            cap["myMaxHealth"] = mx
        if hp is not None and mx:
            return max(0.0, min(1.0, float(hp) / float(mx)))
    except Exception:
        pass
    return None


def _entity_xz(vid):
    try:
        import BigWorld
        p = getattr(BigWorld.entity(vid), "position", None)
        if p is not None:
            return [round(p[0], 1), round(p[2], 1)]
    except Exception:
        pass
    return None


# ---------------------------------------------------------------------------
# spawn / geometry helpers
# ---------------------------------------------------------------------------

def _capture_spawn():
    try:
        import BigWorld
        player = BigWorld.player()
        cap = latest()
        if cap is None:
            return
        pos = _own_pos(player)
        if pos is None:
            return
        cap["spawnPos"] = [round(pos[0], 1), round(pos[1], 1), round(pos[2], 1)]
        cap["spawnPoint"] = _spawn_point_number(player, pos, cap.get("team"))
    except Exception:
        logs.exception("battle_capture: _capture_spawn")


def _bounding_box(arena_type):
    for attr in ("boundingBox", "boundingBoxSize", "spaceBounds"):
        try:
            bb = getattr(arena_type, attr, None)
            if bb and len(bb) == 2 and len(bb[0]) == 2:
                return [[float(bb[0][0]), float(bb[0][1])],
                        [float(bb[1][0]), float(bb[1][1])]]
        except Exception:
            pass
    return None


def _spawn_point_number(player, pos, team):
    try:
        at = player.arena.arenaType
        groups = getattr(at, "teamSpawnPoints", None) or getattr(at, "teamBasePositions", None)
        if not groups:
            return None
        best = (None, 1e18)
        for team_idx, pts in enumerate(groups):
            for p in (pts or []):
                d = (p[0] - pos[0]) ** 2 + (p[-1] - pos[-1]) ** 2
                if d < best[1]:
                    best = (team_idx + 1, d)
        return best[0]
    except Exception:
        return None


def _tcd_of(vt):
    try:
        return vt.type.compactDescr
    except Exception:
        pass
    try:
        return vt.compactDescr
    except Exception:
        return None


def _hint_of(vt):
    try:
        t = vt.type
        tags = set(getattr(t, "tags", ()) or ())
        cls = None
        for c in ("lightTank", "mediumTank", "heavyTank", "AT-SPG", "SPG"):
            if c in tags:
                cls = c
                break
        return {"name": getattr(t, "name", None), "tier": getattr(t, "level", None), "class": cls}
    except Exception:
        return None
