# -*- coding: utf-8 -*-
"""Extra per-battle capture, written into ``cap["extras"]`` and saved as ``stream.extras``.

Everything here is optional and isolated: each feature has its own config key, its own try/except and a hard cap on the
number of stored points, so a client difference can only leave a feature empty, never break ``battle_capture``.

Record shape (``cap["extras"]``; time ``t`` is seconds since the avatar became a player, the same base as ``route``):

    v          1 (schema)
    feat       {"dmg":1,"hp":1,"shells":1,"equip":1,"perf":1,"cmds":1}  1 =the hook / sampler was attached for this battle
    dmg        [[t, kind, vid, val, ar, sh, fl], ...]  trailing default fields (ar=0, sh=None, fl=0) are cut, so len is 4..7
               kind: d  damage I dealt (vid = target)           r  damage I received (vid = attacker)
                     b  damage my armour blocked (vid = attacker)   c / rc  critical hit on a device I dealt / received
                     ra / ta / sa  radio / track / stun assist (vid = target)   sp  I spotted vid   sm  smoke assist
                     h  result of one of MY hits on vid: val is a code string, see _HIT_CODES (hit = no penetration,
                        ric = ricochet, pen = penetration, crit, scr = spaced armour, trk, whl, msd = armour missed)
               val: damage (d/r/b/ra/ta/sa/sm), number of crits (c/rc), 0 (sp) or the code string (h)
               ar: attack reason index (constants.ATTACK_REASONS; 0 = shot, 1 = fire, 2 = ramming ...)
               sh: constants.BATTLE_LOG_SHELL_TYPES value (0 HEAT, 1 AP, 2 APCR/HE-AP, 5 HE ...) or None
               fl: bit flags 1 = gold shell, 2 = the other vehicle is an ALLY (friendly fire when kind d / r), 4 = it is myself
    hp         {vid: [[t, hp], ...]}  changes only (hp = -1: no entity, i.e. not visible); sampled every 5 s
    hpMax      {vid: maxHealth}
    shells     {shellCD: [kind, caliber, damage, pierce, gold]}  descriptors of my shells
    ammo0      {shellCD: quantity} at the start,  ammo1 {shellCD: quantity} last known (end of the battle)
    shotShells [[t, shellCD], ...]  one entry per shell leaving the rack (my shots, in order)
    equip      [[name, quantity], ...] consumables mounted;  optDev [name, ...] optional devices
    equipUse   [[t, name, stage, quantity_left], ...]  stage: constants.EQUIPMENT_STAGES (5 active, 6 cooldown ...)
    perf       [[t, fpsMin, fpsAvg, pingMin, pingAvg, pingMax, lagTicks], ...]  one row per ~5 s window
    cmds       [[t, name, senderVid, targetId, x, z, cell], ...]  chat / minimap commands of MY team (see _attach_cmds)
    fps1       [t0, [fps, ...]]  one FPS value per second (index = seconds since t0, None = missed tick): the FPS dips can be tied to events
    ping1      [t0, [ping, ...]]  the same for the ping (only when a ping source answered)
    fov1       [t0, [degrees, ...]]  the same for the horizontal field of view in whole degrees (FPS dips at 140+)
    lagAt      [[t0, t1], ...]  the intervals in which the client's own lag indicator (the red ping) was on
    pingSrc    which call gave the ping ("statPing" / "latency") or absent; perfErr = the first error text of the sampler (a diagnostic)
    startAt    t of the first tick seen after the countdown ended (arena period BATTLE)
"""

import time

from statcollector import config
from statcollector import logs

_HP_STEP = 5.0
_PERF_WINDOW = 5.0
_DMG_MAX = 1200
_HP_POINTS_MAX = 3500
_HP_PER_VEHICLE_MAX = 400
_SHOTS_MAX = 700
_EQUIP_USE_MAX = 160
_PERF_MAX = 500
_FPS1_MAX = 2400           # seconds of per-second FPS / ping kept (40 minutes: a Линия фронта battle is 20-26)
_LAG_MAX = 80
_ATTACH_RETRIES = 6

_KIND_BY_BET_NAME = (
    ("DAMAGE", "d"), ("RECEIVED_DAMAGE", "r"), ("TANKING", "b"), ("CRIT", "c"), ("RECEIVED_CRIT", "rc"),
    ("RADIO_ASSIST", "ra"), ("TRACK_ASSIST", "ta"), ("STUN_ASSIST", "sa"), ("SPOTTED", "sp"), ("SMOKE_ASSIST", "sm"),
)

# FEEDBACK_EVENT_ID name -> code of the result of one of MY hits
_HIT_CODES = (
    ("VEHICLE_HIT", "hit"), ("VEHICLE_RICOCHET", "ric"), ("VEHICLE_ARMOR_PIERCED", "pen"),
    ("VEHICLE_CRITICAL_HIT", "crit"), ("VEHICLE_CRITICAL_HIT_DAMAGE", "crit"),
    ("VEHICLE_CRITICAL_HIT_CHASSIS", "ctrk"), ("VEHICLE_CRITICAL_HIT_CHASSIS_PIERCED", "ptrk"),
    ("VEHICLE_ARMOR_SCREEN_BLOCKED", "scr"), ("VEHICLE_TRACK_BLOCKED", "trk"), ("VEHICLE_WHEEL_BLOCKED", "whl"),
    ("VEHICLE_ARMOR_MISSED", "msd"),
)

_FEATURES = ("dmg", "hp", "shells", "equip", "perf", "cmds")
_CMDS_MAX = 900

# ---- module state (reset by stop(); guarded so that a double start() does not stack subscriptions) ----
_cap = None
_gen = 0
_subs = []             # [(controller, event name, handler)]
_kinds = {}            # BATTLE_EVENT_TYPE value -> kind
_hit_ids = {}          # FEEDBACK_EVENT_ID value -> hit code
_team_cache = {}       # vid -> True (ally) / False
_my_vid = None
_my_team = None
_ammo_last = {}        # shellCD -> last known quantity
_eq_state = {}         # equipment intCD -> (stage, quantity)
_hp_last = {}          # vid -> last stored hp
_next_hp_t = 0.0
_flags = {"start_broken": False}
_perf = {"t0": None, "fps": [], "ping": [], "lag": 0, "lag_open": None, "ping_src": None}


# ---------------------------------------------------------------------------
# pure helpers (unit-tested in tools/test_capture_extras.py)
# ---------------------------------------------------------------------------

def pack_event(t, kind, vid, val, ar=0, sh=None, fl=0):
    """[t, kind, vid, val, ar, sh, fl] with the trailing default fields cut."""
    rec = [t, kind, vid, val, ar, sh, fl]
    while len(rec) > 4 and (rec[-1] is None or rec[-1] == 0):
        rec.pop()
    return rec


def _int_or(v, default=0):
    try:
        return int(v)
    except Exception:
        return default


def decode_event(ev, kinds, my_vid, is_ally):
    """One PlayerFeedbackEvent -> (kind, vid, val, ar, sh, fl) or None for the event types we do not store.
    ``kinds``: BATTLE_EVENT_TYPE value -> kind; ``is_ally(vid)`` -> bool."""
    kind = kinds.get(ev.getBattleEventType())
    if kind is None:
        return None
    vid = ev.getTargetID()
    extra = None
    try:
        extra = ev.getExtra()
    except Exception:
        extra = None
    val = 0
    ar = 0
    sh = None
    fl = 0
    if extra is not None:
        if hasattr(extra, "getDamage"):
            val = _int_or(extra.getDamage())
        elif hasattr(extra, "getCritsCount"):
            val = _int_or(extra.getCritsCount())
        if hasattr(extra, "getAttackReasonID"):
            ar = _int_or(extra.getAttackReasonID())
        if hasattr(extra, "getShellType"):
            st = extra.getShellType()
            if st is not None:
                sh = _int_or(st, None)
        if hasattr(extra, "isShellGold") and extra.isShellGold():
            fl |= 1
    try:
        if my_vid is not None and str(vid) == str(my_vid):
            fl |= 4
        elif is_ally(vid):
            fl |= 2
    except Exception:
        pass
    return kind, vid, val, ar, sh, fl


def hp_step(series, last, maxes, t, vid, hp, mx, state):
    """Record one HP observation of one vehicle (changes only; hp -1 = no entity). ``state`` = {"points": n} counts the
    stored points against _HP_POINTS_MAX. Returns True when a point was stored."""
    key = str(vid)
    if hp is None:
        hp = -1
    hp = int(hp)
    if hp < 0:
        hp = -1
    if key not in last and hp < 0:
        return False                        # never seen yet: nothing to say
    if mx and key not in maxes:
        maxes[key] = int(mx)
    if last.get(key) == hp:
        return False
    pts = series.setdefault(key, [])
    if len(pts) >= _HP_PER_VEHICLE_MAX or state["points"] >= _HP_POINTS_MAX:
        return False
    pts.append([t, hp])
    last[key] = hp
    state["points"] += 1
    return True


def perf_add(win, fps, ping, lag):
    if fps is not None:
        win["fps"].append(fps)
    if ping is not None:
        win["ping"].append(ping)
    if lag:
        win["lag"] += 1


def perf_flush(win, t):
    """Aggregate the window into [t, fpsMin, fpsAvg, pingMin, pingAvg, pingMax, lagTicks] (None when it is empty) and reset it."""
    fps, ping, lag = win["fps"], win["ping"], win["lag"]
    win["fps"], win["ping"], win["lag"] = [], [], 0
    if not fps and not ping:
        return None
    row = [t]
    if fps:
        row += [int(min(fps)), int(round(sum(fps) / float(len(fps))))]
    else:
        row += [None, None]
    if ping:
        row += [int(min(ping)), int(round(sum(ping) / float(len(ping)))), int(max(ping))]
    else:
        row += [None, None, None]
    row.append(lag)
    return row


def equip_used(prev, stage, qty, active_stage=5, cooldown_stage=6, ready_stage=3):
    """Did this equipment update mean 'it was used'? ``prev`` = (stage, quantity) before the update, or None."""
    if prev is None:
        return False
    pstage, pqty = prev
    if qty is not None and pqty is not None and qty < pqty:
        return True
    if stage == active_stage and pstage != active_stage:
        return True
    if stage == cooldown_stage and pstage == ready_stage:
        return True
    return False


def shell_info(descr, pierce):
    """[kind, caliber, damage, pierce, gold] of a shell descriptor (any part may be None)."""
    kind = getattr(descr, "kind", None)
    cal = getattr(descr, "caliber", None)
    dmg = getattr(descr, "damage", None)
    try:
        dmg = dmg[0]
    except Exception:
        pass
    if dmg is not None:
        dmg = _int_or(dmg, None)
    if cal is not None:
        try:
            cal = round(float(cal), 1)
        except Exception:
            cal = None
    gold = 1 if getattr(descr, "isGold", False) else 0
    return [kind if isinstance(kind, (str, type(u""))) else None, cal, dmg, pierce, gold]


def _fps_of(raw):
    """BigWorld.getFPS() is a tuple (game 1.45) or a Math.Vector4 (game 1.46: int() of it raised) whose [1] the client's own debug panel
    shows; a plain number is taken as it is."""
    try:
        raw = raw[1] if len(raw) > 1 else raw[0]
    except TypeError:
        pass
    return int(raw)


# ---------------------------------------------------------------------------
# lifecycle
# ---------------------------------------------------------------------------

def _enabled(key, item=None):
    """The old config.json switches AND the battle's own list of what to record (battle_capture.want, collect.py)."""
    if not (bool(config.get("capture_extras", True)) and bool(config.get(key, True))):
        return False
    if item is None or _cap is None:
        return True
    try:
        from statcollector import battle_capture
        return battle_capture.want(_cap, item)
    except Exception:
        return True


def _t():
    from statcollector import battle_capture
    return round(time.time() - battle_capture._battle_start_mono, 1)


def _sub(ctrl, name, handler):
    for c, n, h in _subs:
        if c is ctrl and n == name and h is handler:
            return
    ev = getattr(ctrl, name)
    ev += handler
    _subs.append((ctrl, name, handler))


def _reset_state():
    global _my_vid, _my_team, _next_hp_t
    _kinds.clear()
    _hit_ids.clear()
    _team_cache.clear()
    _ammo_last.clear()
    _eq_state.clear()
    _hp_last.clear()
    _my_vid = None
    _my_team = None
    _next_hp_t = 0.0
    _flags["start_broken"] = False
    _flags["perf5"] = True
    _flags["perf1"] = True
    _perf["t0"] = None
    _perf["fps"] = []
    _perf["ping"] = []
    _perf["lag"] = 0
    _perf["lag_open"] = None
    _perf["ping_src"] = None


def start(cap):
    """Called once per battle from battle_capture._on_avatar_ready. Never raises."""
    global _cap, _gen, _my_vid
    try:
        stop()
        if cap is None or not config.get("capture_extras", True):
            return
        _gen += 1
        _cap = cap
        _reset_state()
        _my_vid = cap.get("playerVehicleID")
        ex = cap.get("extras")
        if not isinstance(ex, dict):
            ex = {}
            cap["extras"] = ex
        ex.update({"v": 1, "feat": {}, "dmg": [], "hp": {}, "hpMax": {}, "shells": {}, "ammo0": {}, "ammo1": {},
                   "shotShells": [], "equip": [], "optDev": [], "equipUse": [], "perf": [], "cmds": [],
                   "fps1": [None, []], "ping1": [None, []], "fov1": [None, []], "lagAt": []})
        if _enabled("capture_hp_series", "hp_series"):
            ex["feat"]["hp"] = 1
        p5, p1 = _enabled("capture_ping_fps", "perf_5s"), _enabled("capture_ping_fps", "perf_1s")
        if p5 or p1:
            ex["feat"]["perf"] = 1          # the sampler runs; what it stores follows the two flags below
        _flags["perf5"], _flags["perf1"] = bool(p5), bool(p1)
        _attach(cap, _gen, 0)
        logs.note("capture_extras: started, features {0}", sorted(ex["feat"].keys()))
    except Exception:
        logs.exception("capture_extras: start")


def stop():
    """Unsubscribe everything and forget the battle. Safe to call any number of times."""
    global _cap, _gen
    try:
        cap = _cap
        if cap is not None:
            try:
                row = perf_flush(_perf, _t())
                ex = cap.get("extras")
                if ex is not None and _perf["lag_open"] is not None and len(ex["lagAt"]) < _LAG_MAX:
                    if _flags.get("perf1", True):
                        ex["lagAt"].append([_perf["lag_open"], _t()])
                    _perf["lag_open"] = None
                if row is not None and ex is not None and _flags.get("perf5", True) and len(ex["perf"]) < _PERF_MAX:
                    ex["perf"].append(row)
            except Exception:
                pass
        _gen += 1
        _cap = None
        while _subs:
            ctrl, name, handler = _subs.pop()
            try:
                ev = getattr(ctrl, name)
                ev -= handler
            except Exception:
                pass
    except Exception:
        logs.exception("capture_extras: stop")


def _attach_cmds(cap):
    """Chat / minimap commands of the team (Attack / Support / Go / Help / Retreat, a pinged cell ...) as the battle chat command
    handler delivers them: messenger events ``channels.onCommandReceived(cmd)``. Own team only (the enemy's never arrive); no text
    or voice. A record: [t, name, sender vehicle id, target id, x, z, minimap cell] (None for what a command does not have)."""
    from messenger.proto.events import g_messengerEvents
    _sub(g_messengerEvents.channels, "onCommandReceived", _on_command)
    return True


def _field(data, key):
    """A field of the command data: the client hands out a PyFixedDictDataInstance (no ``.get``), so try item, attribute, dict."""
    if data is None:
        return None
    for fn in (lambda: data[key], lambda: getattr(data, key), lambda: data.get(key)):
        try:
            return fn()
        except Exception:
            pass
    return None


def _on_command(cmd, *args):
    try:
        cap = _cap
        if cap is None:
            return
        ex = cap.get("extras")
        if ex is None or len(ex["cmds"]) >= _CMDS_MAX:
            return
        name = None
        try:
            from messenger_common_chat2 import MESSENGER_ACTION_IDS as A
            name = str(A.battleChatCommandFromActionID(cmd.getID()).name)
        except Exception:
            name = str(cmd.getID())
        data = cmd.getCommandData()
        pos = None
        try:
            if cmd.isLocationRelatedCommand():
                p = cmd.getMarkedPosition()
                pos = (round(p.x, 1), round(p.z, 1))
        except Exception:
            pos = None
        cell = None
        try:
            if cmd.isOnMinimap():
                cell = cmd.getCellIndex()
        except Exception:
            cell = None
        ex["cmds"].append([_t(), name, _field(data, "int64Arg1"), _field(data, "int32Arg1"),
                           pos[0] if pos else None, pos[1] if pos else None, cell])
    except Exception:
        logs.exception("capture_extras: _on_command")


_ATTACHERS = (("dmg", "capture_damage_events", "_attach_dmg", "dmg_events"),
              ("cmds", "capture_commands", "_attach_cmds", "team_cmds"),
              ("shells", "capture_shells", "_attach_shells", "shells"),
              ("equip", "capture_equipment", "_attach_equip", "equipment"))


def _attach(cap, gen, attempt):
    if gen != _gen or cap is not _cap:
        return
    feat = cap["extras"]["feat"]
    pending = []
    for name, cfg_key, fn_name, item in _ATTACHERS:
        if name in feat or not _enabled(cfg_key, item):
            continue
        try:
            done = globals()[fn_name](cap)
        except Exception:
            logs.exception("capture_extras: attach {0}", name)
            done = True                 # a crash is not retried: it would only repeat
            feat[name] = 0
            continue
        if done:
            feat[name] = 1
        else:
            pending.append(name)
    if pending and attempt < _ATTACH_RETRIES:
        try:
            import BigWorld
            BigWorld.callback(2.0, lambda: _attach(cap, gen, attempt + 1))
        except Exception:
            logs.exception("capture_extras: retry schedule")
    elif pending:
        logs.warn("capture_extras: gave up attaching {0}", pending)


def _shared(name):
    from helpers import dependency
    from skeletons.gui.battle_session import IBattleSessionProvider
    provider = dependency.instance(IBattleSessionProvider)
    return getattr(getattr(provider, "shared", None), name, None)


# ---------------------------------------------------------------------------
# tick (called every ~1 s from battle_capture._sample)
# ---------------------------------------------------------------------------

def tick(cap, t):
    global _next_hp_t
    if cap is None or cap is not _cap:
        return
    ex = cap.get("extras")
    if not isinstance(ex, dict):
        return
    if ex.get("startAt") is None and not _flags["start_broken"]:
        try:
            _check_start(ex, t)
        except Exception:
            _flags["start_broken"] = True
            logs.exception("capture_extras: startAt")
    if ex["feat"].get("perf"):
        try:
            _tick_perf(ex, t)
        except Exception:
            logs.exception("capture_extras: perf")
            ex["feat"]["perf"] = 0
    if ex["feat"].get("hp") and t >= _next_hp_t:
        _next_hp_t = t + _HP_STEP
        try:
            _tick_hp(ex, t)
        except Exception:
            logs.exception("capture_extras: hp")
            ex["feat"]["hp"] = 0


def _check_start(ex, t):
    import BigWorld
    from constants import ARENA_PERIOD
    if getattr(BigWorld.player().arena, "period", None) == ARENA_PERIOD.BATTLE:
        ex["startAt"] = t


def _put_second(series, t, value, cap=_FPS1_MAX):
    """series = [t0, [values]]: put ``value`` at index round(t - t0); a gap is filled with None. Cheap: one append per call."""
    if value is None:
        return
    if series[0] is None:
        series[0] = t
    i = int(round(t - series[0]))
    arr = series[1]
    if i < 0 or i >= cap:
        return
    if len(arr) > i:
        return                      # that second is already taken
    while len(arr) < i:
        arr.append(None)
    arr.append(int(value))


def _ping_now():
    """(ping ms or None, source). The client's own debug panel reads BigWorld.statPing(); a LatencyInfo value is the fallback.
    The working source is remembered so a missing call is not tried again every second."""
    import BigWorld
    src = _perf["ping_src"]
    if src in (None, "statPing"):
        try:
            v = int(BigWorld.statPing())
            _perf["ping_src"] = "statPing"
            return v, "statPing"
        except Exception:
            pass
    if src in (None, "latency"):
        try:
            v = int(BigWorld.LatencyInfo().value[3] * 1000)
            _perf["ping_src"] = "latency"
            return v, "latency"
        except Exception:
            pass
    return None, None


def _fov_now():
    """The horizontal field of view in degrees, or None. BigWorld.projection().fov is the VERTICAL angle in radians; the game's
    setting is the horizontal one: 2 * atan(tan(v / 2) * aspect)."""
    import math
    import BigWorld
    v = float(BigWorld.projection().fov)
    w, h = float(BigWorld.screenWidth()), float(BigWorld.screenHeight())
    if not (v > 0 and w > 0 and h > 0):
        return None
    return math.degrees(2.0 * math.atan(math.tan(v / 2.0) * (w / h)))


def _tick_perf(ex, t):
    """Once per second (the route sampler's tick): FPS, ping and the lag flag. Everything is O(1) and allocates only the stored number."""
    import BigWorld
    fps = ping = None
    lag = False
    p1 = _flags.get("perf1", True)       # per-second series (fps1 / ping1 / fov1 / lagAt): item perf_1s
    p5 = _flags.get("perf5", True)       # the 5 s rows: item perf_5s
    try:
        fps = _fps_of(BigWorld.getFPS())
    except Exception as e:
        if "perfErr" not in ex:
            ex["perfErr"] = "fps: {0}".format(e)[:80]
    try:
        fov = _fov_now() if p1 else None
        if p1:
            _put_second(ex["fov1"], t, fov)
    except Exception as e:
        if "perfErr" not in ex:
            ex["perfErr"] = "fov: {0}".format(e)[:80]
    ping, src = _ping_now()
    if ping is None and "perfErr" not in ex and _perf["ping_src"] is None:
        ex["perfErr"] = "ping: no source"
    try:
        lag = bool(BigWorld.statLagDetected())
    except Exception:
        pass
    if src and "pingSrc" not in ex:
        ex["pingSrc"] = src
    if _perf["t0"] is None:
        _perf["t0"] = t
    perf_add(_perf, fps, ping, lag)
    if p1:
        _put_second(ex["fps1"], t, fps)
        _put_second(ex["ping1"], t, ping)
    # the intervals of the lag indicator
    if lag and _perf["lag_open"] is None:
        _perf["lag_open"] = t
    elif not lag and _perf["lag_open"] is not None:
        if p1 and len(ex["lagAt"]) < _LAG_MAX:
            ex["lagAt"].append([_perf["lag_open"], t])
        _perf["lag_open"] = None
    if t - _perf["t0"] >= _PERF_WINDOW:
        _perf["t0"] = t
        row = perf_flush(_perf, t)
        if p5 and row is not None and len(ex["perf"]) < _PERF_MAX:
            ex["perf"].append(row)


def _tick_hp(ex, t):
    import BigWorld
    arena = getattr(BigWorld.player(), "arena", None)
    vehicles = getattr(arena, "vehicles", None) or {}
    state = {"points": _hp_points_now(ex)}
    for vid in list(vehicles.keys()):
        hp = mx = None
        try:
            ent = BigWorld.entity(vid)
            if ent is not None:
                hp = getattr(ent, "health", None)
                mx = getattr(ent, "maxHealth", None)
        except Exception:
            ent = None
        hp_step(ex["hp"], _hp_last, ex["hpMax"], t, vid, hp, mx, state)


def _hp_points_now(ex):
    n = 0
    for pts in ex["hp"].values():
        n += len(pts)
    return n


# ---------------------------------------------------------------------------
# DC1 / DC5: damage events
# ---------------------------------------------------------------------------

def _attach_dmg(cap):
    feedback = _shared("feedback")
    if feedback is None:
        return False
    from BattleFeedbackCommon import BATTLE_EVENT_TYPE as BET
    for name, kind in _KIND_BY_BET_NAME:
        v = getattr(BET, name, None)
        if v is not None:
            _kinds[v] = kind
    try:
        from gui.battle_control.battle_constants import FEEDBACK_EVENT_ID as FET
        for name, code in _HIT_CODES:
            v = getattr(FET, name, None)
            if v is not None:
                _hit_ids[v] = code
    except Exception:
        logs.exception("capture_extras: hit codes")
    _sub(feedback, "onPlayerFeedbackReceived", _on_player_feedback)
    if _hit_ids:
        _sub(feedback, "onVehicleFeedbackReceived", _on_vehicle_feedback)
    logs.note("capture_extras: damage feedback hooked ({0} event kinds, {1} hit codes)", len(_kinds), len(_hit_ids))
    return True


def _is_ally(vid):
    global _my_team
    key = str(vid)
    if key in _team_cache:
        return _team_cache[key]
    res = False
    try:
        import BigWorld
        player = BigWorld.player()
        arena = getattr(player, "arena", None)
        info = (getattr(arena, "vehicles", None) or {}).get(vid)
        if info is None:
            info = (getattr(arena, "vehicles", None) or {}).get(_int_or(vid, vid))
        team = info.get("team") if info else None
        if _my_team is None:
            _my_team = getattr(player, "team", None)
        if team is not None and _my_team is not None:
            res = (team == _my_team)
            _team_cache[key] = res
    except Exception:
        pass
    return res


def _on_player_feedback(events, *args):
    cap = _cap
    if cap is None:
        return
    try:
        ex = cap["extras"]
        lst = ex["dmg"]
        if len(lst) >= _DMG_MAX:
            return
        t = _t()
        for ev in events or ():
            if len(lst) >= _DMG_MAX:
                break
            dec = decode_event(ev, _kinds, _my_vid or cap.get("playerVehicleID"), _is_ally)
            if dec is not None:
                lst.append(pack_event(t, *dec))
    except Exception:
        logs.exception("capture_extras: _on_player_feedback")


def _on_vehicle_feedback(event_id, vehicle_id=None, *args):
    code = _hit_ids.get(event_id)
    if code is None:
        return
    cap = _cap
    if cap is None:
        return
    try:
        lst = cap["extras"]["dmg"]
        if len(lst) >= _DMG_MAX:
            return
        fl = 2 if _is_ally(vehicle_id) else 0
        lst.append(pack_event(_t(), "h", vehicle_id, code, 0, None, fl))
    except Exception:
        logs.exception("capture_extras: _on_vehicle_feedback")


# ---------------------------------------------------------------------------
# DC3: shells and ammunition
# ---------------------------------------------------------------------------

def _remember_shell(ex, cd, gun_settings):
    key = str(cd)
    if key in ex["shells"] or gun_settings is None:
        return
    descr = gun_settings.getShellDescriptor(cd)
    pierce = None
    try:
        pierce = _int_or(gun_settings.getPiercingPower(cd)[0], None)
    except Exception:
        pass
    ex["shells"][key] = shell_info(descr, pierce)


def _attach_shells(cap):
    ammo = _shared("ammo")
    if ammo is None:
        return False
    ex = cap["extras"]
    gs = None
    try:
        gs = ammo.getGunSettings()
    except Exception:
        pass
    try:
        for cd, (qty, _in_clip) in ammo.getShellsLayout():
            if qty is not None and qty >= 0:
                ex["ammo0"][str(cd)] = qty
                ex["ammo1"][str(cd)] = qty
                _ammo_last[cd] = qty
            try:
                _remember_shell(ex, cd, gs)
            except Exception:
                logs.exception("capture_extras: shell info {0}", cd)
    except Exception:
        logs.exception("capture_extras: initial ammo layout")
    _sub(ammo, "onShellsAdded", _on_shells_added)
    _sub(ammo, "onShellsUpdated", _on_shells_updated)
    logs.note("capture_extras: ammo hooked, start ammo {0}", ex["ammo0"])
    return True


def _on_shells_added(cd, descriptor=None, quantity=None, quantity_in_clip=None, gun_settings=None, *args):
    cap = _cap
    if cap is None:
        return
    try:
        ex = cap["extras"]
        if quantity is not None and quantity >= 0:
            ex["ammo0"].setdefault(str(cd), quantity)
            ex["ammo1"][str(cd)] = quantity
            _ammo_last[cd] = quantity
        if str(cd) not in ex["shells"]:
            if gun_settings is not None:
                _remember_shell(ex, cd, gun_settings)
            elif descriptor is not None:
                ex["shells"][str(cd)] = shell_info(descriptor, None)
    except Exception:
        logs.exception("capture_extras: _on_shells_added")


def _on_shells_updated(cd, quantity=None, quantity_in_clip=None, result=None, *args):
    cap = _cap
    if cap is None:
        return
    try:
        if quantity is None or quantity < 0:
            return
        ex = cap["extras"]
        prev = _ammo_last.get(cd)
        _ammo_last[cd] = quantity
        ex["ammo1"][str(cd)] = quantity
        if prev is None:
            ex["ammo0"].setdefault(str(cd), quantity)
            return
        if quantity < prev:
            t = _t()
            shots = ex["shotShells"]
            for _i in range(min(prev - quantity, 3)):
                if len(shots) >= _SHOTS_MAX:
                    break
                shots.append([t, cd])
    except Exception:
        logs.exception("capture_extras: _on_shells_updated")


# ---------------------------------------------------------------------------
# DC4: equipment and consumables
# ---------------------------------------------------------------------------

def _eq_name(item):
    d = item.getDescriptor()
    return getattr(d, "name", None) or str(getattr(d, "id", "?"))


def _attach_equip(cap):
    ctrl = _shared("equipments")
    if ctrl is None:
        return False
    ex = cap["extras"]
    try:
        for cd, item in ctrl.getEquipments().items():
            _eq_state[cd] = (item.getStage(), item.getQuantity())
            ex["equip"].append([_eq_name(item), item.getQuantity()])
    except Exception:
        logs.exception("capture_extras: initial equipment")
    try:
        import BigWorld
        ent = BigWorld.entity(cap.get("playerVehicleID"))
        devs = getattr(getattr(ent, "typeDescriptor", None), "optionalDevices", None) or ()
        ex["optDev"] = [getattr(d, "name", None) for d in devs if d is not None]
    except Exception:
        logs.exception("capture_extras: optional devices")
    _sub(ctrl, "onEquipmentAdded", _on_equipment_added)
    _sub(ctrl, "onEquipmentUpdated", _on_equipment_updated)
    logs.note("capture_extras: equipment hooked, mounted {0} devices {1}", ex["equip"], ex["optDev"])
    return True


def _on_equipment_added(cd, item=None, *args):
    cap = _cap
    if cap is None or item is None or not cd:
        return
    try:
        _eq_state[cd] = (item.getStage(), item.getQuantity())
        name = _eq_name(item)
        eq = cap["extras"]["equip"]
        if not any(e[0] == name for e in eq):
            eq.append([name, item.getQuantity()])
    except Exception:
        logs.exception("capture_extras: _on_equipment_added")


def _on_equipment_updated(cd, item=None, *args):
    cap = _cap
    if cap is None or item is None:
        return
    try:
        stage, qty = item.getStage(), item.getQuantity()
        prev = _eq_state.get(cd)
        _eq_state[cd] = (stage, qty)
        try:
            from constants import EQUIPMENT_STAGES as ES
            used = equip_used(prev, stage, qty, ES.ACTIVE, ES.COOLDOWN, ES.READY)
        except Exception:
            used = equip_used(prev, stage, qty)
        if used:
            use = cap["extras"]["equipUse"]
            if len(use) < _EQUIP_USE_MAX:
                use.append([_t(), _eq_name(item), stage, qty])
    except Exception:
        logs.exception("capture_extras: _on_equipment_updated")
