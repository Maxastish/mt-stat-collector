# -*- coding: utf-8 -*-
"""Wiring: start/stop the mod, subscribe to the game events we need."""

import time

from statcollector import MOD_ID
from statcollector import VERSION
from statcollector import accounts
from statcollector import backup
from statcollector import battle_capture
from statcollector import battle_gate
from statcollector import client_results
from statcollector import collect
from statcollector import config
from statcollector import debug
from statcollector import expected
from statcollector import gameface_widget
from statcollector import hitch_probe
from statcollector import hotkey
from statcollector import ingame_dashboard
from statcollector import kttc_api
from statcollector import clan_elo
from statcollector import sprint_fame
from statcollector import logs
from statcollector import missing
from statcollector import moe_snapshot
from statcollector import notice_tap
from statcollector import playtime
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
_pending_moe_tcd = None
_pending_moe_acc = None   # the account that played that tank (its dossier is the one to read, not the next login's)
# arenaUniqueID -> service-channel summary still waiting to see whether the normal
# full-results path delivers the battle first (see _flush_service_pending)
_service_pending = {}
# FE2: the "new version" rectangle in the middle of the screen, once per game start
_hangar_listener = None     # (event type, handler) while subscribed to HangarSimpleEvent.HANGAR_LOADED
_notice_scheduled = False   # the first hangar of this run already scheduled the notice


def start():
    global _started
    if _started:
        return
    _started = True
    logs.note("=== Stat Collector {0} starting ===", VERSION)

    config.load()
    battle_gate.install()           # background rebuilds of the report wait while a battle is on (battle_gate.py)
    client_results.snapshot()       # the client deletes its results cache at the login that follows: keep a copy first (client_results.py)
    storage.maybe_rebuild()
    try:
        if storage.reindex_missing():
            storage.rebuild_all()  # the derived stores never saw those battles either
    except Exception:
        logs.exception("main: reindex_missing")
    expected.load()
    expected.maybe_refresh_async()

    kttc_api.start()
    try:
        clan_elo.start()
        clan_elo.enqueue(storage.skirmish_clan_tags())    # the clans of every Вылазка battle in the index (a day-old reading is not asked again)
    except Exception:
        logs.exception("main: clan_elo start")
    try:
        sprint_fame.start()                                # the glory points of a Спринт are read after a Вылазка battle (storage.save_battle)
        acc_, tag_ = storage.latest_skirmish_clan()
        sprint_fame.startup(tag_, acc_)                    # ... and once now, when a Вылазка was played lately: the state before the first battle of the session
    except Exception:
        logs.exception("main: sprint_fame start")
    battle_capture.install()
    hitch_probe.install()
    _install_notice_tap(False)
    _subscribe_results()
    _subscribe_lobby()
    _subscribe_hangar_notice()
    _subscribe_battle_start()
    hotkey.install()
    gameface_widget.install()
    try:
        from statcollector import hangar_host
        hangar_host.install()
    except Exception:
        logs.exception("main: hangar_host")
    moe_snapshot.install()
    playtime.start()
    _register_mods_list_button()
    missing.report_previous_sessions()
    missing.scan_in_background()
    logs.note("Stat Collector ready (press {0} in garage for the dashboard)", config.get("hotkey"))


def _install_notice_tap(allow_import=True):
    """The notification centre as a data source (notice_tap.py): wrapped as early as the client lets us (at the start only when the client has
    loaded the module itself, at the login always; wrapping twice is a no-op); the notices that are already in the centre are read a bit after
    the login (the same notice is counted once)."""
    try:
        if notice_tap.install(allow_import) and allow_import:
            import BigWorld
            BigWorld.callback(8.0, notice_tap.scan_existing)
    except Exception:
        logs.exception("main: notice_tap")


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
        battle_gate.remove()           # first: a generator that waits for the end of a battle must not hold up the flush below
        missing.on_shutdown()
        if config.get("report_after_battle", True):
            report_export.flush_report()   # whoever opens the page in a browser after the game is closed sees every battle
        _unsubscribe_results()
        _unsubscribe_hangar_notice()
        _unsubscribe_battle_start()
        battle_capture.remove()
        hitch_probe.remove()
        notice_tap.remove()
        hotkey.remove()
        gameface_widget.remove()
        ingame_dashboard.shutdown()
        moe_snapshot.remove()
        playtime.stop()
        kttc_api.stop()
        clan_elo.stop()
        sprint_fame.stop()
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
            if config.get("dump_service_messages", True):
                debug.note_service_message(message.type, getattr(message, "data", None))      # the notices after a battle: what they carry is not known yet
            return
        data = message.data or {}
        logs.note("main: service-channel battleResults message: arenaUniqueID={0}, keys={1}",
                  data.get("arenaUniqueID"), list(data.keys()))
        debug.dump_dict_once("serviceChannelBattleResults", data)
        uid = data.get("arenaUniqueID")
        if uid and data.get("bonusType") not in (None, 1):
            debug.dump_service_result(uid, data)     # event battles (Вылазка, Наступление ...): the tokens, tasks and rewards of every battle, the newest 60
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
    _refresh_report_soon()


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


def _subscribe_hangar_notice():
    """FE2: HangarSimpleEvent.HANGAR_LOADED = the hangar is up; the first one of a run schedules the update notice."""
    global _hangar_listener
    try:
        from gui.shared import events, g_eventBus
        from gui.shared.event_bus import EVENT_BUS_SCOPE
        ev_type = getattr(getattr(events, "HangarSimpleEvent", None), "HANGAR_LOADED", None)
        if ev_type is None:
            logs.warn("main: HangarSimpleEvent.HANGAR_LOADED does not exist on this client - the update notice starts from the login instead")
            return
        g_eventBus.addListener(ev_type, _on_hangar_loaded, EVENT_BUS_SCOPE.LOBBY)
        _hangar_listener = (ev_type, _on_hangar_loaded)
    except Exception:
        logs.exception("main: could not subscribe to HANGAR_LOADED")


def _unsubscribe_hangar_notice():
    global _hangar_listener
    try:
        if _hangar_listener is not None:
            from gui.shared import g_eventBus
            from gui.shared.event_bus import EVENT_BUS_SCOPE
            g_eventBus.removeListener(_hangar_listener[0], _hangar_listener[1], EVENT_BUS_SCOPE.LOBBY)
    except Exception:
        pass
    _hangar_listener = None


_missions_scheduled = False


def _outside_battle(fn):
    """A one-shot job that is heavy for the game thread (the quests, the research dump) is due some seconds after the hangar is up; a player
    who is quick to start a battle must not get it in the middle of the loading or the fight: it waits for the end of the battle."""
    def run():
        try:
            if battle_gate.in_battle():
                import BigWorld
                BigWorld.callback(20.0, run)
                return
        except Exception:
            pass
        fn()
    return run


def _schedule_missions(first=25.0):
    """Once per run: copy the personal missions into the data folder (twice: the quests sync a little after the hangar is up) and make
    the research dump of lbz_probe. ``first`` is the delay of the first read; the others follow from it."""
    global _missions_scheduled
    if _missions_scheduled:
        return
    _missions_scheduled = True
    try:
        import BigWorld
        from statcollector import missions
        BigWorld.callback(first, _outside_battle(missions.run))
        BigWorld.callback(first + 95.0, _outside_battle(missions.run))
        from statcollector import lbz_probe
        BigWorld.callback(first + 15.0, _outside_battle(lbz_probe.run))   # a research dump (config lbz_probe), once per run
    except Exception:
        logs.exception("main: missions schedule")


def _on_hangar_loaded(*args):
    _schedule_update_notice(4.0)
    _schedule_missions(25.0)


def _schedule_update_notice(delay):
    """Once per game start: look at the GitHub answer `delay` s from now, once more 15 s later if it was not there yet."""
    global _notice_scheduled
    try:
        if _notice_scheduled:
            return
        from statcollector import update_check
        if not (update_check.enabled() and config.get("update_notice", True)):
            return
        _notice_scheduled = True
        import BigWorld
        BigWorld.callback(delay, lambda: _show_update_notice(1))
    except Exception:
        logs.exception("main: _schedule_update_notice")


def _show_update_notice(attempt):
    try:
        from statcollector import update_check
        if not (update_check.enabled() and config.get("update_notice", True)):
            return
        if not ingame_dashboard._in_lobby():
            return   # a battle is loading: never open anything now
        s = update_check.status()
        if s.get("available"):
            logs.note("main: update notice: {0} is out, installed {1}", s.get("latest"), s.get("current"))
            gameface_widget.open_notice()
            return
        if attempt < 2:
            import BigWorld
            BigWorld.callback(15.0, lambda: _show_update_notice(2))   # the request to GitHub may still be on its way
    except Exception:
        logs.exception("main: _show_update_notice")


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
    global _my_account_id, _greeted_account_id, _pending_moe_tcd, _pending_moe_acc
    try:
        _my_account_id = _resolve_account_id()
        accounts.note_login(_my_account_id)   # the account the whole mod works for until the next login
        _install_notice_tap()
        hotkey._try_bind_inputhandler()
        gameface_widget._try_bind_inputhandler()
        moe_snapshot.capture_current_soon()
        if _pending_moe_tcd:
            if not _pending_moe_acc or _pending_moe_acc == accounts.norm(_my_account_id):
                moe_snapshot.capture_tank_soon(_pending_moe_tcd)
            else:
                logs.note("main: the pending tank was played by account {0}, logged in is {1} - not read",
                          _pending_moe_acc, _my_account_id)
            _pending_moe_tcd = None
            _pending_moe_acc = None
        _check_abandoned_battle()
        try:
            import BigWorld
            BigWorld.callback(20.0, _pull_journaled_arenas)
            if _my_account_id not in _cache_import["asked"]:
                _cache_import["asked"].add(_my_account_id)
                BigWorld.callback(14.0, _import_cached_results)     # once per account and run: battles that were played while the mod was not loaded
        except Exception:
            pass
        if _service_pending:
            import BigWorld
            BigWorld.callback(3.0, _flush_service_pending)
        # greet once per account id, not once per process: switching server
        # without exiting the client re-fires onAccountShowGUI for a
        # *different* account, and a plain one-shot flag would never greet
        # again for it (confirmed report: no "mod loaded" toast after a
        # server switch mid-session).
        if _my_account_id and _my_account_id != _greeted_account_id:
            _greeted_account_id = _my_account_id
            _greet()
        if config.get("snapshot_daily", True) and collect.enabled("snapshots") and _my_account_id:
            snapshot.ensure_baseline(_my_account_id)   # per account: one KTTC pull each, ever
        backup.maybe_backup()
        _check_update_soon()
        _refresh_report_soon(30.0)   # bring the report file up to date after a start (also after a crash)
        _log_browser_whitelist()
    except Exception:
        logs.exception("main: _on_account_show_gui")


def _check_update_soon():
    """R4: one background request per start; the garage message is pushed from the main thread a bit later."""
    try:
        from statcollector import update_check
        update_check.check_async()
        import BigWorld
        BigWorld.callback(25.0, update_check.notify_if_needed)
        BigWorld.callback(90.0, update_check.notify_if_needed)
        if _hangar_listener is None:
            _schedule_update_notice(10.0)   # HANGAR_LOADED could not be subscribed (it is gone in game 1.46): the login is the next best moment
            _schedule_missions(45.0)
    except Exception:
        logs.exception("main: update check")


_journal_pulled = set()


def _pull_journaled_arenas():
    """BG6 / E1: battles that a client that was closed (or crashed) before the results arrived left in the journal
    (battle_journal.json) with no stored result. ``_check_abandoned_battle`` only knows the captures of THIS run, so an early
    exit followed by closing the game was never asked for again. Ask the server's results cache once per run for the
    newest few of them; the normal pipeline saves what comes back (without a route when the capture is gone). Safe to repeat:
    ``_handle`` dedupes by arenaUniqueID and an answer of 'no results' just ends up in the log."""
    try:
        import time as _t
        ids = missing._index_ids()
        if ids is None:
            return
        journal = missing._load().get("battles") or {}
        now = _t.time()
        cur = battle_capture.latest()
        cur_uid = str(cur.get("arenaUniqueID")) if cur else None
        todo = []
        for uid, e in missing.unresolved(journal, ids):
            if uid == cur_uid or uid in _journal_pulled:
                continue
            start = e.get("start") or 0
            if now - start < 180 or now - start > 7 * 86400:
                continue
            todo.append(uid)
        for uid in todo[-5:]:
            _journal_pulled.add(uid)
            try:
                num = int(uid)
            except (TypeError, ValueError):
                continue
            if num in _seen_arenas:
                continue
            logs.note("main: asking the server for the results of journaled arena {0} (no stored battle)", uid)
            _try_pull_battle_results(num)
    except Exception:
        logs.exception("main: _pull_journaled_arenas")


_cache_import = {"asked": set(), "todo": [], "done": 0, "failed": 0, "running": False, "tries": 0}
_CACHE_IMPORT_GAP = 1.5     # seconds between two imported battles (each is a parse, a file write and the derived stores)


def _import_cached_results():
    """Battles that the client's own results cache holds and the mod never stored (played while the mod was not loaded: the game update of
    2026-12-02 left it in the old version folder). client_results.snapshot() copied the client's folder before the login deleted it; here, in
    the garage, what is not stored yet is read back with the client's own convertToFullForm and goes through the normal _handle, one battle
    every _CACHE_IMPORT_GAP seconds, never during a battle. One toast and one report rebuild at the end."""
    try:
        if _cache_import["running"] or not _started:
            return
        if battle_gate.in_battle() or not ingame_dashboard._in_lobby():
            _schedule(30.0, _import_cached_results)         # a battle is loading or on: later
            return
        name = client_results.current_account_name()
        ids = missing._index_ids()
        if not name or ids is None:
            _cache_import["tries"] += 1
            if _cache_import["tries"] <= 4:
                _schedule(15.0, _import_cached_results)       # the account or the index is not readable yet
            else:
                logs.warn("main: client results cache: account name {0}, index {1} - not importing this run",
                          "known" if name else "unknown", "readable" if ids is not None else "unreadable")
            return
        todo, counts = client_results.pending(ids, name)
        logs.note("main: client results cache: {0} battle(s) not stored yet, {1} already stored, {2} of other accounts, {3} given up",
                  len(todo), counts["stored"], counts["foreign"], counts["gave_up"])
        _ask_server_for_wanted(ids, name)
        if not todo:
            client_results.prune(ids)
            return
        _cache_import.update(todo=todo, done=0, failed=0, running=True)
        _schedule(0.5, _import_next_cached)
    except Exception:
        _cache_import["running"] = False
        logs.exception("main: _import_cached_results")


def _ask_server_for_wanted(ids, name):
    """Battles known only by their number (client_results.wanted_arenas: a list the owner's data folder holds, taken from a log): the server keeps
    the results of a battle for some days, so it is asked for them through the same one-at-a-time pull the abandoned battles use; the answer is
    saved by _handle like any live battle. Every ask counts as a try (an answer that never comes must not be asked for ever)."""
    try:
        todo = client_results.wanted_arenas(ids, name)
        if not todo:
            return
        logs.note("main: client results cache: asking the server for {0} battle(s) known by their number: {1}", len(todo), ", ".join(todo))
        for uid in todo:
            client_results.note_failure(uid)
            _try_pull_battle_results(int(uid))
    except Exception:
        logs.exception("main: _ask_server_for_wanted")


def _import_next_cached():
    try:
        st = _cache_import
        if not _started:
            st["running"] = False
            return
        if battle_gate.in_battle():
            _schedule(30.0, _import_next_cached)            # a battle started meanwhile: the rest waits for its end
            return
        if not st["todo"]:
            _finish_cached_import()
            return
        uid, path = st["todo"].pop(0)
        num = int(uid)
        ok = num in _seen_arenas                            # the live path saved it a moment ago
        if not ok:
            full = client_results.load_full(path)
            if full:
                ok = bool(_handle(results_mod.normalize_payload(full), imported=True))
        if ok:
            st["done"] += 1
            client_results.forget_tries(uid)
        else:
            st["failed"] += 1
            client_results.note_failure(uid)
            logs.warn("main: client results cache: battle {0} could not be imported ({1})", uid, path)
        _schedule(_CACHE_IMPORT_GAP, _import_next_cached)
    except Exception:
        logs.exception("main: _import_next_cached")
        _cache_import["running"] = False


def _finish_cached_import():
    st = _cache_import
    st["running"] = False
    logs.note("main: client results cache: {0} battle(s) imported, {1} failed", st["done"], st["failed"])
    if st["done"]:
        _notify(u"из кэша клиента добавлено боёв, сыгранных без мода: {0}".format(st["done"]))
        _refresh_report_soon(5.0)
    ids = missing._index_ids()
    if ids is not None:
        client_results.prune(ids)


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
    ok = notify.garage_message(msg)
    logs.note("main: greeting shown ({0})", "ok" if ok else "notification API unavailable")


def _resolve_account_id():
    """Database id (int) of the account logged in, None when unknown - see accounts.resolve()."""
    v = accounts.resolve()
    try:
        return int(v) if v else None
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


def _handle(payload, imported=False):
    """Save the battle of a results dict -> True when it was saved now. ``imported`` = a battle of the past read back from the client's results
    cache (see _import_cached_results): no toast for each, no report rebuild, no MoE reading of its tank - the caller does one summary."""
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
        if not imported:
            _remember_moe_tank(record)
            # keep the report file current for a browser opened outside the game (a few seconds later, incremental)
            _refresh_report_soon()

        m = record.get("map", {})
        res = {"win": u"победа", "lose": u"поражение", "draw": u"ничья"}.get(record.get("result"), u"?")
        p = record.get("personal", {})
        if not imported:
            _notify(u"бой записан · {0} · {1} · урон {2} · WN8 {3}".format(
                m.get("name") or u"?", res, p.get("damage") or 0,
                int(p["wn8"]) if p.get("wn8") is not None else u"—"))

        account_ids = _collect_account_ids(record)
        kttc_api.enrich_accounts(account_ids)

        if uid:
            battle_capture.forget(uid)
        return True
    except Exception:
        logs.exception("main: _handle")
    return False


def _notify(text, good=True):
    try:
        from statcollector import notify
        notify.garage_message(u"Stat Collector: " + text, good=good)
    except Exception:
        pass


_whitelist_logged = [False]


def _log_browser_whitelist():
    """Read-only research (experiment B of the browser study): what does the login server allow the client's built-in browser to
    open? Logged once per run so the format and entries are known (is 127.0.0.1 / localhost ever on the list?)."""
    if _whitelist_logged[0]:
        return
    _whitelist_logged[0] = True
    try:
        from Account import g_accountRepository
        ss = getattr(g_accountRepository, "serverSettings", None) or {}
        for key in ("igbWhitelist", "whitelistUrl", "defaultWhitelist"):
            try:
                val = ss.get(key) if hasattr(ss, "get") else None
            except Exception:
                val = None
            logs.note("main: browser whitelist {0} = {1}", key, repr(val)[:600])
    except Exception:
        logs.exception("main: browser whitelist probe")


def _refresh_report_soon(seconds=12.0):
    try:
        if config.get("report_after_battle", True) or config.get("auto_refresh_report", False):
            report_export.write_report_delayed(seconds)
    except Exception:
        logs.exception("main: _refresh_report_soon")


def _remember_moe_tank(record):
    """Remember this battle's tank so the next garage visit can pull a fresh
    marks-of-excellence dossier snapshot for the exact tank that was just
    played, instead of only whatever happens to be selected by then - see
    moe_snapshot.py's module docstring for why capture_current_soon() alone
    misses this. Pending until the next garage visit;
    consumed from _on_account_show_gui()."""
    global _pending_moe_tcd, _pending_moe_acc
    try:
        tcd = (record.get("personal") or {}).get("vehicle", {}).get("typeCompDescr")
        if tcd:
            _pending_moe_tcd = tcd
            _pending_moe_acc = accounts.record_owner(record)
    except Exception:
        logs.exception("main: _remember_moe_tank")


def _collect_account_ids(record):
    ids = set()
    for team in (record.get("teams") or {}).values():
        for pl in team.get("players", []) or []:
            if pl.get("accountId"):
                ids.add(pl["accountId"])
    return ids
