# -*- coding: utf-8 -*-
"""In-garage actions for the last battle: reopen the native post-battle
results popup, or watch the client's own auto-saved replay. Both trigger
from the F10 gameface panel (gameface_widget.py) rather than the web
dashboard - the dashboard is a static page in an external browser with no
channel back into the running game process, so any action that needs to
call into the client has to live in-game.

Both APIs are real and confirmed (2026-09) against the decompiled client
source (github.com/izeberg/wot-src), not guessed:

    gui.shared.event_dispatcher.showBattleResultsWindow(arenaUniqueID, bonusType)
    BattleReplay.g_replayCtrl.play(fileName)

Neither has been tested against a live client yet - every entry point here
is guarded so a failure can't take the rest of the mod down with it.
"""

import os

from statcollector import logs
from statcollector import paths
from statcollector import storage

# WG's own auto-saved "last battle" replay slot - confirmed to exist under
# this exact name from one real file the user sent (D:\games\Tanki\replays\
# replay_last_battle.mtreplay), not from documented client behaviour. If a
# future client version names this slot differently, watch_last_replay()
# just reports "no replay found" instead of guessing further.
_REPLAY_FILENAME = "replay_last_battle.mtreplay"


def _last_battle_record():
    idx = storage.read_index()
    if not idx:
        return None
    return storage.read_battle(idx[-1].get("file"))


def show_last_battle_results():
    """Reopen WG's own native post-battle results popup for the last battle
    we saved. showBattleResultsWindow() takes just the arena id + bonus
    type, not a full payload - the client re-fetches/re-renders from
    wherever it keeps that internally, so how far back this works (does it
    still resolve a week-old arenaUniqueID?) is unverified."""
    try:
        record = _last_battle_record()
        if not record:
            logs.warn("replay_actions: no saved battle to show results for")
            return False
        arena_id = record.get("id")
        bonus_type = record.get("battleTypeId")
        if not arena_id or bonus_type is None:
            logs.warn("replay_actions: last battle record missing id/battleTypeId")
            return False
        from gui.shared import event_dispatcher
        event_dispatcher.showBattleResultsWindow(int(arena_id), bonus_type)
        logs.note("replay_actions: showBattleResultsWindow({0}, {1})", arena_id, bonus_type)
        return True
    except Exception:
        logs.exception("replay_actions: show_last_battle_results failed")
        _notify(u"не удалось открыть результаты боя, смотри python.log", good=False)
        return False


def _replays_dir():
    return os.path.join(paths.game_dir(), "replays")


def watch_last_replay():
    """Play WG's own auto-saved "last battle" replay in-process - no game
    restart needed (BattleReplay.g_replayCtrl.play() switches the client
    into playback directly)."""
    try:
        path = os.path.join(_replays_dir(), _REPLAY_FILENAME)
        if not os.path.isfile(path):
            logs.warn("replay_actions: no replay file at {0}", path)
            _notify(u"файл реплея последнего боя не найден", good=False)
            return False
        import BattleReplay
        ctrl = BattleReplay.g_replayCtrl
        if ctrl is None:
            logs.warn("replay_actions: BattleReplay.g_replayCtrl unavailable")
            return False
        ok = ctrl.play(path)
        logs.note("replay_actions: BattleReplay.g_replayCtrl.play({0}) -> {1}", path, ok)
        if not ok:
            _notify(u"не удалось запустить реплей, смотри python.log", good=False)
        return bool(ok)
    except Exception:
        logs.exception("replay_actions: watch_last_replay failed")
        _notify(u"не удалось запустить реплей, смотри python.log", good=False)
        return False


def _notify(text, good=True):
    try:
        from statcollector import notify
        notify.garage_message(u"Stat Collector: " + text, good=good)
    except Exception:
        pass
