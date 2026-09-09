# -*- coding: utf-8 -*-
"""Collects the bits of battle context that are *not* present in the post-battle
results payload: the arena roster (vehicleID <-> account), my spawn position and
a best-effort spawn-point number.

Everything here is guarded; if the client internals differ the capture just ends
up partially filled and ``results.parse`` copes with the missing keys.
"""

import time

from statcollector import logs

# arenaUniqueID -> capture dict
_captures = {}
_current_uid = None


def get(arena_unique_id):
    if arena_unique_id in _captures:
        return _captures[arena_unique_id]
    if _current_uid is not None:
        return _captures.get(_current_uid)
    return None


def latest():
    return _captures.get(_current_uid) if _current_uid is not None else None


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
    }


def _on_become_player():
    global _current_uid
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
        uid = cap["arenaUniqueID"] or int(time.time())
        _current_uid = uid
        _captures[uid] = cap
        logs.note("battle_capture: new arena {0}".format(uid))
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
        logs.note("battle_capture: roster of {0} vehicles".format(len(vehicles)))
        BigWorld.callback(3.0, _capture_spawn)
    except Exception:
        logs.exception("battle_capture: _on_avatar_ready")


def _on_period_change(*args):
    try:
        _capture_spawn()
    except Exception:
        pass


def _capture_spawn():
    try:
        import BigWorld
        player = BigWorld.player()
        cap = latest()
        if cap is None:
            return
        pos = None
        try:
            pos = player.getOwnVehiclePosition()
        except Exception:
            pass
        if pos is None:
            vid = getattr(player, "playerVehicleID", None)
            ent = BigWorld.entity(vid) if vid else None
            pos = getattr(ent, "position", None)
        if pos is None:
            return
        cap["spawnPos"] = [round(pos[0], 1), round(pos[1], 1), round(pos[2], 1)]
        cap["spawnPoint"] = _spawn_point_number(player, pos, cap.get("team"))
    except Exception:
        logs.exception("battle_capture: _capture_spawn")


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


def forget(arena_unique_id):
    _captures.pop(arena_unique_id, None)
