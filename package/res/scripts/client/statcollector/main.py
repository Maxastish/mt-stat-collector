# -*- coding: utf-8 -*-
"""Wiring: start/stop the mod, subscribe to the game events we need."""

import time

from statcollector import VERSION
from statcollector import battle_capture
from statcollector import config
from statcollector import debug
from statcollector import expected
from statcollector import hotkey
from statcollector import lesta_api
from statcollector import logs
from statcollector import results as results_mod
from statcollector import snapshot
from statcollector import storage

_started = False
_results_svc = None
_my_account_id = None
_seen_arenas = set()
_greeted = False


def start():
    global _started
    if _started:
        return
    _started = True
    logs.note("=== Stat Collector {0} starting ===".format(VERSION))

    config.load()
    ev = expected.load()
    lesta_api.set_expected(ev)
    snapshot.set_expected(ev)
    expected.maybe_refresh_async()

    lesta_api.start()
    battle_capture.install()
    _subscribe_results()
    _subscribe_lobby()
    hotkey.install()
    logs.note("Stat Collector ready (press {0} in garage for the dashboard)".format(config.get("hotkey")))


def stop():
    global _started
    if not _started:
        return
    _started = False
    try:
        _unsubscribe_results()
        battle_capture.remove()
        hotkey.remove()
        lesta_api.stop()
    except Exception:
        logs.exception("main: stop")
    logs.note("Stat Collector stopped")


# ---------------------------------------------------------------------------

def _subscribe_results():
    global _results_svc
    try:
        from helpers import dependency
        from skeletons.gui.battle_results import IBattleResultsService
        _results_svc = dependency.instance(IBattleResultsService)
        _results_svc.onResultPosted += _on_result_posted
        logs.note("main: subscribed to IBattleResultsService.onResultPosted")
        return
    except Exception:
        logs.exception("main: IBattleResultsService unavailable, falling back")
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onBattleResultsReceived += _on_results_received
        logs.note("main: subscribed to g_playerEvents.onBattleResultsReceived")
    except Exception:
        logs.exception("main: could not subscribe to any battle-results event")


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


def _subscribe_lobby():
    try:
        from PlayerEvents import g_playerEvents
        g_playerEvents.onAccountShowGUI += _on_account_show_gui
    except Exception:
        logs.exception("main: could not subscribe to onAccountShowGUI")


def _on_account_show_gui(*args):
    global _my_account_id, _greeted
    try:
        _my_account_id = _resolve_account_id()
        hotkey._try_bind_inputhandler()
        if not _greeted:
            _greeted = True
            _greet()
        if config.get("snapshot_daily", True) and config.api_enabled() and _my_account_id:
            snapshot.mark_session_start(_my_account_id)
            snapshot.refresh_async(_my_account_id)
    except Exception:
        logs.exception("main: _on_account_show_gui")


def _greet():
    from statcollector import notify
    key = config.get("hotkey", "KEY_F9").replace("KEY_", "")
    msg = u"Stat Collector {0} загружен. Клавиша {1} - открыть статистику боёв.".format(VERSION, key)
    if not config.api_enabled():
        msg += u" API Lesta выключен: впиши application_id в mods/configs/statcollector/config.json."
    ok = notify.garage_message(msg)
    logs.note("main: greeting shown ({0})".format("ok" if ok else "notification API unavailable"))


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

def _on_result_posted(reusable, *rest):
    payload = results_mod.normalize_payload(reusable, *rest)
    _handle(payload)


def _on_results_received(is_player_vehicle, results):
    _handle(results_mod.normalize_payload(results))


def _handle(payload):
    try:
        if not payload:
            logs.warn("main: empty battle-results payload")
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
            return
        storage.save_battle(record)

        account_ids = _collect_account_ids(record)
        lesta_api.enrich_accounts(account_ids)

        if uid:
            battle_capture.forget(uid)
    except Exception:
        logs.exception("main: _handle")


def _collect_account_ids(record):
    ids = set()
    for team in (record.get("teams") or {}).values():
        for pl in team.get("players", []) or []:
            if pl.get("accountId"):
                ids.add(pl["accountId"])
    return ids
