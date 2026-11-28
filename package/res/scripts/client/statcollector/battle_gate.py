# -*- coding: utf-8 -*-
"""Is the player in a battle right now? One answer for the whole mod.

A battle (the arena loading, the fight, the results screen inside the arena) is the time in which the mod's background threads must not
compete with the game's main thread: in Python 2 a thread that computes in pure Python makes the game thread wait for the GIL for tens of
milliseconds at a time. Measured on the player's own battles of 2026-11-27 (python.log of the mod against the per-second FPS of the same
battles): every background rebuild of the report froze the game for about 0.7 s (the FPS of that second was 51-54) and cost another three
seconds of 140-170 FPS; outside the rebuilds the FPS of the same battles was 198.5 and never fell below 120. A battle had two to three of
them (they are started by the saved battle, by the clan / glory-point readings and by the notices of the notification centre).

So whoever has heavy work to do asks ``in_battle()`` and holds it back until the avatar is gone (``on_leave`` tells when).
The state is the avatar's life: ``onAvatarBecomePlayer`` .. ``onAvatarBecomeNonPlayer``; a replay is a battle too.
"""

import time

from statcollector import logs

MAX_BATTLE_S = 45 * 60      # a safety net: no battle runs this long, a lost "left the battle" event must not hold the work back for ever

_since = [None]             # time.time() of the avatar becoming the player, None outside a battle
_leave_listeners = []


def in_battle():
    t = _since[0]
    return t is not None and 0 <= time.time() - t < MAX_BATTLE_S


def enter(*args):
    _since[0] = time.time()


def leave(*args):
    was = _since[0] is not None
    _since[0] = None
    if not was:
        return
    for fn in list(_leave_listeners):
        try:
            fn()
        except Exception:
            logs.exception("battle_gate: a listener of the end of the battle failed")


def on_leave(fn):
    """``fn()`` is called (on the thread that delivers the game's event) when the player is out of a battle. Registering twice is a no-op."""
    if fn not in _leave_listeners:
        _leave_listeners.append(fn)


def install():
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onAvatarBecomePlayer += enter
        g_playerEvents.onAvatarBecomeNonPlayer += leave
    except Exception:
        logs.exception("battle_gate: could not subscribe to the avatar events")


def remove():
    """The mod is stopping: nothing may wait for the end of a battle any more."""
    _since[0] = None
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onAvatarBecomePlayer -= enter
        g_playerEvents.onAvatarBecomeNonPlayer -= leave
    except Exception:
        pass
