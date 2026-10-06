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
from statcollector import ingame_dashboard
from statcollector import kttc_api
from statcollector import logs
from statcollector import missing
from statcollector import moe_snapshot
from statcollector import replay_actions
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
_pending_replay_arena_id = None
_pending_replay_mtime = None
_pending_moe_tcd = None
# arenaUniqueID -> service-channel summary still waiting to see whether the normal
# full-results path delivers the battle first (see _flush_service_pending)
_service_pending = {}


def start():
    global _started
    if _started:
        return
    _started = True
    logs.note("=== Stat Collector {0} starting ===", VERSION)

    config.load()
    storage.maybe_rebuild()
    try:
        if storage.reindex_missing():
            storage.rebuild_all()  # the derived stores never saw those battles either
    except Exception:
        logs.exception("main: reindex_missing")
    expected.load()
    expected.maybe_refresh_async()

    kttc_api.start()
    battle_capture.install()
    _subscribe_results()
    _subscribe_lobby()
    _subscribe_battle_start()
    hotkey.install()
    gameface_widget.install()
    moe_snapshot.install()
    _register_mods_list_button()
    missing.report_previous_sessions()
    missing.scan_in_background()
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
        # best-effort: if the game happens to close with a replay still
        # pending (see _flush_pending_replay), one last check costs nothing
        # and might catch a slot refresh that already happened.
        _flush_pending_replay()
        missing.on_shutdown()
        _unsubscribe_results()
        _unsubscribe_battle_start()
        battle_capture.remove()
        hotkey.remove()
        gameface_widget.remove()
        ingame_dashboard.shutdown()
        moe_snapshot.remove()
        kttc_api.stop()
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
    # delivery path from IBattleResultsService/g_playerEvents above.
    #
    # CONFIRMED (2026-09-30, real python.log from a session with 18 battles,
    # 6 left early): this message fired for all 18/18 battles - 100%
    # coverage, including every single one of the 6 early-exits whose
    # battleResultsCache.get() pull (_try_pull_battle_results) never
    # resolved (stuck returning errorCode=-5 for 10+ minutes across 8+
    # retries, until the client was closed and the in-memory retry state
    # was lost with it - the deferred-delivery mechanism genuinely does
    # not survive past the session that abandoned the battle). One of
    # those 6 even carried "isPrematureLeave" in its own key list. This is
    # a real, reliable alternative source for exactly the battles the
    # other path keeps failing on - logging + a one-time full dict dump
    # (not just key names) so the exact field shapes
    # (playerVehicles/popUpRecords/isWinner/team/... vs. the normal
    # vehicles/personal/players/common) can be mapped into the save
    # pipeline next, without guessing at what an unlisted key means.
    try:
        from chat_shared import SYS_MESSAGE_TYPE
        if message.type != SYS_MESSAGE_TYPE.battleResults.index():
            return
        data = message.data or {}
        logs.note("main: service-channel battleResults message: arenaUniqueID={0}, keys={1}",
                  data.get("arenaUniqueID"), list(data.keys()))
        debug.dump_dict_once("serviceChannelBattleResults", data)
        uid = data.get("arenaUniqueID")
        missing.note_summary(uid)
        if uid and config.get("save_early_exit_battles", True):
            _service_pending[uid] = data
            import BigWorld
            BigWorld.callback(10.0, _flush_service_pending)
    except Exception:
        logs.exception("main: _on_service_channel_message")


def _flush_service_pending():
    """A service-channel summary means the battle is over for everyone, so its
    FULL results are now available to ask for (the same request the game's own
    results window makes) - real log 2026-10-03: the summary of a battle left
    early arrived at 00:24:10, and the pull sent at 00:25:08 failed only because
    another pull had been sent in the same instant (RES_COOLDOWN, -5), not
    because the data was missing. Pulls therefore go one at a time (see
    _pull_pump); the summary-only record (_save_from_service) is the fallback
    after a few failed tries. Garage only, never mid-battle."""
    try:
        if not _service_pending or not ingame_dashboard._in_lobby():
            return
        for uid in list(_service_pending):
            if uid in _seen_arenas:
                _service_pending.pop(uid, None)  # the full results got there first
            else:
                _try_pull_battle_results(uid)
    except Exception:
        logs.exception("main: _flush_service_pending")


def _save_from_service(uid, data):
    if _is_replay_playback():
        return
    _seen_arenas.add(uid)
    cap = battle_capture.get_exact(uid)
    record = results_mod.parse_service_channel(
        data, expected.get(), capture=cap,
        my_account_id=_my_account_id or _resolve_account_id())
    if not record:
        logs.warn("main: service-channel summary of arena {0} could not be parsed", uid)
        return
    if not storage.save_battle(record):
        _seen_arenas.discard(uid)
        logs.error("main: early-exit battle {0} could not be saved - will retry", uid)
        return
    _remember_moe_tank(record)
    m = record.get("map", {})
    res = {"win": u"победа", "lose": u"поражение", "draw": u"ничья"}.get(record.get("result"), u"?")
    p = record.get("personal", {})
    logs.note("main: saved early-exit battle {0} from the service-channel summary "
              "(capture: {1})", uid, "yes" if cap else "no")
    _notify(u"бой записан (вышли до конца, неполные данные) · {0} · {1} · опыт {2}".format(
        m.get("name") or u"?", res, p.get("xp") or 0))
    kttc_api.enrich_accounts(_collect_account_ids(record))
    battle_capture.forget(uid)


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


def _subscribe_battle_start():
    # user's explicit call (2026-10-01): start KTTC roster lookups as soon
    # as the roster is known, not after the battle ends - a real battle
    # runs several minutes, so trickling ~30 requests across that window
    # (see kttc_api.kttc_min_gap_seconds) means there's no burst of traffic
    # right after every single battle, even before wide adoption is a
    # factor. battle_capture.install() is called before this in start(), so
    # its own onAvatarReady handler (which populates vehicleIdToAccount)
    # has already run by the time this one fires for the same event.
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onAvatarReady += _on_avatar_ready_for_kttc
    except Exception:
        logs.exception("main: could not subscribe to onAvatarReady for kttc_api")
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onAvatarBecomePlayer += _on_become_player_missing
        g_playerEvents.onAvatarBecomeNonPlayer += _on_become_non_player_missing
    except Exception:
        logs.exception("main: could not subscribe the missing-battle journal")


def _unsubscribe_battle_start():
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onAvatarReady -= _on_avatar_ready_for_kttc
    except Exception:
        pass
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onAvatarBecomePlayer -= _on_become_player_missing
        g_playerEvents.onAvatarBecomeNonPlayer -= _on_become_non_player_missing
    except Exception:
        pass


def _on_become_player_missing(*args):
    # battle_capture.install() ran first, so its handler has already set _current_uid
    if not _is_replay_playback():
        missing.on_battle_start(getattr(battle_capture, "_current_uid", None), battle_capture.latest())


def _on_become_non_player_missing(*args):
    missing.on_battle_left(getattr(battle_capture, "_current_uid", None))


def _on_avatar_ready_for_kttc():
    try:
        cap = battle_capture.latest()
        if not cap:
            return
        account_ids = set(int(a) for a in (cap.get("vehicleIdToAccount") or {}).values() if a)
        kttc_api.enrich_accounts(account_ids)
    except Exception:
        logs.exception("main: _on_avatar_ready_for_kttc")


def _on_account_show_gui(*args):
    global _my_account_id, _greeted_account_id, _pending_moe_tcd
    try:
        _my_account_id = _resolve_account_id()
        hotkey._try_bind_inputhandler()
        gameface_widget._try_bind_inputhandler()
        moe_snapshot.capture_current_soon()
        if _pending_moe_tcd:
            moe_snapshot.capture_tank_soon(_pending_moe_tcd)
            _pending_moe_tcd = None
        _check_abandoned_battle()
        if _service_pending:
            import BigWorld
            BigWorld.callback(3.0, _flush_service_pending)
        # extra safety net alongside the flush already attempted from
        # _handle() at the next battle's results - covers a slot refresh
        # that happens later than that for whatever reason, at essentially
        # no cost (a single mtime check).
        _flush_pending_replay()
        # greet once per account id, not once per process: switching server
        # without exiting the client re-fires onAccountShowGUI for a
        # *different* account, and a plain one-shot flag would never greet
        # again for it (confirmed report: no "mod loaded" toast after a
        # server switch mid-session).
        if _my_account_id and _my_account_id != _greeted_account_id:
            _greeted_account_id = _my_account_id
            _greet()
        if config.get("snapshot_daily", True) and _my_account_id:
            snapshot.mark_session_start()
            snapshot.ensure_baseline(_my_account_id)
        backup.maybe_backup()
    except Exception:
        logs.exception("main: _on_account_show_gui")


def _check_abandoned_battle():
    """Saving is entirely event-driven off onResultPosted/onBattleResultsReceived
    /onBattleResults. If the player leaves before the arena actually finishes
    for everyone, none of those fire *yet*, so we also actively pull
    (`_try_pull_battle_results`) every still-unresolved capture on each
    garage visit.

    Real bug (2026-09, "опять не показываются бои из которых вышел до конца
    боя"): this used to only look at `battle_capture.latest()`, i.e. only
    the *current* arena (`_current_uid`). Leaving battle A early, then
    playing battle B to completion, moves `_current_uid` to B - A is still
    sitting unresolved in battle_capture's captures dict, but latest() can
    never see it again, so it was warned about (and pulled) exactly once,
    right after leaving A, and never retried even if that first pull failed
    because the server hadn't finished computing A's results yet. Now walks
    every pending capture (`battle_capture.pending()`), not just the latest
    one, and retries the pull on every garage visit until `_handle()`
    actually saves it (which calls battle_capture.forget(uid), dropping it
    out of pending()) - safe to repeat, `_handle()` dedupes by
    arenaUniqueID via _seen_arenas regardless of which path delivers it."""
    try:
        for uid in battle_capture.pending():
            if not uid or uid in _seen_arenas:
                continue
            if uid not in _warned_arenas:
                _warned_arenas.add(uid)
                cap = battle_capture.get(uid)
                logs.note("main: arena {0} (geometry={1}) has no battle-results event yet "
                          "on returning to the garage - waiting for a deferred delivery",
                          uid, cap.get("geometry") if cap else None)
            _try_pull_battle_results(uid)
    except Exception:
        logs.exception("main: _check_abandoned_battle")


_pull_queue = []        # arenaUniqueIDs waiting for a battleResultsCache.get
_pull_busy = False
_pull_token = 0
_pull_tries = {}        # uid -> attempts made for a battle known to be finished
_PULL_GAP = 4.0         # pause between two requests
_PULL_GAP_COOLDOWN = 12.0   # after RES_COOLDOWN (-5): the client throttles requests sent back to back
_PULL_MAX_TRIES = 6     # then fall back to the summary-only record


def _schedule(delay, fn):
    try:
        import BigWorld
        BigWorld.callback(delay, fn)
    except Exception:
        pass


def _try_pull_battle_results(arena_unique_id):
    """Actively ask the client's own battle-results cache for a deferred
    result instead of only waiting for a push event that real logs show can
    take ~17 minutes or never arrive after an early exit.

    Was previously a hand-rolled ``_doCmdInt3(CMD_REQ_BATTLE_RESULTS, ...)``
    +  ``_subscribeForStream`` pair reverse-engineered from a decade-old
    public mod - confirmed (2026-09, real decompiled client source) that
    call was right but both callbacks had swapped/wrong argument order
    (Account._doCmdInt3 invokes its callback as (requestID, resultID,
    errorStr), not (resultID, data, ext); the stream callback fires as
    (isSuccess, data), not (requestID, resultID, data)), so it silently
    never worked. Replaced with the real official wrapper instead -
    ``BigWorld.player().battleResultsCache.get(arenaUniqueID, callback)`` -
    confirmed to be exactly what IBattleResultsService.requestResults uses
    internally (gui/shared/gui_items/processors/common.py::
    BattleResultsGetter._request). Its callback receives
    (errorCode, resultsDict) where resultsDict is already run through
    convertToFullForm() - the same shape onBattleResultsReceived hands
    _on_results_received, so it can go straight through the normal
    normalize_payload()/_handle() pipeline. _handle() already dedupes by
    arenaUniqueID via _seen_arenas, so this is safe to fire even if the
    normal push event ends up arriving too (whichever gets there first
    wins, the second is a no-op)."""
    if arena_unique_id not in _pull_queue:
        # a battle known to be finished (its summary arrived) goes first
        if arena_unique_id in _service_pending:
            _pull_queue.insert(0, arena_unique_id)
        else:
            _pull_queue.append(arena_unique_id)
    _pull_pump()


def _pull_pump():
    """One battleResultsCache.get at a time: requests sent back to back are
    answered -5 (cooldown) by the client without ever asking the server."""
    global _pull_busy, _pull_token
    if _pull_busy or not _pull_queue:
        return
    uid = _pull_queue.pop(0)
    if uid in _seen_arenas:
        _service_pending.pop(uid, None)
        return _pull_pump()
    try:
        import BigWorld
        player = BigWorld.player()
        cache = getattr(player, "battleResultsCache", None)
        if player is None or cache is None:
            logs.note("main: active battle-results pull unavailable for arena {0} "
                      "(player={1}, hasCache={2})",
                      uid, player is not None, cache is not None)
            return
        _pull_busy = True
        _pull_token += 1
        token = _pull_token

        def _on_result(error_code, results_dict):
            if token == _pull_token:
                _pull_done(uid, error_code, results_dict)

        cache.get(uid, _on_result)
        logs.note("main: sent active battle-results pull for arena {0}", uid)
        _schedule(30.0, lambda: _pull_watchdog(token))
    except Exception:
        _pull_busy = False
        logs.exception("main: active battle-results pull failed for arena {0}", uid)


def _pull_watchdog(token):
    global _pull_busy
    if _pull_busy and token == _pull_token:
        logs.warn("main: battle-results pull never answered, releasing the queue")
        _pull_busy = False
        _pull_pump()


def _pull_done(uid, error_code, results_dict):
    global _pull_busy
    _pull_busy = False
    logs.note("main: active pull response for arena {0}: errorCode={1}", uid, error_code)
    missing.note_pull(uid, error_code)
    try:
        if results_dict:
            _handle(results_mod.normalize_payload(results_dict))
        if uid in _service_pending:
            if uid in _seen_arenas:
                _service_pending.pop(uid, None)
                _pull_tries.pop(uid, None)
            else:
                # the battle is over (summary received) yet no full results: try a
                # few more times, then keep what the summary has
                _pull_tries[uid] = _pull_tries.get(uid, 0) + 1
                if _pull_tries[uid] >= _PULL_MAX_TRIES:
                    data = _service_pending.pop(uid, None)
                    _pull_tries.pop(uid, None)
                    if data is not None:
                        logs.note("main: full results of arena {0} never arrived, saving the summary only", uid)
                        _save_from_service(uid, data)
                else:
                    if uid not in _pull_queue:
                        _pull_queue.append(uid)
    except Exception:
        logs.exception("main: _pull_done")
    _schedule(_PULL_GAP_COOLDOWN if error_code == -5 else _PULL_GAP, _pull_pump)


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
    # diagnostic-only: confirmed (2026-09, real decompiled client source)
    # that IBattleResultsService.onResultPosted fires with
    # (reusableInfo, statsCtrl, resultsWindow) - wrapper objects with
    # __slots__ and none of the dict-like shapes normalize_payload() looks
    # for, so this can never actually parse. Calling _handle() here used to
    # fire a spurious "бой НЕ записан" toast on *every* battle, right
    # alongside the real, correct one from onBattleResultsReceived below.
    # Kept subscribed (and dumped) only so debug.dump_raw() can capture a
    # real reusableInfo/statsCtrl/resultsWindow triple if this ever needs a
    # proper parser (see reusableInfo.common/.personal/.players/.vehicles/
    # .avatars properties) - not attempting that until there's a real need.
    logs.note("main: onResultPosted fired ({0} args: {1})",
              len(args), ", ".join(type(a).__name__ for a in args))
    debug.dump_raw(args, "onResultPosted")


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
        if not storage.save_battle(record):
            # nothing was written: let the next delivery (garage pull / service-channel summary) try again
            if uid:
                _seen_arenas.discard(uid)
            logs.error("main: battle {0} could not be saved - will retry on the next delivery", uid)
            return
        _save_replay(record.get("id"))
        _remember_moe_tank(record)
        # regenerate index.html now (not just on F9) so a dashboard tab left
        # open in a browser shows this battle on a plain page reload -
        # write_report() is a local, side-effect-free file write, cheap
        # enough to run after every battle without gating it behind a config
        # flag the way the F9-triggered auto-*open* behaviour is.
        if config.get("auto_refresh_report", False):
            report_export.write_report_async()

        m = record.get("map", {})
        res = {"win": u"победа", "lose": u"поражение", "draw": u"ничья"}.get(record.get("result"), u"?")
        p = record.get("personal", {})
        _notify(u"бой записан · {0} · {1} · урон {2} · WN8 {3}".format(
            m.get("name") or u"?", res, p.get("damage") or 0,
            int(p["wn8"]) if p.get("wn8") is not None else u"—"))

        account_ids = _collect_account_ids(record)
        kttc_api.enrich_accounts(account_ids)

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


def _save_replay(arena_id):
    """Queue this just-finished battle's replay for saving - NOT an
    immediate copy. Real bug (2026-09, "для боя 92 показывается реплей от
    боя 91"): WG's shared "last battle" replay slot does not yet reflect
    *this* battle by the time we're handed its results (confirmed by a real,
    consistent one-battle lag) - copying immediately just re-saves the
    *previous* battle's recording under the new battle's id every time.
    Instead: flush whatever was already pending (from the previous battle -
    by now its recording should genuinely be the one sitting in the slot),
    then remember *this* battle's id + the slot's current mtime as the new
    pending entry. See _flush_pending_replay()."""
    global _pending_replay_arena_id, _pending_replay_mtime
    try:
        _flush_pending_replay()
        _pending_replay_arena_id = arena_id
        _pending_replay_mtime = replay_actions.source_mtime()
    except Exception:
        logs.exception("main: _save_replay")


def _remember_moe_tank(record):
    """Remember this battle's tank so the next garage visit can pull a fresh
    marks-of-excellence dossier snapshot for the exact tank that was just
    played, instead of only whatever happens to be selected by then - see
    moe_snapshot.py's module docstring for why capture_current_soon() alone
    misses this. Mirrors _save_replay()'s pending-until-next-garage-visit
    pattern; consumed from _on_account_show_gui()."""
    global _pending_moe_tcd
    try:
        tcd = (record.get("personal") or {}).get("vehicle", {}).get("typeCompDescr")
        if tcd:
            _pending_moe_tcd = tcd
    except Exception:
        logs.exception("main: _remember_moe_tank")


def _flush_pending_replay():
    """Copy the pending battle's replay out of WG's shared slot, but only
    once that slot's mtime has actually changed since the battle finished -
    i.e. only once we can be sure it holds a *new* recording, not whatever
    was already sitting there. Safe to call opportunistically as often as
    we like (on the next battle's results, every garage visit, mod
    shutdown): a no-op if there's nothing pending or the slot hasn't
    refreshed yet."""
    global _pending_replay_arena_id, _pending_replay_mtime
    if _pending_replay_arena_id is None:
        return
    try:
        mtime = replay_actions.source_mtime()
        if mtime is None:
            return
        if mtime == _pending_replay_mtime and not replay_actions.slot_is_battle(_pending_replay_arena_id):
            return  # slot hasn't been refreshed yet - keep waiting
        path = replay_actions.save_battle_replay(_pending_replay_arena_id)
        if path:
            storage.mark_replay_saved(_pending_replay_arena_id)
    except Exception:
        logs.exception("main: _flush_pending_replay")
    _pending_replay_arena_id = None
    _pending_replay_mtime = None


def _collect_account_ids(record):
    ids = set()
    for team in (record.get("teams") or {}).values():
        for pl in team.get("players", []) or []:
            if pl.get("accountId"):
                ids.add(pl["accountId"])
    return ids
