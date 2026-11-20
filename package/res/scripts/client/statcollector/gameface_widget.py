# -*- coding: utf-8 -*-
"""Experimental: a native Gameface lobby panel (opened with F10 by default)
showing StatCollector's own quick stats without leaving the garage.

Off by default (``enable_gameface_widget`` in config.json) - this registers a
resource-map entry via the vendored ``openwg_gameface`` helper, which can
trigger a one-time game restart the first time it's turned on. Unverified
against a live client; every entry point is guarded so a failure here can't
take the rest of the mod down with it.
"""

from statcollector import config
from statcollector import logs
from statcollector import storage

MOD_KEY = "mods/statcollector/layoutID"

_installed = False
_ih_bound = False
_bind_attempts = 0
_accessor = None
_is_open = False
_modal_state = [False]   # the page has a modal (gear editor / dialog) open: Escape belongs to it
_space_bound = False
_in_lobby = True
_dash_url = None   # loopback address of the report folder, handed to the page as model.dashUrl
_window = None      # the full-screen wulf Window that holds the view in "window" layer mode
_pending_tab = [None]      # the gear of a widget: the dashboard opens on this tab (model.openTab -> window.__SC_OPEN_TAB)
_pending_battle = [None]   # the battle a widget row was clicked on: the dashboard opens on it (model.openBattle -> window.__SC_OPEN_BATTLE)
_dash_acc = None   # text dbid of the logged-in account, handed to the page as model.dashAcc (-> window.__SC_ACC)
_view_mode = "dash"   # what the next / current view shows: "dash" (the dashboard), "notice" (the new-version rectangle, FE2) or "widget" (the per-mode hangar widgets, task 31)

try:
    from frameworks.wulf import ViewModel, ViewSettings, ViewFlags
    from gui.impl.pub import ViewImpl
    _FRAMEWORK_AVAILABLE = True
except Exception:
    ViewModel = object
    ViewImpl = object
    _FRAMEWORK_AVAILABLE = False


def install():
    global _installed
    if _installed:
        return
    if not config.get("enable_gameface_widget", False):
        return
    if not _FRAMEWORK_AVAILABLE:
        logs.warn("gameface_widget: frameworks.wulf/gui.impl.pub unavailable on this client, disabled")
        return
    try:
        _prepare_accessor()
        _try_bind_inputhandler()
        _try_bind_space_listener()
        _installed = True
        logs.note("gameface_widget: installed (hotkey {0})", config.get("gameface_widget_hotkey"))
    except Exception:
        logs.exception("gameface_widget: install failed")


def _openwg():
    """The installed ``net.openwg.gameface`` mod's module when there is one (other
    Gameface mods such as the Chrome DevTools one require it, and two copies of the
    helper must not run side by side), our vendored verbatim copy otherwise."""
    try:
        import openwg_gameface as lib
        return lib
    except Exception:
        from statcollector.vendor import openwg_gameface as lib
        return lib


def available():
    """True when the Gameface view can be opened (installed and registered)."""
    return _installed and _accessor is not None


def _prepare_dashboard():
    """Refresh the report (cheap since v0.3.74) and make sure the loopback server
    is up - the page downloads index.html and the lazy files from it."""
    global _dash_url, _dash_acc
    _dash_url = None
    _dash_acc = None
    if not (config.get("gameface_full_dashboard", False)
            or config.get("ingame_dashboard_mode", "app_window") == "gameface"):
        return  # the quick-stats panel only (see the config comment: the full page crashed the client)
    try:
        from statcollector import ingame_dashboard
        from statcollector import report_export
        report_export.write_report()
        _dash_url = ingame_dashboard.local_url_base()
        from statcollector import accounts
        _dash_acc = accounts.current_id()
        logs.note("gameface_widget: dashboard served at {0} (account {1})", _dash_url, _dash_acc)
    except Exception:
        _dash_url = None
        logs.exception("gameface_widget: could not prepare the dashboard")


def remove():
    global _installed, _ih_bound, _space_bound
    if not _installed:
        return
    try:
        close_widget()
    except Exception:
        pass
    try:
        from gui import InputHandler
        InputHandler.g_instance.onKeyDown -= _on_key_down
        try:
            InputHandler.g_instance.onKeyUp -= _on_key_up
        except Exception:
            pass
    except Exception:
        pass
    try:
        from gui.shared.personality import ServicesLocator
        ServicesLocator.appLoader.onGUISpaceEntered -= _on_gui_space_entered
    except Exception:
        pass
    _ih_bound = False
    _space_bound = False
    _installed = False


def _prepare_accessor():
    global _accessor
    ModDynAccessor = _openwg().ModDynAccessor
    _accessor = ModDynAccessor(MOD_KEY)


def _try_bind_inputhandler():
    global _ih_bound, _bind_attempts
    if _ih_bound:
        return
    _bind_attempts += 1
    try:
        from gui import InputHandler
        inst = getattr(InputHandler, "g_instance", None)
        if inst is None:
            raise RuntimeError("InputHandler.g_instance not ready")
        inst.onKeyDown += _on_key_down
        try:
            inst.onKeyUp += _on_key_up
        except Exception:
            logs.exception("gameface_widget: binding onKeyUp")
        _ih_bound = True
        logs.note("gameface_widget: bound to InputHandler.onKeyDown ({0})", config.get("gameface_widget_hotkey"))
        return
    except Exception:
        if _bind_attempts <= 20:
            try:
                import BigWorld
                BigWorld.callback(3.0, _try_bind_inputhandler)
            except Exception:
                pass
        else:
            logs.warn("gameface_widget: gave up binding InputHandler")


def _try_bind_space_listener():
    """Real crash (2026-09-30, confirmed from a real python.log): pressing
    F10 while the client is already mid-transition into a battle (queue
    just popped, GUI space changing Lobby -> Waiting -> BattleLoading) fires
    this widget's LOBBY-scoped view-load event against a UI container that
    the engine is actively tearing down/hasn't rebuilt yet - the client's
    own log shows "container 6 is still not exist!" immediately followed by
    an unhandled TypeError reading that container's width/height, and the
    log ends right there (no "Stat Collector stopped" - a real crash, not a
    clean exit). Tracking the current GUI space and refusing to open
    outside GuiGlobalSpaceID.LOBBY closes this regardless of exact timing,
    rather than trying to catch the specific race. Same event
    (ServicesLocator.appLoader.onGUISpaceEntered) used by github.com/wotstat/
    wotstat-analytics's moeLogger.py for the same kind of "only in the
    garage" gating."""
    global _space_bound
    if _space_bound:
        return
    try:
        from gui.shared.personality import ServicesLocator
        ServicesLocator.appLoader.onGUISpaceEntered += _on_gui_space_entered
        _space_bound = True
    except Exception:
        logs.exception("gameface_widget: could not bind onGUISpaceEntered")


def _on_gui_space_entered(space_id):
    global _in_lobby
    try:
        from skeletons.gui.app_loader import GuiGlobalSpaceID
        _in_lobby = (space_id == GuiGlobalSpaceID.LOBBY)
    except Exception:
        logs.exception("gameface_widget: _on_gui_space_entered")
        return
    try:
        if not _in_lobby and _is_open and _view_mode in ("notice", "widget"):
            logs.note("gameface_widget: the GUI space changed away from the garage - closing the {0}", _view_mode)
            close_widget()
    except Exception:
        logs.exception("gameface_widget: closing the notice on a space change")
    try:
        if _in_lobby and config.get("hangar_widget", False):
            _start_widget_poll()
    except Exception:
        logs.exception("gameface_widget: scheduling the hangar widget")


def _target_key():
    try:
        import Keys
        return getattr(Keys, config.get("gameface_widget_hotkey", "KEY_F10"), None)
    except Exception:
        return None


def _dashboard_key():
    try:
        import Keys
        from statcollector import ingame_dashboard
        return getattr(Keys, ingame_dashboard.hotkey_name(), None)
    except Exception:
        return None


def _key_taken_by_dashboard():
    """The in-game full dashboard owns F10 by default; the mini panel only
    answers to that key when the dashboard is switched off."""
    try:
        from statcollector import ingame_dashboard
        return (ingame_dashboard.enabled() and
                ingame_dashboard.hotkey_name() == config.get("gameface_widget_hotkey", "KEY_F10"))
    except Exception:
        return False


def _on_key_down(event):
    try:
        if _ctrl_key(event):
            if event.isKeyDown():
                _ctrl_down()
            return
        key = getattr(event, "key", None)
        if key is None or key != _target_key():
            return
        if _key_taken_by_dashboard():
            return
        if not event.isKeyDown():
            return
        try:
            if event.isRepeatedEvent():
                return
        except Exception:
            pass
        toggle_widget()
    except Exception:
        logs.exception("gameface_widget: key handler")


def toggle_widget():
    if _is_open and _view_mode == "widget":
        _widget_to_dashboard()          # F10 over the hangar widget: the dashboard opens (the widget comes back with the next garage)
    elif _is_open:
        close_widget()
    else:
        open_widget()


_poll_on = [False]
_hangar_api_ok = [True]


def _hangar_active():
    """True while the garage (not the shop, the tasks, ...) is the page of the lobby. The widget is a view over the page and goes away with it,
    so it is opened again each time the garage comes back."""
    try:
        from helpers import dependency
        from skeletons.gui.app_loader import IAppLoader
        from gui.Scaleform.daapi.settings.views import VIEW_ALIAS
        from frameworks.wulf import WindowLayer
        app = dependency.instance(IAppLoader).getApp()
        view = app.containerManager.getView(WindowLayer.SUB_VIEW)
        alias = getattr(view, "alias", None)
        return alias == VIEW_ALIAS.LOBBY_HANGAR
    except Exception:
        if _hangar_api_ok[0]:
            _hangar_api_ok[0] = False
            logs.exception("gameface_widget: could not tell which lobby page is shown")
        return False


def _start_widget_poll():
    if _poll_on[0]:
        return
    _poll_on[0] = True
    try:
        import BigWorld
        BigWorld.callback(4.0, _widget_poll)      # a few seconds after the garage is up (the update notice, if any, goes first)
    except Exception:
        _poll_on[0] = False
        logs.exception("gameface_widget: _start_widget_poll")


def _widget_poll():
    """Every 2.5 s in the lobby: the garage is shown and nothing of ours is open -> the widget opens."""
    try:
        if not (_in_lobby and config.get("hangar_widget", False)):
            _poll_on[0] = False
            return
        if not _is_open and _hangar_active():
            if _widget_always():
                open_hangar_widget()
        elif _is_open and _view_mode == "widget" and not _hangar_active():
            close_widget()                  # another page of the lobby (crew, shop, ...): the widget belongs to the garage only
    except Exception:
        logs.exception("gameface_widget: _widget_poll")
    try:
        import BigWorld
        BigWorld.callback(2.5, _widget_poll)
    except Exception:
        _poll_on[0] = False


def _open_widget_window(layout_id, layer_name):
    """EXPERIMENT (task 31): the widget view in its own wulf window that is NOT full-screen and NOT modal, on the layer named in config
    hangar_widget_layer (window / top_window / overlay / service_layout ...). A view over the whole garage takes the mouse of the garage's
    own Gameface panels; a window of its own size should leave the rest alone. True when the window was created."""
    global _window
    try:
        from frameworks.wulf import WindowFlags, WindowLayer
        from gui.impl.pub.lobby_window import LobbyWindow
        lay = getattr(WindowLayer, str(layer_name).upper(), None)
        if lay is None:
            logs.warn("gameface_widget: unknown window layer {0}", layer_name)
            return False
        view = StatCollectorView(layout_id, flags=ViewFlags.VIEW)
        win = LobbyWindow(wndFlags=WindowFlags.WINDOW, content=view, layer=lay)
        _window = win
        win.load()
        return True
    except Exception:
        logs.exception("gameface_widget: widget window failed, using the sub view")
        _window = None
        return False


_pinned = [False]          # the widget stays after Ctrl is released (the pin on its card)
_ctrl_held = [False]


def _widget_always():
    """hangar_widget_mode: "ctrl" (default) - the widget is up while Ctrl is held in the garage (a view over the whole garage takes the mouse of
    the garage's own panels, so it must not stay open by itself) or pinned from its card; "always" - up all the time (the garage's panels do not
    react to the mouse then)."""
    return config.get("hangar_widget_mode", "ctrl") == "always"


def _ctrl_key(event):
    try:
        import Keys
        return getattr(event, "key", None) in (Keys.KEY_LCONTROL, Keys.KEY_RCONTROL)
    except Exception:
        return False


def _on_key_up(event):
    try:
        if not _ctrl_key(event):
            return
        _ctrl_held[0] = False
        if config.get("hangar_widget", False) and not _widget_always() and _is_open and _view_mode == "widget" and not _pinned[0]:
            close_widget()
    except Exception:
        logs.exception("gameface_widget: key up handler")


def _ctrl_down():
    """Ctrl pressed: in the garage the widget comes up (and goes away with Ctrl, unless it is pinned)."""
    if _ctrl_held[0]:
        return
    _ctrl_held[0] = True
    if config.get("hangar_widget", False) and not _widget_always() and not _is_open and _in_lobby and _hangar_active():
        open_hangar_widget()


def _widget_to_dashboard():
    """The widget closes and the dashboard opens a moment later (the same view cannot be both)."""
    close_widget()
    try:
        import BigWorld
        BigWorld.callback(0.3, open_widget)
    except Exception:
        logs.exception("gameface_widget: _widget_to_dashboard")


def open_hangar_widget():
    """Task 31: the per-mode widgets in the garage - the SAME view as the dashboard and the notice, model.mode == "widget". Garage only,
    never over an open dashboard / notice. Switched on with config hangar_widget (experimental)."""
    if _is_open or _accessor is None or not _in_lobby or not config.get("hangar_widget", False):
        return
    try:
        on_ready = _openwg().on_ready

        def _go():
            global _is_open, _view_mode
            if _is_open or not _in_lobby:
                return
            try:
                layout_id = _accessor() if _accessor is not None else None
                if layout_id is None or layout_id < 0:
                    return
                from gui.shared import events, g_eventBus
                from gui.shared.event_bus import EVENT_BUS_SCOPE
                from gui.Scaleform.framework import ScopeTemplates
                from gui.Scaleform.framework.managers.loaders import GuiImplViewLoadParams
                _view_mode = "widget"
                layer = config.get("hangar_widget_layer", "subview")
                if layer != "subview" and _open_widget_window(layout_id, layer):
                    _is_open = True
                    logs.note("gameface_widget: hangar widget opened as a window on layer {0} (layoutID={1})", layer, layout_id)
                    return
                g_eventBus.handleEvent(
                    events.LoadGuiImplViewEvent(
                        GuiImplViewLoadParams(layout_id, StatCollectorView, ScopeTemplates.LOBBY_SUB_SCOPE)),
                    scope=EVENT_BUS_SCOPE.LOBBY)
                _is_open = True
                logs.note("gameface_widget: hangar widget opened (layoutID={0})", layout_id)
            except Exception:
                _view_mode = "dash"
                logs.exception("gameface_widget: hangar widget failed")
        on_ready(_go)
    except Exception:
        logs.exception("gameface_widget: open_hangar_widget")


def open_widget():
    if _is_open or _accessor is None:
        return
    if not _in_lobby:
        # see _try_bind_space_listener()'s docstring - opening outside the
        # garage is what crashes the client, not just a wasted no-op.
        logs.note("gameface_widget: ignoring open request - not in the garage "
                  "(likely F10 pressed while loading into a battle)")
        return
    try:
        _prepare_dashboard()
        on_ready = _openwg().on_ready
        on_ready(_open_now)
    except Exception:
        logs.exception("gameface_widget: open_widget failed")


def open_notice():
    """FE2: the "new version" rectangle in the middle of the screen - the SAME Gameface view as the dashboard (same layoutID, so
    res_map does not change); the page shows the notice instead of the dashboard when model.mode == "notice". Returns True when the
    request was passed on. Hangar only; nothing happens while the view is already open (the F10 dashboard is up)."""
    if _is_open or _accessor is None:
        return False
    if not _in_lobby:
        logs.note("gameface_widget: update notice not opened - not in the garage")
        return False
    try:
        on_ready = _openwg().on_ready
        on_ready(_open_notice_now)
        return True
    except Exception:
        logs.exception("gameface_widget: open_notice failed")
        return False


def _open_notice_now():
    global _is_open, _view_mode
    if _is_open or not _in_lobby:
        return
    try:
        layout_id = _accessor() if _accessor is not None else None
        if layout_id is None or layout_id < 0:
            logs.warn("gameface_widget: update notice: no resourceID resolved for {0}", MOD_KEY)
            return
        from gui.shared import events, g_eventBus
        from gui.shared.event_bus import EVENT_BUS_SCOPE
        from gui.Scaleform.framework import ScopeTemplates
        from gui.Scaleform.framework.managers.loaders import GuiImplViewLoadParams
        _view_mode = "notice"
        g_eventBus.handleEvent(
            events.LoadGuiImplViewEvent(
                GuiImplViewLoadParams(layout_id, StatCollectorView, ScopeTemplates.LOBBY_SUB_SCOPE)),
            scope=EVENT_BUS_SCOPE.LOBBY)
        _is_open = True
        logs.note("gameface_widget: update notice opened (layoutID={0})", layout_id)
    except Exception:
        _view_mode = "dash"
        logs.exception("gameface_widget: _open_notice_now failed")


def _notice_update_clicked():
    """"Обновить": the release page in the PC browser. The address comes from update_check, never from the page."""
    try:
        from statcollector import ingame_dashboard
        from statcollector import update_check
        url = update_check.status().get("url") or update_check.RELEASES_PAGE
        ingame_dashboard.open_external(url)
    except Exception:
        logs.exception("gameface_widget: update notice: could not open the release page")
    close_widget()


def _open_now():
    global _is_open
    if _is_open:
        return
    try:
        layout_id = _accessor()
        if layout_id is None or layout_id < 0:
            logs.warn("gameface_widget: no resourceID resolved for {0} yet "
                      "(res_map registration may still be pending a restart)", MOD_KEY)
            _notify(u"панель ещё не готова - возможно, требуется перезапуск игры", good=False)
            return
        if _layer_mode() == "window" and _open_window(layout_id):
            _is_open = True
            logs.note("gameface_widget: opened as a full-screen window (layoutID={0})", layout_id)
            return
        from gui.shared import events, g_eventBus
        from gui.shared.event_bus import EVENT_BUS_SCOPE
        from gui.Scaleform.framework import ScopeTemplates
        from gui.Scaleform.framework.managers.loaders import GuiImplViewLoadParams
        g_eventBus.handleEvent(
            events.LoadGuiImplViewEvent(
                GuiImplViewLoadParams(layout_id, StatCollectorView, ScopeTemplates.LOBBY_SUB_SCOPE)),
            scope=EVENT_BUS_SCOPE.LOBBY)
        _is_open = True
        logs.note("gameface_widget: opened (layoutID={0})", layout_id)
    except Exception:
        logs.exception("gameface_widget: _open_now failed")
        _notify(u"не удалось открыть панель, смотри python.log", good=False)


def _layer_marker():
    import os
    from statcollector import paths
    return os.path.join(paths.config_dir(), "layer_window.pending")


def _layer_off_file():
    import os
    from statcollector import paths
    return os.path.join(paths.config_dir(), "layer_window.off")


def _layer_mode():
    """"window" (full-screen window over the lobby header) or "subview" (the old top sub view). A start in "window" mode
    that never reached "loaded" leaves the marker file behind: the next open falls back to "subview" for good (delete
    mods/configs/statcollector/layer_window.off to try again)."""
    import os
    mode = str(config.get("gameface_layer", "subview") or "subview").lower()
    if mode != "window":
        return "subview"
    try:
        if os.path.isfile(_layer_off_file()):
            return "subview"
        if os.path.isfile(_layer_marker()):
            logs.warn("gameface_widget: the last full-screen window start never finished loading - back to the sub view "
                      "(delete {0} to try the window again)", _layer_off_file())
            with open(_layer_off_file(), "wb") as fh:
                fh.write(b"1")
            os.remove(_layer_marker())
            return "subview"
    except Exception:
        logs.exception("gameface_widget: layer marker check failed")
        return "subview"
    return "window"


def _open_window(layout_id):
    """The dashboard view inside a full-screen wulf window (covers the lobby header / footer). True when the window was
    created; False -> the caller opens the sub view as before."""
    global _window
    try:
        from frameworks.wulf import WindowFlags, WindowLayer
        from gui.impl.pub.lobby_window import LobbyWindow
        with open(_layer_marker(), "wb") as fh:
            fh.write(b"1")
        view = StatCollectorView(layout_id, flags=ViewFlags.VIEW)
        win = LobbyWindow(wndFlags=WindowFlags.WINDOW | WindowFlags.WINDOW_FULLSCREEN, content=view,
                          layer=WindowLayer.FULLSCREEN_WINDOW)
        _window = win
        win.load()
        return True
    except Exception:
        logs.exception("gameface_widget: full-screen window failed, using the sub view")
        _window = None
        _clear_layer_marker()
        return False


def _clear_layer_marker():
    import os
    try:
        if os.path.isfile(_layer_marker()):
            os.remove(_layer_marker())
    except Exception:
        pass


def close_widget():
    global _is_open, _window
    if not _is_open:
        return
    _clear_layer_marker()      # a normal close (also within the first seconds) is not a crash
    try:
        if _window is not None:
            win, _window = _window, None
            win.destroy()
        else:
            layout_id = _accessor() if _accessor is not None else None
            if layout_id is not None and layout_id >= 0:
                from gui.shared import events, g_eventBus
                g_eventBus.handleEvent(events.DestroyGuiImplViewEvent(layout_id))
    except Exception:
        logs.exception("gameface_widget: close_widget failed")
    finally:
        _is_open = False


def _on_view_finalized():
    global _is_open, _window, _view_mode
    _is_open = False
    _window = None
    _view_mode = "dash"


def _notify(text, good=True):
    try:
        from statcollector import notify
        notify.garage_message(u"Stat Collector: " + text, good=good)
    except Exception:
        pass


def _fmt_int(n):
    try:
        return u"{:,}".format(int(n)).replace(",", u" ")
    except Exception:
        return u"0"


_RESULT_LABELS = {"win": u"Победа", "lose": u"Поражение", "draw": u"Ничья"}


def _populate_notice(view_model):
    from statcollector import update_check
    s = update_check.status()
    with view_model.transaction() as m:
        m.setMode(u"notice")
        m.setNoticeTitle(u"Вышла новая версия {0}".format(s.get("latest") or u""))
        m.setNoticeSub(u"у вас {0}".format(s.get("current") or u""))


WIDGET_STATE_KEY = "sc_wd_state_v2"      # positions, sizes, folded cards of the widget cards (the page writes it through widgetSave)
WIDGET_FIELDS_KEY = "sc_widgets_v1"      # the row fields chosen in the dashboard's «Виджеты» tab (localStorage -> ui_prefs.json)
_WIDGET_TITLES = (("random", u"Случайный бой"), ("comp7", u"Натиск"), ("skirmish", u"Вылазка"), ("frontline", u"Линия фронта"), ("other", u"Остальные режимы"))


def widget_payload():
    """The text of the widget page: {"modes": [{"id", "title", "rows": [{"id", "result", "class", "tank", "map", "extra": [[title, text]]}]}]}
    (statcollector/widget_data.py; a mode without battles is left out). The row fields per mode come from config hangar_widget_fields."""
    import json
    from statcollector import accounts, widget_data
    acc = accounts.default_id()
    idx = [e for e in storage.read_index() if not acc or (accounts.norm(e.get("acc")) or accounts.UNKNOWN) == acc]
    try:
        from statcollector import clan_elo
        clans = clan_elo.read_cache()
    except Exception:
        clans = {}
    want = config.get("hangar_widget_modes", None) or [m for m, _t in _WIDGET_TITLES]
    fields = dict(config.get("hangar_widget_fields", None) or {})
    state = u"{}"
    try:
        # the choice made on the dashboard (tab «Виджеты») wins over config.json
        from statcollector import ui_prefs
        raw = ui_prefs.get_value(WIDGET_FIELDS_KEY)
        if raw:
            saved = json.loads(raw) if not isinstance(raw, dict) else raw
            for k, v in ((saved or {}).get("fields") or {}).items():
                if isinstance(v, list):
                    fields[k] = v
        st = ui_prefs.get_value(WIDGET_STATE_KEY)
        if st:
            state = st if isinstance(st, type(u"")) else st.decode("utf-8")
    except Exception:
        logs.exception("gameface_widget: widget settings")
    out = []
    for mode, title in _WIDGET_TITLES:
        if mode not in want:
            continue
        rows = widget_data.last_battles(idx, acc, mode, 5, fields=fields.get(mode), clans=clans)
        if not rows:
            continue
        out.append({"id": mode, "title": title, "rows": [
            {"id": r.get("id"), "result": r.get("result"), "class": r.get("class"), "tank": r.get("tank"), "map": r.get("map"),
             "extra": [[t, x] for t, x in r.get("extra") or []]} for r in rows]})
    return json.dumps({"modes": out, "state": state, "layer": config.get("hangar_widget_layer", "subview"), "pinned": bool(_pinned[0]),
                       "always": _widget_always()}, ensure_ascii=False)


def _populate_widget(view_model):
    text = widget_payload()
    with view_model.transaction() as m:
        m.setMode(u"widget")
        m.setWidgetJson(text if isinstance(text, type(u"")) else text.decode("utf-8"))


def _populate(view_model):
    from statcollector import accounts
    acc = accounts.default_id()
    idx = [e for e in storage.read_index() if not acc or (accounts.norm(e.get("acc")) or accounts.UNKNOWN) == acc]
    agg = storage.read_aggregate(acc)
    battles = agg.get("battles", 0) or 0
    dmg_sum = agg.get("damageSum", 0) or 0
    wins = agg.get("wins", 0) or 0
    avg_dmg = int(round(float(dmg_sum) / battles)) if battles else 0
    winrate = (100.0 * wins / battles) if battles else 0.0
    last = idx[-1] if idx else None

    with view_model.transaction() as m:
        m.setDashUrl(_dash_url or u"")
        m.setDashAcc(_dash_acc or u"")
        m.setOpenBattle(_pending_battle[0] or u"")
        _pending_battle[0] = None
        m.setOpenTab(_pending_tab[0] or u"")
        _pending_tab[0] = None
        m.setBattlesTotal(_fmt_int(battles))
        m.setAvgDamage(_fmt_int(avg_dmg))
        m.setWinrate(u"{0:.1f}%".format(winrate))
        if last:
            m.setLastResult(_RESULT_LABELS.get(last.get("result"), u"?"))
            m.setLastMap(last.get("mapName") or last.get("map") or u"?")
            m.setLastVehicle(last.get("tankName") or last.get("tank") or u"?")
            m.setLastDamage(_fmt_int(last.get("dmg") or 0))
            m.setLastFrags(_fmt_int(last.get("frags") or 0))
            m.setLastXp(_fmt_int(last.get("xp") or 0))
            m.setLastCredits(_fmt_int(last.get("credits") or 0))
            m.setLastBonds(_fmt_int(last.get("bonds") or 0))
            wn8 = last.get("wn8")
            m.setLastWn8(_fmt_int(wn8) if wn8 is not None else u"—")
        else:
            for setter in (m.setLastResult, m.setLastMap, m.setLastVehicle):
                setter(u"—")
            for setter in (m.setLastDamage, m.setLastFrags, m.setLastXp,
                            m.setLastCredits, m.setLastBonds, m.setLastWn8):
                setter(u"—")


if _FRAMEWORK_AVAILABLE:

    class StatCollectorViewModel(ViewModel):

        def __init__(self):
            super(StatCollectorViewModel, self).__init__(properties=17, commands=4)

        def getBattlesTotal(self):
            return self._getString(0)

        def setBattlesTotal(self, value):
            self._setString(0, value)

        def getAvgDamage(self):
            return self._getString(1)

        def setAvgDamage(self, value):
            self._setString(1, value)

        def getWinrate(self):
            return self._getString(2)

        def setWinrate(self, value):
            self._setString(2, value)

        def getLastResult(self):
            return self._getString(3)

        def setLastResult(self, value):
            self._setString(3, value)

        def getLastMap(self):
            return self._getString(4)

        def setLastMap(self, value):
            self._setString(4, value)

        def getLastVehicle(self):
            return self._getString(5)

        def setLastVehicle(self, value):
            self._setString(5, value)

        def getLastDamage(self):
            return self._getString(6)

        def setLastDamage(self, value):
            self._setString(6, value)

        def getLastFrags(self):
            return self._getString(7)

        def setLastFrags(self, value):
            self._setString(7, value)

        def getLastXp(self):
            return self._getString(8)

        def setLastXp(self, value):
            self._setString(8, value)

        def getLastCredits(self):
            return self._getString(9)

        def setLastCredits(self, value):
            self._setString(9, value)

        def getLastBonds(self):
            return self._getString(10)

        def setLastBonds(self, value):
            self._setString(10, value)

        def getLastWn8(self):
            return self._getString(11)

        def setLastWn8(self, value):
            self._setString(11, value)

        def getDashUrl(self):
            return self._getString(12)

        def setDashUrl(self, value):
            self._setString(12, value)

        def getDashAcc(self):
            return self._getString(13)

        def setDashAcc(self, value):
            self._setString(13, value)

        def getMode(self):
            return self._getString(14)

        def setMode(self, value):
            self._setString(14, value)

        def getNoticeTitle(self):
            return self._getString(15)

        def setNoticeTitle(self, value):
            self._setString(15, value)

        def getNoticeSub(self):
            return self._getString(16)

        def setNoticeSub(self, value):
            self._setString(16, value)

        def getOpenTab(self):
            return self._getString(19)

        def setOpenTab(self, value):
            self._setString(19, value)

        def getOpenBattle(self):
            return self._getString(18)

        def setOpenBattle(self, value):
            self._setString(18, value)

        def getWidgetJson(self):
            return self._getString(17)

        def setWidgetJson(self, value):
            self._setString(17, value)

        def _initialize(self, *args, **kwargs):
            super(StatCollectorViewModel, self)._initialize(*args, **kwargs)
            self._addStringProperty("battlesTotal", u"—")
            self._addStringProperty("avgDamage", u"—")
            self._addStringProperty("winrate", u"—")
            self._addStringProperty("lastResult", u"—")
            self._addStringProperty("lastMap", u"—")
            self._addStringProperty("lastVehicle", u"—")
            self._addStringProperty("lastDamage", u"—")
            self._addStringProperty("lastFrags", u"—")
            self._addStringProperty("lastXp", u"—")
            self._addStringProperty("lastCredits", u"—")
            self._addStringProperty("lastBonds", u"—")
            self._addStringProperty("lastWn8", u"—")
            self._addStringProperty("dashUrl", u"")
            self._addStringProperty("dashAcc", u"")
            self._addStringProperty("mode", u"dash")
            self._addStringProperty("noticeTitle", u"")
            self._addStringProperty("noticeSub", u"")
            self._addStringProperty("widgetJson", u"")
            self._addStringProperty("openBattle", u"")
            self._addStringProperty("openTab", u"")
            self.close = self._addCommand("close")
            self.log = self._addCommand("log")
            self.modal = self._addCommand("modal")
            self.noticeUpdate = self._addCommand("noticeUpdate")
            self.widgetOpen = self._addCommand("widgetOpen")
            self.widgetSave = self._addCommand("widgetSave")
            self.widgetPin = self._addCommand("widgetPin")
            try:
                gf_mod_inject = _openwg().gf_mod_inject
                gf_mod_inject(
                    self, "StatCollectorView",
                    styles=["coui://gui/gameface/mods/StatCollector/StatCollector.css"],
                    modules=["coui://gui/gameface/mods/StatCollector/StatCollector.js"])
            except Exception:
                logs.exception("gameface_widget: gf_mod_inject failed")


    class StatCollectorView(ViewImpl):

        def __init__(self, layoutID, flags=None):
            settings = ViewSettings(layoutID, flags=flags if flags is not None else ViewFlags.LOBBY_TOP_SUB_VIEW,
                                     model=StatCollectorViewModel())
            super(StatCollectorView, self).__init__(settings)

        @property
        def viewModel(self):
            return super(StatCollectorView, self).getViewModel()

        def _initialize(self, *args, **kwargs):
            super(StatCollectorView, self)._initialize(*args, **kwargs)
            try:
                self.viewModel.close += self._onClose
                self.viewModel.log += self._onLog
                self.viewModel.modal += self._onModal
                self.viewModel.noticeUpdate += self._onNoticeUpdate
                self.viewModel.widgetOpen += self._onWidgetOpen
                self.viewModel.widgetSave += self._onWidgetSave
                self.viewModel.widgetPin += self._onWidgetPin
            except Exception:
                logs.exception("gameface_widget: view _initialize")
            try:
                import BigWorld
                for delay in (1.0, 3.5):
                    BigWorld.callback(delay, self._logWindow)
            except Exception:
                pass
            try:
                from gui import InputHandler
                InputHandler.g_instance.onKeyDown += self._onEscDown
            except Exception:
                pass

        def _finalize(self):
            try:
                self.viewModel.close -= self._onClose
                self.viewModel.log -= self._onLog
                self.viewModel.modal -= self._onModal
                self.viewModel.noticeUpdate -= self._onNoticeUpdate
                self.viewModel.widgetOpen -= self._onWidgetOpen
                self.viewModel.widgetSave -= self._onWidgetSave
                self.viewModel.widgetPin -= self._onWidgetPin
            except Exception:
                pass
            _modal_state[0] = False
            _clear_layer_marker()
            try:
                from gui import InputHandler
                InputHandler.g_instance.onKeyDown -= self._onEscDown
            except Exception:
                pass
            super(StatCollectorView, self)._finalize()
            _on_view_finalized()

        def _onLoaded(self, *args, **kwargs):
            parent = getattr(super(StatCollectorView, self), "_onLoaded", None)
            if parent is not None:
                parent(*args, **kwargs)
            # the marker is NOT cleared here: real crash 2026-10-09 13:52 hit ~90 ms after the page was mounted, long after
            # _onLoaded. It is cleared when the page has run for 3.5 s (the "view probe +3500ms" line, see _onLog) or the
            # view is closed / destroyed normally.

        def _onLoading(self, *args, **kwargs):
            super(StatCollectorView, self)._onLoading(*args, **kwargs)
            try:
                if _view_mode == "notice":
                    _populate_notice(self.viewModel)
                elif _view_mode == "widget":
                    _populate_widget(self.viewModel)
                else:
                    _populate(self.viewModel)
            except Exception:
                logs.exception("gameface_widget: _onLoading populate failed")

        def _onClose(self, *args, **kwargs):
            close_widget()

        def _onWidgetOpen(self, *args, **kwargs):
            if _view_mode == "widget":
                try:
                    bid = tab = None
                    for a in list(args) + list(kwargs.values()):
                        if hasattr(a, "get"):
                            bid = bid or a.get("id")
                            tab = tab or a.get("tab")
                    _pending_battle[0] = (u"{0}".format(bid) if bid else None)
                    _pending_tab[0] = (u"{0}".format(tab) if tab else None)
                except Exception:
                    logs.exception("gameface_widget: widgetOpen arguments")
                _widget_to_dashboard()

        def _onWidgetPin(self, *args, **kwargs):
            """The pin of the card: on - the widget stays after Ctrl is released; off - it goes away at once if Ctrl is not held."""
            try:
                on = None
                for a in list(args) + list(kwargs.values()):
                    if hasattr(a, "get"):
                        v = a.get("on")
                        if v is not None:
                            on = str(v) in ("1", "true", "True")
                _pinned[0] = bool(on)
                if not _pinned[0] and not _ctrl_held[0] and not _widget_always():
                    close_widget()
            except Exception:
                logs.exception("gameface_widget: widgetPin")

        def _onWidgetSave(self, *args, **kwargs):
            """The widget page keeps its positions, sizes and folded cards here (a JSON text under one ui_prefs key)."""
            try:
                text = None
                for a in list(args) + list(kwargs.values()):
                    if hasattr(a, "get"):
                        text = text or a.get("state")
                if text and len(text) < 20000:
                    from statcollector import ui_prefs
                    ui_prefs.set_value(WIDGET_STATE_KEY, u"{0}".format(text))
            except Exception:
                logs.exception("gameface_widget: widgetSave")

        def _onNoticeUpdate(self, *args, **kwargs):
            if _view_mode == "notice":
                _notice_update_clicked()

        def _onLog(self, *args, **kwargs):
            # the page reports its own progress / errors here (window.model.log({msg}))
            try:
                msg = None
                for a in list(args) + list(kwargs.values()):
                    if hasattr(a, "get"):
                        msg = a.get("msg")
                    elif a is not None:
                        msg = a
                    if msg:
                        break
                logs.note("gameface_page: {0}", msg)
                if msg and str(msg).startswith("view probe +3500ms"):
                    _clear_layer_marker()      # the page has run for 3.5 s: this start is good
            except Exception:
                logs.exception("gameface_widget: _onLog")

        def _onModal(self, *args, **kwargs):
            # the page has a gear editor / dialog open: Escape must not close the whole dashboard under it
            try:
                is_open = None
                for a in list(args) + list(kwargs.values()):
                    if hasattr(a, "get"):
                        is_open = a.get("open")
                    elif a is not None:
                        is_open = a
                    if is_open is not None:
                        break
                _modal_state[0] = bool(is_open)
            except Exception:
                logs.exception("gameface_widget: _onModal")

        def _logWindow(self):
            # layout research (E1): is the view's surface the size of the screen? compare with the page's "view probe" lines
            try:
                import GUI
                w = self.getParentWindow()
                logs.note("gameface_widget: view window size={0} position={1} globalPosition={2} screen={3}",
                          getattr(w, "size", None), getattr(w, "position", None),
                          getattr(w, "globalPosition", None), GUI.screenResolution())
            except Exception:
                logs.exception("gameface_widget: _logWindow")

        def _onEscDown(self, event):
            try:
                import Keys
                if getattr(event, "key", None) == Keys.KEY_ESCAPE:
                    if _modal_state[0]:
                        return
                    close_widget()
                elif _view_mode == "notice" and getattr(event, "key", None) == _dashboard_key():
                    # F10 while the update notice is up closes it (in "gameface" dashboard mode toggle_widget() does that itself)
                    if config.get("ingame_dashboard_mode", "app_window") != "gameface":
                        close_widget()
            except Exception:
                pass
