# -*- coding: utf-8 -*-
"""Wiring: start/stop the mod, subscribe to the game events we need."""

import time

from statcollector import MOD_ID
from statcollector import VERSION
from statcollector import backup
from statcollector import battle_capture
from statcollector import config
from statcollector import debug
from statcollector import expected
from statcollector import gameface_widget
from statcollector import hotkey
from statcollector import lesta_api
from statcollector import logs
from statcollector import moe_snapshot
from statcollector import report_export
from statcollector import results as results_mod
from statcollector import snapshot
from statcollector import storage

_started = False
_results_svc = None
_my_account_id = None
_seen_arenas = set()
_warned_arenas = set()
_greeted_account_id = None


def start():
    global _started
    if _started:
        return
    _started = True
    logs.note("=== Stat Collector {0} starting ===", VERSION)

    config.load()
    storage.maybe_rebuild()
    ev = expected.load()
    lesta_api.set_expected(ev)
    snapshot.set_expected(ev)
    expected.maybe_refresh_async()

    lesta_api.start()
    battle_capture.install()
    _subscribe_results()
    _subscribe_lobby()
    hotkey.install()
    gameface_widget.install()
    moe_snapshot.install()
    _register_mods_list_button()
    logs.note("Stat Collector ready (press {0} in garage for the dashboard)", config.get("hotkey"))


def _register_mods_list_button():
    # optional: if me.poliroid.modslistapi is installed (a widely used
    # third-party mod that other mods register a garage button with),
    # register a button there too so the dashboard is reachable without
    # knowing the F9 hotkey. Does nothing if that mod is not installed.
    try:
        from gui.modsListApi import g_modsListApi
    except Exception:
        return
    try:
        g_modsListApi.addModification(
            id=MOD_ID, name=u"Stat Collector",
            description=u"Статистика боёв - открыть дашборд (F9)",
            enabled=True, login=True, lobby=True, callback=hotkey.trigger)
        logs.note("main: registered a garage button with modsListApi")
    except Exception:
        logs.exception("main: modsListApi registration failed")


def stop():
    global _started
    if not _started:
        return
    _started = False
    try:
        _unsubscribe_results()
        battle_capture.remove()
        hotkey.remove()
        gameface_widget.remove()
        moe_snapshot.remove()
        lesta_api.stop()
        try:
            from gui.modsListApi import g_modsListApi
            g_modsListApi.removeModification(MOD_ID)
        except Exception:
            pass
    except Exception:
        logs.exception("main: stop")
    logs.note("Stat Collector stopped")


# ---------------------------------------------------------------------------

def _subscribe_results():
    """Subscribe to *every* battle-results signal we can; _handle() dedupes by
    arenaUniqueID so double delivery is harmless."""
    global _results_svc
    got = []
    try:
        from helpers import dependency
        from skeletons.gui.battle_results import IBattleResultsService
        _results_svc = dependency.instance(IBattleResultsService)
        _results_svc.onResultPosted += _on_result_posted
        got.append("IBattleResultsService.onResultPosted")
    except Exception:
        logs.exception("main: IBattleResultsService unavailable")
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onBattleResultsReceived += _on_results_received
        got.append("g_playerEvents.onBattleResultsReceived")
    except Exception:
        logs.exception("main: onBattleResultsReceived unavailable")
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onBattleResults += _on_results_received
        got.append("g_playerEvents.onBattleResults")
    except Exception:
        pass
    try:
        from messenger.proto.events import g_messengerEvents
        g_messengerEvents.serviceChannel.onChatMessageReceived += _on_service_channel_message
        got.append("serviceChannel.onChatMessageReceived")
    except Exception:
        logs.exception("main: serviceChannel.onChatMessageReceived unavailable")
    if got:
        logs.note("main: subscribed to {0}", ", ".join(got))
    else:
        logs.error("main: could NOT subscribe to any battle-results event")


def _on_service_channel_message(messageId, message):
    # experimental, diagnostic-only: reverse-engineered from a real third-
    # party mod's decompiled source (BattlesHistory) - battle results also
    # flow through the in-game chat "service channel" as a
    # SYS_MESSAGE_TYPE.battleResults message, a completely different
    # delivery path from IBattleResultsService/g_playerEvents above. This
    # might be what actually delivers deferred results after an early exit
    # (real python.log evidence this session showed our existing
    # subscriptions never got one within one extra battle + ~17 minutes) -
    # logging only for now to confirm it fires at all before mapping its
    # different payload shape (playerVehicles/popUpRecords/isWinner, not
    # vehicles/personal/players) into the save pipeline.
    try:
        from chat_shared import SYS_MESSAGE_TYPE
        if message.type != SYS_MESSAGE_TYPE.battleResults.index():
            return
        data = message.data or {}
        logs.note("main: service-channel battleResults message: arenaUniqueID={0}, keys={1}",
                  data.get("arenaUniqueID"), list(data.keys()))
    except Exception:
        logs.exception("main: _on_service_channel_message")


def _unsubscribe_results():
    try:
        if _results_svc is not None:
            _results_svc.onResultPosted -= _on_result_posted
    except Exception:
        pass
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onBattleResultsReceived -= _on_results_received
    except Exception:
        pass
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onBattleResults -= _on_results_received
    except Exception:
        pass
    try:
        from messenger.proto.events import g_messengerEvents
        g_messengerEvents.serviceChannel.onChatMessageReceived -= _on_service_channel_message
    except Exception:
        pass


def _subscribe_lobby():
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onAccountShowGUI += _on_account_show_gui
    except Exception:
        logs.exception("main: could not subscribe to onAccountShowGUI")


def _on_account_show_gui(*args):
    global _my_account_id, _greeted_account_id
    try:
        _my_account_id = _resolve_account_id()
        hotkey._try_bind_inputhandler()
        gameface_widget._try_bind_inputhandler()
        moe_snapshot.capture_current()
        _check_abandoned_battle()
        # greet once per account id, not once per process: switching server
        # without exiting the client re-fires onAccountShowGUI for a
        # *different* account, and a plain one-shot flag would never greet
        # again for it (confirmed report: no "mod loaded" toast after a
        # server switch mid-session).
        if _my_account_id and _my_account_id != _greeted_account_id:
            _greeted_account_id = _my_account_id
            _greet()
        if config.get("snapshot_daily", True) and config.api_enabled() and _my_account_id:
            snapshot.mark_session_start(_my_account_id)
            snapshot.refresh_async(_my_account_id)
        backup.maybe_backup()
    except Exception:
        logs.exception("main: _on_account_show_gui")


def _check_abandoned_battle():
    """Saving is entirely event-driven off onResultPosted/onBattleResultsReceived
    /onBattleResults. If the player leaves before the arena actually finishes
    for everyone, none of those fire *yet* - but other mods show a "previous
    battle finished" chat toast even after you're already in a new one, so WoT
    does deliver these deferred results eventually, just later, to whatever
    screen you're on. We stay subscribed for the whole session regardless of
    game state, so that should still reach `_handle()` and save normally -
    this is purely a diagnostic in case it *doesn't*, so do NOT forget() the
    capture here: `_handle()` needs it (via battle_capture.get(uid)) to enrich
    the record whenever the deferred result does show up."""
    try:
        cap = battle_capture.latest()
        if not cap:
            return
        uid = cap.get("arenaUniqueID")
        if not uid or uid in _seen_arenas or uid in _warned_arenas:
            return
        _warned_arenas.add(uid)
        logs.note("main: arena {0} (geometry={1}) has no battle-results event yet "
                  "on returning to the garage - waiting for a deferred delivery",
                  uid, cap.get("geometry"))
        _try_pull_battle_results(uid)
    except Exception:
        logs.exception("main: _check_abandoned_battle")


def _try_pull_battle_results(arena_unique_id):
    """Experimental, diagnostic-only: instead of only waiting for a push
    event that real logs show often never arrives, actively ask the server
    for results by arenaUniqueID - reverse-engineered from a decade-old
    public mod (WoT-BRR) that used
    ``BigWorld.player()._doCmdInt3(AccountCommands.CMD_REQ_BATTLE_RESULTS,
    arenaUniqueID, 0, 0, callback)``. Not documented anywhere, not guaranteed
    to still exist or behave the same way on this client build, and the
    exact shape of whatever comes back is unconfirmed - this does NOT feed
    into the normal save pipeline yet. It only logs how far it gets (command
    sent? stream subscribed? payload decoded, and what does it look like?)
    so a real python.log from an early-exit battle tells us whether this
    path is even viable before investing in wiring it up for real. A "no
    developer key" concern doesn't apply here either way: this is a client-
    internal command available to any mod, unrelated to the Lesta web API's
    application_id (that's for fetching *other players'* stats over HTTP)."""
    try:
        import BigWorld
        import AccountCommands
        player = BigWorld.player()
        cmd = getattr(AccountCommands, "CMD_REQ_BATTLE_RESULTS", None)
        if player is None or cmd is None or not hasattr(player, "_doCmdInt3"):
            logs.note("main: active battle-results pull unavailable for arena {0} "
                      "(player={1}, cmd={2}, hasDoCmdInt3={3})",
                      arena_unique_id, player is not None, cmd,
                      hasattr(player, "_doCmdInt3") if player is not None else False)
            return

        def _decode(raw):
            try:
                import zlib
                try:
                    import cPickle as pickle
                except ImportError:
                    import pickle
                payload = pickle.loads(zlib.decompress(raw))
                shape = list(payload.keys()) if isinstance(payload, dict) else type(payload).__name__
                logs.note("main: active pull for arena {0} decoded ok, shape={1}",
                          arena_unique_id, shape)
            except Exception:
                logs.exception("main: active pull for arena {0} - decode failed", arena_unique_id)

        def _on_stream(requestID, resultID, data):
            logs.note("main: active pull stream for arena {0}: resultID={1}, {2} bytes",
                      arena_unique_id, resultID, len(data) if data else 0)
            if data:
                _decode(data)

        def _on_cmd_response(resultID, data, ext=None):
            res_stream = getattr(AccountCommands, "RES_STREAM", None)
            logs.note("main: active pull response for arena {0}: resultID={1}",
                      arena_unique_id, resultID)
            if res_stream is not None and resultID == res_stream:
                try:
                    player._subscribeForStream(data, _on_stream)
                except Exception:
                    logs.exception("main: active pull - _subscribeForStream failed for arena {0}",
                                    arena_unique_id)
            elif data:
                _decode(data)

        player._doCmdInt3(cmd, arena_unique_id, 0, 0, _on_cmd_response)
        logs.note("main: sent active battle-results pull for arena {0}", arena_unique_id)
    except Exception:
        logs.exception("main: active battle-results pull failed for arena {0}", arena_unique_id)


def _greet():
    from statcollector import notify
    key = config.get("hotkey", "KEY_F9").replace("KEY_", "")
    msg = u"Stat Collector {0} загружен. Клавиша {1} - открыть статистику боёв.".format(VERSION, key)
    if not config.api_enabled():
        msg += u" API Lesta выключен: впиши application_id в mods/configs/statcollector/config.json."
    ok = notify.garage_message(msg)
    logs.note("main: greeting shown ({0})", "ok" if ok else "notification API unavailable")


def _resolve_account_id():
    try:
        import BigWorld
        p = BigWorld.player()
        for a in ("databaseID", "id"):
            v = getattr(p, a, None)
            if v:
                return int(v)
    except Exception:
        pass
    try:
        from account_helpers import getAccountDatabaseID
        return int(getAccountDatabaseID())
    except Exception:
        return None


# ---------------------------------------------------------------------------

def _on_result_posted(*args):
    logs.note("main: onResultPosted fired ({0} args: {1})",
              len(args), ", ".join(type(a).__name__ for a in args))
    debug.dump_raw(args, "onResultPosted")
    _handle(results_mod.normalize_payload(*args))


def _on_results_received(*args):
    logs.note("main: battle-results event fired ({0} args: {1})",
              len(args), ", ".join(type(a).__name__ for a in args))
    debug.dump_raw(args, "onBattleResultsReceived")
    _handle(results_mod.normalize_payload(*args))


def _is_replay_playback():
    # BattleReplay.g_replayCtrl (module global, None outside a real client and
    # while no replay is loaded) / BattleReplay.isPlaying (real property,
    # confirmed against a current decompiled client source and against the
    # real wot-public-mods/replays-manager mod, which checks the exact same
    # module for this). Real bug (2026-09): watching someone else's replay in
    # the client fired the same onResultPosted/onBattleResultsReceived events
    # as a live battle, saving *their* personal stats under our own account -
    # confirmed from a real saved battle whose personal.accountId didn't match
    # any other battle's.
    try:
        import BattleReplay
        return bool(BattleReplay.g_replayCtrl and BattleReplay.g_replayCtrl.isPlaying)
    except Exception:
        return False


def _handle(payload):
    try:
        if _is_replay_playback():
            logs.note("main: battle-results fired during replay playback - "
                      "not a live battle, skipping")
            return
        if not payload:
            logs.warn("main: could not normalize battle-results payload "
                      "(see data/debug/*); nothing saved")
            _notify(u"бой НЕ записан - формат результата не распознан, "
                    u"пришли data/debug из папки мода", good=False)
            return
        debug.dump_first_result(payload)

        uid = payload.get("arenaUniqueID") or (payload.get("common", {}) or {}).get("arenaUniqueID")
        if uid and uid in _seen_arenas:
            return
        if uid:
            _seen_arenas.add(uid)

        cap = battle_capture.get(uid) if uid else battle_capture.latest()
        record = results_mod.parse(payload, expected.get(), capture=cap,
                                   my_account_id=_my_account_id or _resolve_account_id())
        if not record:
            logs.warn("main: parser returned nothing")
            _notify(u"бой НЕ записан - ошибка разбора, пришли data/debug", good=False)
            return
        storage.save_battle(record)
        # regenerate index.html now (not just on F9) so a dashboard tab left
        # open in a browser shows this battle on a plain page reload -
        # write_report() is a local, side-effect-free file write, cheap
        # enough to run after every battle without gating it behind a config
        # flag the way the F9-triggered auto-*open* behaviour is.
        report_export.write_report_async()

        m = record.get("map", {})
        res = {"win": u"победа", "lose": u"поражение", "draw": u"ничья"}.get(record.get("result"), u"?")
        p = record.get("personal", {})
        _notify(u"бой записан · {0} · {1} · урон {2} · WN8 {3}".format(
            m.get("name") or u"?", res, p.get("damage") or 0,
            int(p["wn8"]) if p.get("wn8") is not None else u"—"))

        account_ids = _collect_account_ids(record)
        lesta_api.enrich_accounts(account_ids)

        if uid:
            battle_capture.forget(uid)
    except Exception:
        logs.exception("main: _handle")


def _notify(text, good=True):
    try:
        from statcollector import notify
        notify.garage_message(u"Stat Collector: " + text, good=good)
    except Exception:
        pass


def _collect_account_ids(record):
    ids = set()
    for team in (record.get("teams") or {}).values():
        for pl in team.get("players", []) or []:
            if pl.get("accountId"):
                ids.add(pl["accountId"])
    return ids
