# -*- coding: utf-8 -*-
"""Play time like in Steam (task T1): how long the game was running with the mod, split into "in battle" and "in the hangar".

Every ~30 s a heartbeat adds the time since the previous one to the current session and writes ``data/playtime.json``, so a
crash or a killed client loses at most half a minute. The history before the mod had this cannot be recovered (the "in battle"
time of the recorded battles is computed by the dashboard from their durations instead).

File format: {"v": 1, "sessions": [[start_ts, end_ts, hangar_seconds, battle_seconds, account_id_or_""], ...]}
A session is one run of the client; when another account logs in during the run a new session row starts.
"""

import json
import os
import time

from statcollector import logs
from statcollector import paths

_TICK = 30.0           # seconds between heartbeats
_MAX_GAP = 600.0       # a longer gap since the last heartbeat = the machine slept / the client froze: count _TICK only
_gen = 0
_cur = None            # the row of the running session (a list, also stored in _sessions)
_sessions = []
_last = 0.0
_loaded = False


def _file():
    return os.path.join(paths.data_dir(), "playtime.json")


def read():
    """The stored session rows (a list of lists); [] when there is nothing."""
    try:
        p = _file()
        if os.path.isfile(p):
            with open(p, "rb") as fh:
                d = json.loads(fh.read().decode("utf-8"))
            rows = d.get("sessions") if isinstance(d, dict) else None
            if isinstance(rows, list):
                return rows
    except Exception:
        logs.exception("playtime: read")
    return []


def _write():
    try:
        p = _file()
        tmp = p + ".tmp"
        blob = json.dumps({"v": 1, "sessions": _sessions}, separators=(",", ":"))
        with open(tmp, "wb") as fh:
            fh.write(blob.encode("utf-8"))
        if os.path.isfile(p):
            os.remove(p)
        os.rename(tmp, p)
    except Exception:
        logs.exception("playtime: write")


def _in_battle():
    try:
        import BigWorld
        pl = BigWorld.player()
        return pl is not None and getattr(pl, "arena", None) is not None
    except Exception:
        return False


def _account():
    try:
        from statcollector import accounts
        return str(accounts.current_id() or "")
    except Exception:
        return ""


def start():
    global _gen, _cur, _sessions, _last, _loaded
    try:
        _gen += 1
        _sessions = read()
        _loaded = True
        now = time.time()
        _cur = [int(now), int(now), 0, 0, _account()]
        _sessions.append(_cur)
        _last = now
        _write()
        _schedule(_gen)
        logs.note("playtime: session started ({0} earlier session rows)", len(_sessions) - 1)
    except Exception:
        logs.exception("playtime: start")


def _schedule(gen):
    try:
        import BigWorld
        BigWorld.callback(_TICK, lambda: _tick(gen))
    except Exception:
        logs.exception("playtime: schedule")


def _tick(gen):
    if gen != _gen:
        return
    try:
        _beat()
    except Exception:
        logs.exception("playtime: tick")
    _schedule(gen)


def _beat():
    global _cur, _last
    if _cur is None:
        return
    now = time.time()
    dt = now - _last
    if dt < 0:
        dt = 0
    if dt > _MAX_GAP:
        dt = _TICK
    _last = now
    acc = _account()
    if acc and not _cur[4]:
        _cur[4] = acc                       # the id was not known yet when the session began
    elif acc and acc != _cur[4]:
        _write()                             # another account logged in: a new row for it
        _cur = [int(now), int(now), 0, 0, acc]
        _sessions.append(_cur)
    if _in_battle():
        _cur[3] += int(round(dt))
    else:
        _cur[2] += int(round(dt))
    _cur[1] = int(now)
    _write()


def stop():
    global _gen, _cur
    try:
        if _cur is not None:
            _beat()
    except Exception:
        logs.exception("playtime: stop")
    _gen += 1
    _cur = None
