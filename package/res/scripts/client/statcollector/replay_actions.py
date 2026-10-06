# -*- coding: utf-8 -*-
"""Permanently save each battle's replay, right after we save the battle
record itself.

WG only auto-saves ONE replay slot (confirmed real filename from a sample
the user sent: ``replays/replay_last_battle.mtreplay``), overwritten by the
very next battle - so watching an arbitrary *past* battle's replay is
impossible unless we copy it out before that happens. This module does
exactly that: copies the current "last battle" replay into our own data
folder, keyed by arenaUniqueID, the moment a battle is saved.

Launching the copy is deliberately NOT automated from the web dashboard:
browsers do not allow a clicked link to execute a local program
(``WorldOfTanks.exe "<path>.mtreplay"`` is the real, documented way to open
one - see wargaming.net support - but that's an exe launch, not something
any web page can trigger for security reasons). The dashboard instead shows
the saved file's path so the user can open it themselves (double-click in
Explorer plays it via the client's own file association) - see
``openBattle()`` in dashboard.html.

Real bug (2026-09, "для боя 92 показывается реплей от боя 91"): the timing
assumption this module used to make - that the "last battle" replay slot
already reflects *this* battle by the time its results are delivered to us -
was wrong, confirmed by a real, consistent one-battle lag reported by the
user (every single battle showed the *previous* one's replay). WG evidently
doesn't finalize the slot until sometime after we've already been handed
results (most likely when the *next* battle's recording starts, though the
exact trigger isn't confirmed - only the fact that it's later than we
assumed). Fixed in main.py: instead of copying the slot immediately and
mislabeling whatever's still sitting in it, main.py remembers the finishing
battle's arena id as "pending" together with the slot's current mtime
(source_mtime() below), and only actually copies it once that mtime
changes - whenever that turns out to happen, the changed content is finally
guaranteed to be a *new* recording, not the stale one.
"""

import os
import shutil

from statcollector import logs
from statcollector import paths

_REPLAY_FILENAME = "replay_last_battle.mtreplay"


def _source_replay_path():
    return os.path.join(paths.game_dir(), "replays", _REPLAY_FILENAME)


def _dest_replay_path(arena_unique_id):
    return os.path.join(paths.sub("replays"), u"{0}.mtreplay".format(arena_unique_id))


def source_mtime():
    """Modification time of WG's shared "last battle" replay slot, or None
    if it doesn't exist (yet, or replay recording is disabled). Used by
    main.py to detect when the slot has actually been refreshed with a new
    recording, instead of assuming it's already ready the moment a battle's
    results arrive."""
    try:
        src = _source_replay_path()
        if os.path.isfile(src):
            return os.path.getmtime(src)
    except Exception:
        logs.exception("replay_actions: source_mtime failed")
    return None


def _slot_arena_id():
    """arenaUniqueID written in the header of the "last battle" slot, or None when unknown."""
    try:
        from statcollector import missing
        head = missing.read_replay_header(_source_replay_path())
        uid = (head or {}).get("arenaUniqueID")
        return str(uid) if uid else None
    except Exception:
        return None


def slot_is_battle(arena_unique_id):
    """True when the slot certainly holds THIS battle's recording (header id equals the battle id)."""
    return _slot_arena_id() == str(arena_unique_id)


def save_battle_replay(arena_unique_id):
    """Copy the current "last battle" replay to a permanent, per-battle
    location. Returns the saved path, or None if there was nothing to copy
    (no replay recording enabled, or the slot doesn't exist under the name
    we expect)."""
    if not arena_unique_id:
        return None
    try:
        src = _source_replay_path()
        if not os.path.isfile(src):
            logs.note("replay_actions: no replay to save for arena {0} (no {1})",
                      arena_unique_id, src)
            return None
        dst = _dest_replay_path(arena_unique_id)
        if os.path.isfile(dst):
            return dst  # already saved (e.g. a re-delivered result)
        slot_id = _slot_arena_id()
        if slot_id is not None and slot_id != str(arena_unique_id):
            # real data 2026-10: 11 of 38 saved replays were the NEXT battle's recording filed under the previous id
            # (an early exit leaves the previous battle pending while the slot already holds a newer one)
            logs.note("replay_actions: slot holds arena {0}, not {1} - not copying (it would be filed under the wrong battle)",
                      slot_id, arena_unique_id)
            return None
        shutil.copy2(src, dst)
        logs.note("replay_actions: saved replay for arena {0} -> {1}", arena_unique_id, dst)
        return dst
    except Exception:
        logs.exception("replay_actions: save_battle_replay failed for arena {0}", arena_unique_id)
        return None


def has_saved_replay(arena_unique_id):
    return arena_unique_id is not None and os.path.isfile(_dest_replay_path(arena_unique_id))
