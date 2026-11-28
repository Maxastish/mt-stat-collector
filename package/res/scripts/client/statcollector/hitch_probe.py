# -*- coding: utf-8 -*-
"""Frame-hitch probe: what stalls the game's main thread during a battle, and when. A diagnostic, off by default (config ``hitch_probe``).

The per-second FPS of capture_extras is an average over a second: a stall of 30-100 ms (a "sag" the player feels) hardly moves it. This
probe looks at single frames:

1. a Python callback on every frame (``BigWorld.callback(0, ...)``, the high-resolution clock) times the gap between two frames and keeps,
   per second, the number of frames, the longest gap and the time lost to gaps over ``LOST_OVER_S``; every gap over ``HITCH_S`` is listed;
2. a watchdog thread notices that the frame callback is late and takes the Python stacks of all threads (``sys._current_frames``): the stack
   of the main thread says in which game or mod function the stall sits, the stacks of the other threads say whether a background job of the
   mod was running at that moment. The watchdog's own wake-up delay tells a held GIL (the frame callback and the watchdog both late) from
   a stall in the engine (only the frame callback late);
3. once a second the number of entities in the world is sampled (an enemy that gets spotted is a new vehicle entity) and the arena period
   changes are listed, so hitches can be tied to "an enemy appeared" and "the countdown ended".

Written to data/debug/hitches_<date>_<time>_<live|replay>.json every ~20 s and when the battle ends (the 12 newest files are kept).
Nothing here touches a battle record. Everything is guarded: a client difference can only leave the file empty.
"""

import json
import os
import sys
import threading
import time

from statcollector import config
from statcollector import logs
from statcollector import paths

try:
    _clock = time.perf_counter           # py3
except AttributeError:
    _clock = time.clock                  # py2 on Windows: QueryPerformanceCounter, wall time, microseconds

HITCH_S = 0.030           # a gap between two frames longer than this is a hitch and is listed
LOST_OVER_S = 0.025       # the part of a gap over this counts as lost time of that second
STALL_1_S = 0.040         # the frame callback is this late: the watchdog takes the stacks of all threads
STALL_2_S = 0.130         # ... and once more when it is still stuck at this lateness
WATCH_S = 0.008           # the watchdog's sleep
WD_LATE_S = 0.025         # the watchdog woke up this much later than asked: somebody held the GIL (or the machine stalled)
MAX_SECONDS = 2400
MAX_HITCHES = 500
MAX_STALLS = 160
MAX_WD_LATE = 200
MAX_FILES = 12
FLUSH_EVERY_S = 20.0
STACK_DEPTH = 7

_S = {"gen": 0, "st": None}
_subs = []


# ---------------------------------------------------------------------------
# pure parts (unit-tested in tools/test_hitch_probe.py)
# ---------------------------------------------------------------------------

class Recorder(object):
    """Per-second frame statistics and the list of hitches. The caller hands in the battle clock ``t`` (seconds) and the gap (seconds)."""

    def __init__(self, hitch_s=HITCH_S, lost_over=LOST_OVER_S, max_hitches=MAX_HITCHES, max_seconds=MAX_SECONDS):
        self.hitch_s = hitch_s
        self.lost_over = lost_over
        self.max_hitches = max_hitches
        self.max_seconds = max_seconds
        self.t0 = None            # the whole second of the first frame: index i of the arrays = second t0 + i
        self.frames = []          # frames in that second
        self.maxms = []           # the longest gap, ms
        self.lostms = []          # sum over the gaps of (gap - lost_over), ms
        self.ents = []            # entity count sampled in that second (None = not sampled)
        self.hitches = []         # [t, gap ms]
        self.hitches_over = 0     # hitches that did not fit the cap

    def _row(self, t):
        if self.t0 is None:
            self.t0 = int(t)
        i = int(t) - self.t0
        if i < 0 or i >= self.max_seconds:
            return -1
        while len(self.frames) <= i:
            self.frames.append(0)
            self.maxms.append(0)
            self.lostms.append(0)
            self.ents.append(None)
        return i

    def add(self, t, gap):
        i = self._row(t)
        if i < 0:
            return
        self.frames[i] += 1
        ms = int(round(gap * 1000.0))
        if ms > self.maxms[i]:
            self.maxms[i] = ms
        if gap > self.lost_over:
            self.lostms[i] += int(round((gap - self.lost_over) * 1000.0))
        if gap >= self.hitch_s:
            if len(self.hitches) < self.max_hitches:
                self.hitches.append([round(t, 3), ms])
            else:
                self.hitches_over += 1

    def sample_entities(self, t, n):
        i = self._row(t)
        if i >= 0:
            self.ents[i] = n

    def dump(self):
        return {"t0": self.t0, "frames": self.frames, "maxms": self.maxms, "lostms": self.lostms, "ents": self.ents,
                "hitches": self.hitches, "hitchesOver": self.hitches_over}


def short_name(filename):
    """The last two parts of a file path of a frame: ``scripts/client/Vehicle.py`` -> ``client/Vehicle.py``."""
    parts = str(filename).replace("\\", "/").split("/")
    return "/".join(parts[-2:])


def frame_lines(frame, depth=STACK_DEPTH):
    """The innermost ``depth`` frames of a Python stack as ``file:line function`` strings, the innermost first."""
    out = []
    f = frame
    while f is not None and len(out) < depth:
        code = f.f_code
        out.append("%s:%d %s" % (short_name(code.co_filename), f.f_lineno, code.co_name))
        f = f.f_back
    return out


def thread_stacks(skip_idents=(), main_ident=None, names=None):
    """The stacks of every thread but the skipped ones: [{"n": name, "main": 0/1, "mod": 0/1, "st": [lines]}]. ``mod`` = a frame of this
    mod's package is on the stack of that thread."""
    names = names or {}
    res = []
    for ident, frame in list(sys._current_frames().items()):
        if ident in skip_idents:
            continue
        lines = frame_lines(frame)
        res.append({"n": names.get(ident) or str(ident), "main": 1 if ident == main_ident else 0,
                    "mod": 1 if any("statcollector" in s for s in lines) else 0, "st": lines})
    res.sort(key=lambda r: (-r["main"], -r["mod"], r["n"]))
    return res


# ---------------------------------------------------------------------------
# the live parts
# ---------------------------------------------------------------------------

def _thread_names():
    try:
        return dict((t.ident, t.name) for t in threading.enumerate())
    except Exception:
        return {}


def _battle_base():
    """The battle clock of the capture (battle_capture._battle_start_mono) so that times here match route / enemySpots / fps1."""
    try:
        from statcollector import battle_capture
        m = battle_capture._battle_start_mono
        if m and 0 <= time.time() - m < 3600:
            return m
    except Exception:
        pass
    return time.time()


def _is_replay():
    try:
        import BattleReplay
        return bool(BattleReplay.g_replayCtrl and BattleReplay.g_replayCtrl.isPlaying)
    except Exception:
        return False


def _entity_count():
    """How many entities the world holds (vehicles, shells, ...); BigWorld.entities may not answer len() on every client, so a list of its keys is
    the fallback; None when neither works."""
    try:
        import BigWorld
        ents = BigWorld.entities
        try:
            return len(ents)
        except Exception:
            return len(list(ents.keys()))
    except Exception:
        return None


def _out_path(stamp, kind):
    return os.path.join(paths.sub("debug"), "hitches_%s_%s.json" % (stamp, kind))


def _prune_files():
    try:
        d = paths.sub("debug")
        names = sorted(n for n in os.listdir(d) if n.startswith("hitches_") and n.endswith(".json"))
        for n in names[:-MAX_FILES]:
            os.remove(os.path.join(d, n))
    except Exception:
        pass


def _write(st):
    """The whole state to the file of this battle (atomic: temp + rename)."""
    try:
        doc = {"v": 1, "stamp": st["stamp"], "kind": st["kind"], "version": st.get("version"), "base": st["base"], "startedAtEpoch": st["wall0"],
               "periods": st["periods"], "wdLate": st["wd_late"], "stalls": st["stalls"], "beats": st["beats"], "tiny": st["tiny"],
               "frame": st["rec"].dump(), "settings": {"hitchS": HITCH_S, "lostOverS": LOST_OVER_S, "stall1S": STALL_1_S,
                                                       "stall2S": STALL_2_S, "watchS": WATCH_S, "wdLateS": WD_LATE_S}}
        blob = json.dumps(doc, separators=(",", ":"))
        if not isinstance(blob, bytes):
            blob = blob.encode("utf-8")
        p = _out_path(st["stamp"], st["kind"])
        tmp = p + ".tmp"
        with open(tmp, "wb") as fh:
            fh.write(blob)
        if os.path.isfile(p):
            os.remove(p)
        os.rename(tmp, p)
        st["written"] = _clock()
    except Exception:
        logs.exception("hitch_probe: write")


def _make_beat(gen, st):
    import BigWorld
    cb = BigWorld.callback
    clock = _clock
    rec = st["rec"]

    def beat():
        if st["gen"] != gen or not st["on"]:
            return
        now = clock()
        gap = now - st["last"]
        st["last"] = now
        t = now - st["clock0"] + st["t0"]
        rec.add(t, gap)
        st["beats"] += 1
        sec = int(t)
        if sec != st["sec"]:
            st["sec"] = sec
            rec.sample_entities(t, _entity_count())
        # a zero-delay callback is "the next frame"; should this client run it again in the same tick, drop to 4 ms instead of spinning
        if gap < 0.0003:
            st["tiny"] += 1
        else:
            st["tiny"] = 0
        cb(0.004 if st["tiny"] > 50 else 0, beat)
    return beat


def _watchdog(gen, st):
    me = threading.current_thread().ident
    main = st["main_ident"]
    flagged = 0
    prev = _clock()
    while st["gen"] == gen and st["on"]:
        time.sleep(WATCH_S)
        now = _clock()
        woke_late = now - prev - WATCH_S
        prev = now
        t = now - st["clock0"] + st["t0"]
        if woke_late > WD_LATE_S and len(st["wd_late"]) < MAX_WD_LATE:
            st["wd_late"].append([round(t, 3), int(woke_late * 1000)])
        late = now - st["last"]
        level = 2 if late >= STALL_2_S else (1 if late >= STALL_1_S else 0)
        if level == 0:
            flagged = 0
        elif level > flagged:
            flagged = level
            if len(st["stalls"]) < MAX_STALLS:
                try:
                    st["stalls"].append({"t": round(t, 3), "late": int(late * 1000), "wd": int(woke_late * 1000), "lvl": level,
                                         "th": thread_stacks((me,), main, _thread_names())})
                except Exception:
                    logs.exception("hitch_probe: stacks")
        if now - st.get("written", st["clock0"]) >= FLUSH_EVERY_S:
            _write(st)


def _start():
    """Called when the avatar is ready (the arena is loaded, the countdown runs)."""
    try:
        import BigWorld
        _stop()
        gen = _S["gen"] + 1
        _S["gen"] = gen
        base = _battle_base()
        now_c = _clock()
        replay = _is_replay()
        st = {"gen": gen, "on": True, "rec": Recorder(), "last": now_c, "clock0": now_c, "t0": time.time() - base, "base": base,
              "wall0": int(time.time()), "sec": -1, "beats": 0, "tiny": 0, "periods": [], "wd_late": [], "stalls": [],
              "main_ident": threading.current_thread().ident, "kind": "replay" if replay else "live",
              "stamp": time.strftime("%Y%m%d_%H%M%S"), "version": None}
        try:
            from statcollector import VERSION
            st["version"] = VERSION
        except Exception:
            pass
        st["written"] = now_c
        _S["gen"] = gen
        _S["st"] = st
        BigWorld.callback(0, _make_beat(gen, st))
        if config.get("hitch_probe_stacks", True):
            th = threading.Thread(target=_watchdog, args=(gen, st), name="StatCollectorHitchWatch")
            th.setDaemon(True)
            th.start()
        logs.note("hitch_probe: started ({0}, stacks {1})", st["kind"], bool(config.get("hitch_probe_stacks", True)))
    except Exception:
        logs.exception("hitch_probe: start")


def _stop():
    try:
        st = _S.get("st")
        if st is not None and st.get("on"):
            st["on"] = False
            _write(st)
            _prune_files()
            logs.note("hitch_probe: stopped, {0} frames, {1} hitches, {2} stalls with stacks", st["beats"], len(st["rec"].hitches), len(st["stalls"]))
        _S["st"] = None
    except Exception:
        logs.exception("hitch_probe: stop")


def _on_ready(*args):
    if config.get("hitch_probe", False):
        _start()


def _on_leave(*args):
    _stop()


def _on_period(*args):
    try:
        st = _S.get("st")
        if st is None or not st.get("on"):
            return
        import BigWorld
        period = getattr(getattr(BigWorld.player(), "arena", None), "period", None)
        t = time.time() - st["base"]
        st["periods"].append([round(t, 3), period])
    except Exception:
        pass


def install():
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onAvatarReady += _on_ready
        g_playerEvents.onAvatarBecomeNonPlayer += _on_leave
        g_playerEvents.onArenaPeriodChange += _on_period
        _subs.append(True)
    except Exception:
        logs.exception("hitch_probe: install")


def remove():
    _stop()
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onAvatarReady -= _on_ready
        g_playerEvents.onAvatarBecomeNonPlayer -= _on_leave
        g_playerEvents.onArenaPeriodChange -= _on_period
    except Exception:
        pass
    del _subs[:]
