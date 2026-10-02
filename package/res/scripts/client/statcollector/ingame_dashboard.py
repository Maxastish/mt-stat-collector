# -*- coding: utf-8 -*-
"""The full dashboard inside the garage: F10 opens ``report/index.html`` in the
game's own in-game browser window (the same ``IBrowserController.load`` the
client uses for the shop, news and its own ``file:///`` tutorial pages), so
every tab of the website is available without alt-tabbing.

Nothing is re-implemented: it is the very same page F9 opens in the PC browser.
Pressing the key again (or the window's close button / Esc) closes it. Every
entry point is guarded - a failure here must never take the rest of the mod
down, and the page falls back to the external browser if the in-game one
refuses to load it.
"""

import sys
import time

try:
    from urllib import quote as _quote  # Python 2 (the client)
except ImportError:  # Python 3 (dev selftest)
    from urllib.parse import quote as _quote

from statcollector import config
from statcollector import logs
from statcollector import report_export

BROWSER_ID = "statcollector_dashboard"
_TITLE = "Stat Collector"
_last_trigger = 0.0


def enabled():
    return bool(config.get("ingame_dashboard", True))


def hotkey_name():
    return config.get("ingame_dashboard_hotkey", "KEY_F10")


def _ctrl():
    from helpers import dependency
    from skeletons.gui.game_control import IBrowserController
    return dependency.instance(IBrowserController)


def _in_lobby():
    """Same guard as the Gameface panel: opening a lobby window while the client
    is already switching into a battle crashed it (see gameface_widget.py)."""
    try:
        from gui.shared.personality import ServicesLocator
        from skeletons.gui.app_loader import GuiGlobalSpaceID
        return ServicesLocator.appLoader.getSpaceID() == GuiGlobalSpaceID.LOBBY
    except Exception:
        logs.exception("ingame_dashboard: cannot read the GUI space")
        return False


def is_open():
    try:
        return _ctrl().getBrowser(BROWSER_ID) is not None
    except Exception:
        return False


def _stage_size():
    """Window size in the UI's own units: screen resolution / interface scale."""
    sw, sh, scale = 1600.0, 900.0, 1.0
    try:
        import GUI
        sw, sh = [float(v) for v in GUI.screenResolution()[:2]]
    except Exception:
        pass
    try:
        from helpers import dependency
        from skeletons.account_helpers.settings_core import ISettingsCore
        scale = float(dependency.instance(ISettingsCore).interfaceScale.get()) or 1.0
    except Exception:
        pass
    w = max(800, int(sw / scale * 0.92))
    h = max(500, int(sh / scale * 0.86))
    return w, h


def _file_url(path):
    if isinstance(path, bytes):
        path = path.decode(sys.getfilesystemencoding() or "utf-8", "replace")
    raw = path.replace(u"\\", u"/").encode("utf-8")
    return "file:///" + _quote(raw, safe="/:")


def trigger():
    """F10: toggle the window (call from the game thread)."""
    global _last_trigger
    now = time.time()
    if now - _last_trigger < 1.0:
        return  # both key hooks fire for one press
    _last_trigger = now
    if not enabled():
        return
    try:
        if is_open():
            close()
        else:
            open_dashboard()
    except Exception:
        logs.exception("ingame_dashboard: trigger")


def close():
    try:
        from gui.shared import events, g_eventBus, EVENT_BUS_SCOPE
        g_eventBus.handleEvent(
            events.HideWindowEvent(events.HideWindowEvent.HIDE_BROWSER_WINDOW,
                                   ctx={"browserID": BROWSER_ID}),
            scope=EVENT_BUS_SCOPE.LOBBY)
    except Exception:
        logs.exception("ingame_dashboard: close")
    try:
        import BigWorld
        BigWorld.callback(0.5, _drop_leftover)
    except Exception:
        pass


def _drop_leftover():
    """The window normally removes its browser itself; make sure a stale one
    can't block the next open."""
    try:
        ctrl = _ctrl()
        if ctrl.getBrowser(BROWSER_ID) is not None:
            ctrl.delBrowser(BROWSER_ID)
    except Exception:
        logs.exception("ingame_dashboard: delBrowser")


def open_dashboard():
    if not _in_lobby():
        logs.note("ingame_dashboard: ignoring open request - not in the garage")
        return
    t0 = time.time()
    path = report_export.write_report()
    if not path:
        _notify(u"Не удалось собрать дашборд, смотри python.log", good=False)
        return
    url = _file_url(path)
    size = _stage_size()
    logs.note("ingame_dashboard: opening {0} ({1}x{2}, report built in {3:.2f}s)",
              url, size[0], size[1], time.time() - t0)
    ctrl = _ctrl()
    ctrl.load(url=url, title=_TITLE, showActionBtn=False, showWaiting=True,
              browserID=BROWSER_ID, browserSize=size, showCloseBtn=True,
              isAsync=False)(lambda *a: _on_created(path))


def _on_created(path):
    """Watch the page load: a failure means this client's browser can't show
    the dashboard, so hand it to the PC browser instead of leaving a blank
    window."""
    try:
        browser = _ctrl().getBrowser(BROWSER_ID)
        if browser is None:
            return

        def _on_load_end(url, is_loaded=True, http_status=None):
            if is_loaded:
                logs.note("ingame_dashboard: page loaded")
                return
            logs.warn("ingame_dashboard: page failed to load ({0}), falling back to the PC browser", url)
            _notify(u"встроенный браузер не открыл дашборд - открываю в обычном", good=False)
            close()
            from statcollector import hotkey
            hotkey._open(path)

        browser.onLoadEnd += _on_load_end
    except Exception:
        logs.exception("ingame_dashboard: _on_created")


def _notify(text, good=True):
    try:
        from statcollector import notify
        notify.garage_message(u"Stat Collector: " + text, good=good)
    except Exception:
        pass
