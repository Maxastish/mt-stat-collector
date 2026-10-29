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

import json
import os
import time

from statcollector import collect
from statcollector import config
from statcollector import logs
from statcollector import paths

# arenaUniqueID -> capture dict
_captures = {}
_current_uid = None
_tick_gen = 0          # invalidates stale BigWorld.callback ticks
_battle_start_mono = 0.0


def want(cap, item):
    """Does this battle record the item (collect.py)? A capture without the snapshot (an old checkpoint) records everything."""
    return bool((cap or {}).get("collect", {}).get(item, True))


def get(arena_unique_id):
    if arena_unique_id in _captures:
        return _captures[arena_unique_id]
    cp = load_checkpoint(arena_unique_id) if arena_unique_id else None
    if cp is not None:
        return cp
    if _current_uid is not None:
        return _captures.get(_current_uid)
    return None


def get_exact(arena_unique_id):
    """The capture of exactly this arena (``get`` falls back to the current
    battle's, which is wrong when the results of an older battle arrive)."""
    cap = _captures.get(arena_unique_id)
    if cap is None and arena_unique_id:
        cap = load_checkpoint(arena_unique_id)   # the game was closed mid-battle: the last checkpoint on disk
    return cap


def latest():
    return _captures.get(_current_uid) if _current_uid is not None else None


def pending():
    # Every arenaUniqueID still sitting in _captures represents a battle
    # whose results were never successfully handed to _handle() (a
    # successful save calls forget(uid) to clean it up) - so this is every
    # "abandoned" battle still waiting for a deferred result, not just the
    # most recent one. Real bug (2026-09): main._check_abandoned_battle()
    # used to only ever look at latest() (== _captures[_current_uid]), so
    # leaving battle A early, then playing battle B to completion, moved
    # _current_uid to B and silently stopped retrying A forever.
    return list(_captures.keys())


def forget(arena_unique_id):
    _captures.pop(arena_unique_id, None)
    drop_checkpoint(arena_unique_id)


# ---------------------------------------------------------------------------
# checkpoint of the live capture
#
# The capture lives in memory. A player who leaves the battle and closes the game loses it, and the battle was then saved from the
# service-channel summary alone (no route, no shots, no damage: "practically nothing", 2026-10-26). So the capture is written to
# data/live/<arenaUniqueID>.json every _CHECKPOINT_EVERY seconds and once more when the mod is removed; whoever asks for the capture
# of an arena that is not in memory (get / get_exact) gets that file. It is deleted when the battle is saved (forget).
# ---------------------------------------------------------------------------

_CHECKPOINT_EVERY = 25.0
_CHECKPOINT_MAX_AGE = 10 * 86400

# The caps of the series were sized for a 15-minute random battle. A Линия фронта battle runs 20-26 minutes (30 v 30, several lives, a
# new vehicle at each respawn): at the old 900 the route, the allies, the enemy spots, the FPS / HP ticks all stopped at 15:00. The
# floors apply even when config.json still carries the old default; a normal battle ends long before them, so it costs nothing there.
_ROUTE_FLOOR = 2400        # seconds of route / positions sampled (the tick stops at this many points)
_SHOTS_FLOOR = 600


def _cap_setting(key, old_default, floor):
    """The cap from config.json; a value equal to the old default (what the installer wrote into every config.json) means "not
    chosen by hand" and gets the higher floor, any other value is the user's own and is kept."""
    try:
        v = int(config.get(key, old_default) or old_default)
    except (TypeError, ValueError):
        v = old_default
    return floor if v == old_default else v
_cp_last = 0.0


def _cp_path(uid):
    return os.path.join(paths.sub("live"), "%s.json" % uid)


def save_checkpoint(cap=None, force=False):
    global _cp_last
    try:
        cap = cap if cap is not None else latest()
        if cap is None or not cap.get("arenaUniqueID"):
            return
        now = time.time()
        if not force and now - _cp_last < _CHECKPOINT_EVERY:
            return
        _cp_last = now
        cap["elapsed"] = round(now - _battle_start_mono, 1) if _battle_start_mono else None
        blob = json.dumps({"v": 1, "uid": str(cap["arenaUniqueID"]), "saved": int(now), "cap": cap},
                          separators=(",", ":"), default=str)
        if not isinstance(blob, bytes):
            blob = blob.encode("utf-8")
        p = _cp_path(cap["arenaUniqueID"])
        tmp = p + ".tmp"
        with open(tmp, "wb") as fh:
            fh.write(blob)
        if os.path.isfile(p):
            os.remove(p)
        os.rename(tmp, p)
    except Exception:
        logs.exception("battle_capture: save_checkpoint")


def load_checkpoint(uid):
    """The capture dict of an arena as it was at the last checkpoint, or None."""
    try:
        p = _cp_path(uid)
        if not os.path.isfile(p):
            return None
        with open(p, "rb") as fh:
            d = json.loads(fh.read().decode("utf-8"))
        cap = d.get("cap")
        if isinstance(cap, dict):
            cap["fromCheckpoint"] = int(d.get("saved") or 0)
            return cap
    except Exception:
        logs.exception("battle_capture: load_checkpoint")
    return None


def drop_checkpoint(uid):
    try:
        if uid:
            p = _cp_path(uid)
            if os.path.isfile(p):
                os.remove(p)
    except Exception:
        pass


def purge_checkpoints():
    """At start: checkpoints nobody asked for in ten days are gone (a battle whose results never came)."""
    try:
        d = paths.sub("live")
        now = time.time()
        for name in os.listdir(d):
            fp = os.path.join(d, name)
            if now - os.path.getmtime(fp) > _CHECKPOINT_MAX_AGE:
                os.remove(fp)
    except Exception:
        pass


def install():
    purge_checkpoints()
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onAvatarReady += _on_avatar_ready
        g_playerEvents.onAvatarBecomePlayer += _on_become_player
        g_playerEvents.onArenaPeriodChange += _on_period_change
        g_playerEvents.onShowShooterTracer += _on_show_shooter_tracer
        logs.note("battle_capture: hooks installed")
    except Exception:
        logs.exception("battle_capture: could not install hooks")


def remove():
    global _tick_gen
    save_checkpoint(force=True)   # the game is closing: whatever battle is running keeps its last state
    _tick_gen += 1
    _unhook_observed()
    try:
        from statcollector import capture_extras
        capture_extras.stop()
    except Exception:
        pass
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onAvatarReady -= _on_avatar_ready
        g_playerEvents.onAvatarBecomePlayer -= _on_become_player
        g_playerEvents.onArenaPeriodChange -= _on_period_change
        g_playerEvents.onShowShooterTracer -= _on_show_shooter_tracer
    except Exception:
        pass


def _new_capture():
    return {
        "arenaUniqueID": None,
        "arenaTypeID": None,
        "startedAt": int(time.time()),
        "team": None,
        "playerVehicleID": None,
        "accountId": None,          # the account that PLAYS this battle (text dbid), written at avatar ready: results
                                    # of an early exit are pulled after logging into another account (see accounts.py)
        "vehicleIdToAccount": {},
        "vehicleIdToTeam": {},
        "accountToTcd": {},
        "accountHints": {},
        "accountNames": {},         # accountId(str) -> {"name", "clan"} from arena.vehicles; lets a battle
                                    # saved from the service-channel summary (no full results) still show a roster
        "spawnPos": None,
        "spawnPoint": None,
        "geometry": None,
        "mapBounds": None,          # [[minX,minZ],[maxX,maxZ]]
        "basePositions": None,      # {"bases": [{"team":1,"id":0,"pos":[x,z]}, ...], "neutral": [[x,z], ...]}
        "route": [],                # [[t, x, z, hpRatio], ...]
        "allyRoutes": {},           # accountId(str) -> [[t, x, z], ...] - allies are always visible
        "enemySpots": {},          # accountId(str) -> [[t, x, z], ...] - only while actually spotted
        "kills": [],                # [{t, victimAcc, attackerAcc, victimPos, attackerPos, mine}]
        "shots": [],                 # [[t, x, z], ...] - every shot *I* fired (hit or miss,
                                      # lethal or not); see _on_show_shooter_tracer below for
                                      # why this is scoped to my own vehicle only, not everyone's.
        "deathAt": None,
        "observedBy": [],           # [[t_on, t_off], ...] intervals in which the ENEMY sees MY vehicle (FE5); t_off None = open
        "markBefore": None,         # {"marks","pct","avg","style","src","at"} of my tank when the battle loaded (mark_state.py)
        "myMaxHealth": None,
        "lastPos": {},              # vehicleID(str) -> [x, z], refreshed each tick
        "collect": {},              # item id -> bool: what this battle records (collect.py, decided when the battle loads)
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
        try:
            cap["collect"] = collect.battle_snapshot()
        except Exception:
            logs.exception("battle_capture: collect snapshot")
        try:
            from statcollector import results as _results
            cap["gameVersion"] = _results._client_version()
        except Exception:
            pass
        cap["playerVehicleID"] = getattr(player, "playerVehicleID", None)
        arena = getattr(player, "arena", None)
        if arena is not None:
            cap["arenaUniqueID"] = getattr(arena, "arenaUniqueID", None)
            at = getattr(arena, "arenaType", None)
            cap["arenaTypeID"] = getattr(at, "id", None)
            cap["geometry"] = (getattr(at, "geometryName", None)
                               or getattr(at, "geometry", None))
            cap["mapBounds"] = _bounding_box(at)
            cap["basePositions"] = _read_base_positions(at)
        _unhook_observed()
        try:
            from statcollector import capture_extras
            capture_extras.stop()      # the previous battle's controllers are gone: drop its subscriptions
        except Exception:
            pass
        uid = cap["arenaUniqueID"] or int(time.time())
        _current_uid = uid
        _captures[uid] = cap
        _tick_gen += 1
        _battle_start_mono = time.time()
        logs.note("battle_capture: new arena {0} geometry={1} bounds={2}",
                  uid, cap.get("geometry"), cap.get("mapBounds"))
    except Exception:
        logs.exception("battle_capture: _on_become_player")


def _refresh_roster(cap, player):
    # arena.vehicles doesn't necessarily list the full enemy roster right
    # away in every mode - confirmed from real data (2026-09) that every
    # Comp7 (7v7) and Вылазка/assault2 (7v7) battle ended up with a fully
    # empty enemySpots heat-map despite allyRoutes populating correctly,
    # while every standard 15v15 battle worked fine. Re-reading arena.vehicles
    # on every tick (not just once at onAvatarReady) instead of a one-shot
    # snapshot means any enemy revealed mid-battle still gets picked up into
    # vehicleIdToAccount/vehicleIdToTeam, which is what _refresh_last_positions
    # iterates to decide who to even attempt a live position lookup for.
    try:
        arena = getattr(player, "arena", None)
        if arena is None:
            return None
        my_account = _my_account_id(player)
        vehicles = getattr(arena, "vehicles", {}) or {}
        for vid, info in vehicles.items():
            acc = info.get("accountDBID")
            # real accountDBIDs are always positive - confirmed from real
            # data (2026-09) that `arena.vehicles` can contain an entry
            # with accountDBID literally 0 (mostly seen in Comp7/Натиск
            # battles), which the old `is None` check let straight through
            # and into allyRoutes/enemySpots under a fake "player 0" that
            # polluted the heat-maps for the whole match. Root cause of
            # what that vehicle actually *is* isn't confirmed yet - log it
            # once per arena (vehicleType, if any) instead of guessing.
            if not acc:
                if vid not in cap.setdefault("_zeroAccVids", set()):
                    cap["_zeroAccVids"].add(vid)
                    logs.note("battle_capture: vehicle {0} has accountDBID={1!r} (vehicleType={2!r}) - skipped, not a real account",
                              vid, acc, info.get("vehicleType"))
                continue
            cap["vehicleIdToAccount"][str(vid)] = str(acc)
            vteam = info.get("team")
            if vteam is not None:
                cap["vehicleIdToTeam"][str(vid)] = str(vteam)
            if my_account is not None and str(acc) == str(my_account):
                # cross-checked against the same roster dict onVehicleKilled's
                # victim/attacker ids come from, more reliable than trusting
                # player.playerVehicleID's type/value matches that id space
                cap["playerVehicleID"] = vid
            try:
                cap["accountNames"][str(acc)] = {"name": info.get("name") or info.get("fakeName"),
                                                 "clan": info.get("clanAbbrev")}
            except Exception:
                pass
            vt = info.get("vehicleType")
            tcd = _tcd_of(vt)
            if tcd is not None:
                cap["accountToTcd"][str(acc)] = tcd
            hint = _hint_of(vt)
            if hint:
                cap["accountHints"][str(acc)] = hint
        return vehicles
    except Exception:
        logs.exception("battle_capture: _refresh_roster")
        return None


def _on_avatar_ready():
    try:
        import BigWorld
        player = BigWorld.player()
        cap = latest() or _new_capture()
        arena = getattr(player, "arena", None)
        if arena is None:
            return
        cap["team"] = getattr(player, "team", cap.get("team"))
        _capture_owner(cap, player)
        vehicles = _refresh_roster(cap, player) or {}
        logs.note("battle_capture: roster of {0} vehicles, playerVehicleID={1!r}",
                  len(vehicles), cap.get("playerVehicleID"))
        _capture_mark_before(cap, vehicles, 0)

        if config.get("enable_battle_tracking", True):
            try:
                arena.onVehicleKilled += _on_vehicle_killed
                logs.note("battle_capture: onVehicleKilled hook installed")
            except Exception:
                logs.exception("battle_capture: onVehicleKilled hook failed")
            BigWorld.callback(2.0, _make_tick(_tick_gen))
            _hook_observed(cap)
            try:
                from statcollector import capture_extras
                capture_extras.start(cap)
            except Exception:
                logs.exception("battle_capture: capture_extras.start")
        BigWorld.callback(3.0, _capture_spawn)
    except Exception:
        logs.exception("battle_capture: _on_avatar_ready")


def _capture_owner(cap, player):
    """Remember WHO plays this battle (cap["accountId"], text dbid) while it is certain - at avatar ready the garage's
    login is still the account that entered the battle. Never overwritten later: an early-exit battle is pulled after
    the user logged into another account, and that login must not become its owner (results.parse prefers this)."""
    try:
        if cap.get("accountId"):
            return
        from statcollector import accounts
        acc = accounts.norm(_my_account_id(player))
        if acc:
            cap["accountId"] = acc
        else:
            logs.warn("battle_capture: owner account of this battle could not be resolved")
    except Exception:
        logs.exception("battle_capture: _capture_owner")


def _my_tcd(cap, vehicles):
    """typeCompDescr (intCD) of the tank I am playing: roster entry of my own vehicle first, then the
    account -> tcd map, then whatever the garage had selected."""
    vid = cap.get("playerVehicleID")
    info = None
    try:
        info = (vehicles or {}).get(vid)
        if info is None:
            for k, v in (vehicles or {}).items():
                if str(k) == str(vid):
                    info = v
                    break
    except Exception:
        info = None
    tcd = None
    try:
        if info is not None:
            tcd = _tcd_of(info.get("vehicleType"))
    except Exception:
        tcd = None
    if tcd is None:
        try:
            tcd = (cap.get("accountToTcd") or {}).get(str(_my_account_id(None)))
        except Exception:
            tcd = None
    if tcd is None:
        try:
            from CurrentVehicle import g_currentVehicle
            tcd = g_currentVehicle.item.intCD
        except Exception:
            tcd = None
    return tcd


def _capture_mark_before(cap, vehicles, attempt):
    """Record the gun-mark state of my tank as the battle loads (markBefore, see mark_state.py). Read once, before the
    battle's own result can change the dossier; one retry a few seconds later when the first read found nothing
    (client data not synced yet). Never raises and does no more than a handful of cached lookups."""
    try:
        old = cap.get("markBefore")
        if old and (old.get("marks") is not None or old.get("pct") is not None):
            return
        from statcollector import mark_state
        tcd = _my_tcd(cap, vehicles)
        got = mark_state.read_before(tcd) if tcd else None
        if got is not None and (got.get("marks") is not None or got.get("pct") is not None or not old):
            cap["markBefore"] = got
        have = cap.get("markBefore")
        logs.note("battle_capture: markBefore tcd={0!r} -> {1!r} (attempt {2})", tcd, have, attempt)
        usable = bool(have) and (have.get("marks") is not None or have.get("pct") is not None)
        if not usable and attempt < 1:
            import BigWorld
            BigWorld.callback(5.0, _make_mark_retry(cap))
    except Exception:
        logs.exception("battle_capture: _capture_mark_before")


def _make_mark_retry(cap):
    def _retry():
        try:
            if cap is not latest():
                return        # another battle started meanwhile: do not read the wrong tank into this one
            import BigWorld
            player = BigWorld.player()
            vehicles = getattr(getattr(player, "arena", None), "vehicles", None) or {}
            _capture_mark_before(cap, vehicles, 1)
        except Exception:
            logs.exception("battle_capture: mark_before retry")
    return _retry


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
            _obs_set(False)
            _unhook_observed()
            try:
                from statcollector import capture_extras
                capture_extras.stop()
            except Exception:
                pass
    except Exception:
        pass


# ---------------------------------------------------------------------------
# FE5: when the enemy sees MY vehicle (VEHICLE_VIEW_STATE.OBSERVED_BY_ENEMY, the "sixth sense" lamp's own signal).
# Only my car: the client has no such state for allies. The event fires on change only, so the open interval is closed
# by hand at my death and at the end of the battle.
# ---------------------------------------------------------------------------

_OBSERVED_BY_ENEMY = 4096      # gui.battle_control.battle_constants.VEHICLE_VIEW_STATE.OBSERVED_BY_ENEMY
_obs_ctrl = None
_obs_open = None


def _hook_observed(cap, attempt=0):
    global _obs_ctrl, _obs_open
    try:
        if _obs_ctrl is not None or not want(cap, "observed"):
            return
        from helpers import dependency
        from skeletons.gui.battle_session import IBattleSessionProvider
        provider = dependency.instance(IBattleSessionProvider)
        ctrl = getattr(getattr(provider, "shared", None), "vehicleState", None)
        if ctrl is None:
            if attempt < 5:
                import BigWorld
                BigWorld.callback(2.0, lambda: _hook_observed(cap, attempt + 1))
            return
        _obs_open = None
        ctrl.onVehicleStateUpdated += _on_vehicle_state
        _obs_ctrl = ctrl
        logs.note("battle_capture: observed-by-enemy hook installed")
        try:
            import BigWorld
            ent = BigWorld.entity(cap.get("playerVehicleID"))
            if getattr(ent, "sixthSenseState", False):
                _obs_set(True)   # already seen when the hook went in (the event only reports changes)
        except Exception:
            pass
    except Exception:
        logs.exception("battle_capture: _hook_observed")


def _unhook_observed():
    global _obs_ctrl, _obs_open
    try:
        if _obs_ctrl is not None:
            _obs_ctrl.onVehicleStateUpdated -= _on_vehicle_state
    except Exception:
        pass
    _obs_ctrl = None
    _obs_open = None


def _on_vehicle_state(state_id, value=None, *rest):
    try:
        if state_id == _OBSERVED_BY_ENEMY:
            _obs_set(bool(value))
    except Exception:
        logs.exception("battle_capture: _on_vehicle_state")


def _obs_set(on):
    global _obs_open
    try:
        cap = latest()
        if cap is None:
            return
        t = round(time.time() - _battle_start_mono, 1)
        lst = cap.setdefault("observedBy", [])
        if on and _obs_open is None:
            _obs_open = [t, None]
            lst.append(_obs_open)
        elif not on and _obs_open is not None:
            _obs_open[1] = t
            _obs_open = None
    except Exception:
        logs.exception("battle_capture: _obs_set")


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
        maxp = _cap_setting("route_max_points", 900, _ROUTE_FLOOR)

        my_vid = cap.get("playerVehicleID")
        pos = _own_pos(player, my_vid)
        hp = _own_hp_ratio(player, cap, my_vid)
        # stop the moment I die: once dead there is nothing left of mine to
        # sample, and continuing to poll leaves the door open for whatever
        # the client's post-mortem spectator camera is currently following
        # to leak in as a false continuation of "my" route (see the vid
        # freeze in _own_pos/_own_hp_ratio below for the other half of this).
        if pos is not None and want(cap, "route") and len(cap["route"]) < maxp and cap.get("deathAt") is None:
            t = round(time.time() - _battle_start_mono, 1)
            cap["route"].append([t, round(pos[0], 1), round(pos[2], 1),
                                 round(hp, 3) if hp is not None else None])
        _refresh_roster(cap, player)
        _refresh_last_positions(cap)
        try:
            from statcollector import capture_extras
            capture_extras.tick(cap, round(time.time() - _battle_start_mono, 1))
        except Exception:
            logs.exception("battle_capture: capture_extras.tick")
        save_checkpoint(cap)
        if len(cap["route"]) < maxp:
            BigWorld.callback(dt, _make_tick(gen))
    except Exception:
        logs.exception("battle_capture: _sample")


def _refresh_last_positions(cap):
    # Snapshot every known vehicle's position once a second so kill-feed
    # lookups have somewhere to fall back to: by the time onVehicleKilled
    # actually delivers, the victim's (and sometimes the attacker's) entity
    # can already be unlinked from the scene, so BigWorld.entity(vid) comes
    # back None and the kill/death spot is silently dropped from both the
    # per-battle route drawing and the per-map heat-map.
    #
    # Same tick, same live entity lookup, also builds ally/enemy heat-map
    # data "purely from the map markers" (no extra game API): allies are
    # rendered client-side at all times so this gives full ally routes for
    # free, and enemies only resolve here while actually spotted, which is
    # exactly the "where were enemies spotted" signal on its own.
    lp = cap.setdefault("lastPos", {})
    i2a = cap.get("vehicleIdToAccount") or {}
    i2t = cap.get("vehicleIdToTeam") or {}
    my_vid = str(cap.get("playerVehicleID"))
    my_team = i2t.get(my_vid)  # looked up from the same dict as everyone
    # else's team, instead of cap["team"] (a differently-sourced live value
    # that turned out to use a different convention for my_team - see the
    # results.py my_team fix), so ally/enemy classification can't suffer the
    # same mismatch.
    t = round(time.time() - _battle_start_mono, 1)
    maxp = _cap_setting("route_max_points", 900, _ROUTE_FLOOR)
    for vid_str, acc in i2a.items():
        try:
            vid = int(vid_str)
        except (TypeError, ValueError):
            vid = vid_str
        xz = _entity_xz_live(vid)
        if xz is None:
            # outside the client's draw distance there is no entity; the minimap still has the position (task BG5)
            xz = _arena_xz(vid)
            if xz is None:
                continue
            cap["arenaPosCount"] = cap.get("arenaPosCount", 0) + 1
            if cap["arenaPosCount"] in (1, 10, 100):
                logs.note("battle_capture: {0} positions from arena.positions so far (vid {1} -> {2})",
                          cap["arenaPosCount"], vid_str, xz)
        lp[vid_str] = xz
        if vid_str == my_vid:
            continue  # already tracked via cap["route"]
        bucket_name = "allyRoutes" if (my_team is not None and i2t.get(vid_str) == my_team) else "enemySpots"
        if not want(cap, "ally_routes" if bucket_name == "allyRoutes" else "enemy_spots"):
            continue
        bucket = cap[bucket_name].setdefault(acc, [])
        if len(bucket) < maxp:
            bucket.append([t, xz[0], xz[1]])


def _on_vehicle_killed(victim_id, attacker_id, *rest):
    try:
        import BigWorld
        cap = latest()
        if cap is None:
            return
        my_vid = cap.get("playerVehicleID")
        t = round(time.time() - _battle_start_mono, 1)
        i2a = cap.get("vehicleIdToAccount", {})
        # str()-normalized: confirmed from 20 real battles that a raw ==
        # compare here never matches (mine/iDied were always False, even in
        # battles with real frags/deaths) - attacker_id/victim_id from this
        # event and cap["playerVehicleID"] apparently aren't the same Python
        # type, same as why every other vehicle-id comparison in this file
        # (i2a lookups, _entity_xz's lastPos cache) already goes through str().
        rec = {
            "t": t,
            "victimAcc": i2a.get(str(victim_id)),
            "attackerAcc": i2a.get(str(attacker_id)),
            # raw vehicle ids, kept alongside the (possibly-unresolved) account
            # ids above specifically for players with WG's "скрыть боевую
            # статистику" enabled: _refresh_roster never adds them to i2a at
            # all, since arena.vehicles genuinely reports accountDBID==0 for
            # them for the whole live battle (confirmed real data) - so
            # victimAcc/attackerAcc above come back None and
            # there is no way to recover them from anything available here.
            # The post-battle results payload has no such restriction
            # (results.parse()'s vid_to_acc, built from the final "vehicles"
            # block) - keeping the raw id lets results._death_time_by_acc()
            # re-resolve the account after the battle instead of losing the
            # death timestamp for good.
            "victimVid": str(victim_id),
            "attackerVid": str(attacker_id),
            "victimPos": _entity_xz(cap, victim_id),
            "attackerPos": _entity_xz(cap, attacker_id),
            "mine": (str(attacker_id) == str(my_vid)),
            "iDied": (str(victim_id) == str(my_vid)),
        }
        if want(cap, "kills"):
            cap["kills"].append(rec)
        if rec["iDied"]:
            cap["deathAt"] = t
            _obs_set(False)   # the event may not arrive after my death (the camera leaves my car): close the open interval
        logs.note("battle_capture: kill vid {0}<-{1} victimPos={2} attackerPos={3}"
                  " myVid={4!r} mine={5} iDied={6}",
                  victim_id, attacker_id, rec["victimPos"], rec["attackerPos"],
                  my_vid, rec["mine"], rec["iDied"])
    except Exception:
        logs.exception("battle_capture: _on_vehicle_killed")


def _on_show_shooter_tracer(shooter, gunIndex):
    # PlayerEvents.g_playerEvents.onShowShooterTracer(shooter, gunIndex) fires
    # from Avatar.showTracer() every time a shell tracer starts - confirmed
    # from a current decompiled client source (wotstat/wot-src, mt-ru branch,
    # sources/res/scripts/client/Avatar.py) that this is a real, documented
    # client method (entity_defs/Avatar.def marks it <ReplayExposureLevel>
    # ALL_CLIENTS</ReplayExposureLevel>, i.e. not something only the shooter's
    # own client ever receives - the method itself takes a shooterID/shooter
    # entity argument distinct from "me", meaning the client-side event
    # genuinely fires for shots from *other* vehicles too, not just mine).
    #
    # Scoped to my own vehicle only anyway (v1): confirming from a real battle
    # whether an unspotted/off-screen enemy's shot reliably reaches this hook
    # (vs. only ones within render/sound relevance) needs a live client check
    # this environment can't do, and getting that wrong would silently make
    # "other players' shots" an incomplete, misleading heat-map rather than a
    # useful one. My own shots are unambiguous - shooter is always resolvable
    # and always relevant to me - so that's the bounded, confident slice
    # captured here. Widening to every vehicle later is a one-line change
    # (drop the vid check below) plus storage-cap tuning, once confirmed live.
    try:
        cap = latest()
        if cap is None:
            return
        vid = getattr(shooter, "id", None)
        my_vid = cap.get("playerVehicleID")
        if vid is None or my_vid is None or str(vid) != str(my_vid):
            return
        pos = getattr(shooter, "position", None)
        if pos is None:
            return
        maxp = _cap_setting("shots_max_points", 200, _SHOTS_FLOOR)
        if not want(cap, "shots") or len(cap["shots"]) >= maxp:
            return
        t = round(time.time() - _battle_start_mono, 1)
        cap["shots"].append([t, round(pos[0], 1), round(pos[2], 1)])
    except Exception:
        logs.exception("battle_capture: _on_show_shooter_tracer")


def _own_pos(player, vid=None):
    # Resolve strictly by the frozen, roster-cross-checked vehicle id
    # (cap["playerVehicleID"], kept pinned to *my* accountDBID by
    # _refresh_roster every tick) rather than player.getOwnVehiclePosition()/
    # player.playerVehicleID: real battles showed the client repurposes both
    # for the post-mortem spectator camera once you die and start cycling
    # through teammates, which was silently appending the spectated ally's
    # position into *my* route instead of stopping at my own death.
    if vid is not None:
        try:
            import BigWorld
            p = getattr(BigWorld.entity(vid), "position", None)
            if p is not None:
                return p
        except Exception:
            pass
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


def _own_hp_ratio(player, cap, vid=None):
    if vid is None:
        vid = getattr(player, "playerVehicleID", None)
    try:
        import BigWorld
        ent = BigWorld.entity(vid)
        hp = getattr(ent, "health", None)
        mx = getattr(ent, "maxHealth", None) or cap.get("myMaxHealth")
        if mx and cap.get("myMaxHealth") is None:
            cap["myMaxHealth"] = mx
        if hp is not None and mx:
            return max(0.0, min(1.0, float(hp) / float(mx)))
    except Exception:
        pass
    return None


def _entity_xz_live(vid):
    try:
        import BigWorld
        p = getattr(BigWorld.entity(vid), "position", None)
        if p is not None:
            return [round(p[0], 1), round(p[2], 1)]
    except Exception:
        pass
    return None


def _arena_xz(vid):
    """The position the minimap shows for a vehicle that has no entity near us (ClientArena.positions, filled by the server
    for what the whole team sees). None when the key is off, the vehicle is not in the dict or the value is unusable."""
    try:
        if not config.get("use_arena_positions", True):
            return None
        import BigWorld
        arena = getattr(BigWorld.player(), "arena", None)
        positions = getattr(arena, "positions", None)
        if not positions:
            return None
        p = positions.get(vid)
        if p is None:
            return None
        x, z = float(p[0]), float(p[2])
        if x == 0.0 and z == 0.0:
            return None
        return [round(x, 1), round(z, 1)]
    except Exception:
        return None


def _entity_xz(cap, vid):
    xz = _entity_xz_live(vid)
    if xz is not None:
        return xz
    return (cap.get("lastPos") or {}).get(str(vid))


# ---------------------------------------------------------------------------
# spawn / geometry helpers
# ---------------------------------------------------------------------------

def _capture_spawn():
    # First write wins. This runs both from a one-shot 3s callback *and* from
    # every onArenaPeriodChange (WAITING->BATTLE, BATTLE->AFTERBATTLE, ...) -
    # without this guard the BATTLE->AFTERBATTLE transition at the end of the
    # match overwrites spawnPos with the player's death/end-of-battle position,
    # which is why a real capture showed spawn.pos matching the *last* route
    # point instead of the first (confirmed from a real Fjords battle dump).
    try:
        cap = latest()
        if cap is None or cap.get("spawnPos") is not None:
            return
        import BigWorld
        player = BigWorld.player()
        pos = _own_pos(player)
        # diagnostic only (real data 2026-09 showed ~22% of standard battles
        # still ending up with spawn.pos=[0,0,0] despite the origin guard
        # below - this is cheap and fires only a handful of times per battle
        # (one 3s timer + each arena period change), so it can stay on to
        # catch the raw pre-rounding pos/vehicle-id on the next real battle).
        logs.note("battle_capture: _capture_spawn attempt pos={0} playerVehicleID={1}",
                  pos, getattr(player, "playerVehicleID", None))
        if pos is None or _is_origin(pos):
            # an even earlier onArenaPeriodChange can fire before the vehicle
            # is actually positioned, reading back a (0,0,0) placeholder
            # instead of None - confirmed from a real v0.2.7 battle where
            # spawn.pos was exactly [0,0,0] despite the guard above. Treat
            # that placeholder as "not ready yet" so a later call (the 3s
            # timer, or the next period change) gets a real value instead of
            # this one being locked in by the first-write-wins guard.
            return
        cap["spawnPos"] = [round(pos[0], 1), round(pos[1], 1), round(pos[2], 1)]
        cap["spawnPoint"] = _spawn_point_number(player, pos, cap.get("team"))
    except Exception:
        logs.exception("battle_capture: _capture_spawn")


def _is_origin(pos):
    # threshold must be >= the 1-decimal rounding step used when writing
    # spawnPos (round(pos[0], 1)) - anything smaller than that and a position
    # like (0.02, y, -0.03) would slip past this guard as "valid" only to
    # round down to the exact [0.0, ..., 0.0] this guard exists to catch.
    # Real data (2026-09) showed ~22% of standard battles still ending up
    # with a zeroed spawn.pos despite this guard when the threshold was 0.01.
    try:
        return abs(pos[0]) < 0.05 and abs(pos[2]) < 0.05
    except Exception:
        return False


_BOUNDS_ATTRS = ("boundingBox", "boundingBoxSize", "spaceBounds", "bounds", "arenaBounds")


def _xz(vec):
    # BigWorld hands back either an (x, z) pair or a Vector3-like (x, y, z);
    # on hillier maps (el_hallouf/murovanka/redshire) it's the latter, and a
    # strict len()==2 check used to reject it outright, so grab x/z by index
    # with a fallback to .x/.z attribute access for objects that don't
    # support len()/indexing the way a plain tuple does.
    try:
        n = len(vec)
        if n >= 3:
            return float(vec[0]), float(vec[2])
        if n == 2:
            return float(vec[0]), float(vec[1])
    except Exception:
        pass
    try:
        return float(vec.x), float(vec.z)
    except Exception:
        return None, None


def _bounding_box(arena_type):
    for attr in _BOUNDS_ATTRS:
        try:
            bb = getattr(arena_type, attr, None)
            if callable(bb):
                bb = bb()
            if not bb:
                continue
            lo_x, lo_z = _xz(bb[0])
            hi_x, hi_z = _xz(bb[1])
            if lo_x is None or hi_x is None:
                continue
            return [[lo_x, lo_z], [hi_x, hi_z]]
        except Exception:
            continue
    logs.note("battle_capture: mapBounds unresolved, attrs={0}",
              dict((a, _describe_attr(arena_type, a)) for a in _BOUNDS_ATTRS))
    return None


def _read_base_positions(arena_type):
    # ArenaType.teamBasePositions - a tuple indexed by team (team1 at index 0),
    # each a dict of {baseId: Vector2(x,z)} for that team's capture circle(s) -
    # confirmed from a current decompiled client source (ArenaType.py's
    # __readTeamBasePositions), which is a genuinely different attribute from
    # teamSpawnPoints (a list of actual spawn positions) despite the similar
    # name; ArenaType.controlPoints is a separate flat list of Vector2 for any
    # unteamed/neutral contestable point (e.g. Encounter mode's shared base).
    # Read once at battle start alongside mapBounds, since these are static
    # per map/mode, not per-tick.
    out = {"bases": [], "neutral": []}
    try:
        team_bases = getattr(arena_type, "teamBasePositions", None) or ()
        for team_idx, bases in enumerate(team_bases):
            if not bases:
                continue
            items = bases.items() if hasattr(bases, "items") else []
            for bid, pos in items:
                x, z = _xz(pos)
                if x is not None:
                    out["bases"].append({"team": team_idx + 1, "id": bid, "pos": [x, z]})
    except Exception:
        logs.exception("battle_capture: teamBasePositions failed")
    try:
        for pos in getattr(arena_type, "controlPoints", None) or ():
            x, z = _xz(pos)
            if x is not None:
                out["neutral"].append([x, z])
    except Exception:
        logs.exception("battle_capture: controlPoints failed")
    return out


def _describe_attr(obj, name):
    try:
        v = getattr(obj, name, "<missing>")
        return repr(v)[:80]
    except Exception as e:
        return "<error: {0}>".format(e)


def _dist2(p, pos):
    return (p[0] - pos[0]) ** 2 + (p[-1] - pos[-1]) ** 2


def _spawn_point_number(player, pos, team):
    # Index (1-based) of this player's spawn point *within their own team's*
    # spawn list. This used to enumerate every team's points together and
    # return which team group won, i.e. it returned the team number (1/2),
    # not a spawn point number - spawn.team is already sourced from the
    # post-battle result elsewhere, so that was a redundant duplicate at best.
    try:
        at = player.arena.arenaType
        groups = getattr(at, "teamSpawnPoints", None) or getattr(at, "teamBasePositions", None)
        if not groups:
            return None
        pts = None
        if team is not None:
            for idx in (team, team - 1):
                if 0 <= idx < len(groups) and groups[idx]:
                    pts = groups[idx]
                    break
        if pts is None:
            # team convention didn't line up with teamSpawnPoints indexing -
            # fall back to whichever team's group is actually closest to us
            candidates = [g for g in groups if g]
            if candidates:
                pts = min(candidates, key=lambda g: min(_dist2(p, pos) for p in g))
        if not pts:
            return None
        best = (None, 1e18)
        for i, p in enumerate(pts):
            d = _dist2(p, pos)
            if d < best[1]:
                best = (i + 1, d)
        return best[0]
    except Exception:
        return None


def _my_account_id(player):
    # main._my_account_id is resolved via the exact same attribute chain but
    # while sitting in the garage (onAccountShowGUI) - confirmed reliable
    # there, since it's what results.parse() uses to find "me" in the
    # post-battle payload. The same lookup done here, in-battle, off
    # BigWorld.player() (the avatar/vehicle entity, not the garage account
    # object) turned out unreliable: a real battle logged
    # playerVehicleID=u'0' all game, meaning every attempt below failed and
    # some vehicle's accountDBID coincidentally matched nothing so it just
    # never got corrected - so prefer the already-proven garage value first.
    try:
        from statcollector import main as main_mod
        v = getattr(main_mod, "_my_account_id", None)
        if v:
            return v
    except Exception:
        pass
    try:
        from statcollector import accounts
        v = accounts.current_id()   # what the garage resolved (accounts.set_current), else a live lookup
        if v:
            return v
    except Exception:
        pass
    try:
        v = getattr(player, "databaseID", None)   # NOT the entity "id": that is no database id
        if v:
            return v
    except Exception:
        pass
    try:
        from account_helpers import getAccountDatabaseID
        return getAccountDatabaseID()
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
