# -*- coding: utf-8 -*-
"""Global hotkey -> regenerate the dashboard and open it in the browser.

Two independent binding mechanisms are used so at least one works across
client versions:

* monkeypatch of ``game.handleKeyEvent`` (the lowest-level key entry point),
* ``gui.InputHandler.g_instance.onKeyDown`` (bound lazily once it exists).
"""

import os
import threading
import time

from statcollector import config
from statcollector import ingame_dashboard
from statcollector import logs
from statcollector import report_export

_patched = False
_ih_bound = False
_busy = False
_orig_handle_key_event = None
_bind_attempts = 0
_last_trigger = 0.0


def install():
    _patch_game_handle_key()
    _try_bind_inputhandler()


def _patch_game_handle_key():
    global _patched, _orig_handle_key_event
    if _patched:
        return
    try:
        import game
        if not hasattr(game, "handleKeyEvent"):
            logs.warn("hotkey: game.handleKeyEvent missing, relying on InputHandler")
            return
        _orig_handle_key_event = game.handleKeyEvent

        def _wrapped(event):
            try:
                if _is_our_key(event):
                    trigger()
                elif _is_ingame_key(event):
                    ingame_dashboard.trigger()
            except Exception:
                logs.exception("hotkey: handleKeyEvent")
            return _orig_handle_key_event(event)

        game.handleKeyEvent = _wrapped
        _patched = True
        logs.note("hotkey: patched game.handleKeyEvent for {0}", config.get("hotkey"))
    except Exception:
        logs.exception("hotkey: could not patch game.handleKeyEvent")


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
        _ih_bound = True
        logs.note("hotkey: bound to InputHandler.onKeyDown ({0})", config.get("hotkey"))
        return
    except Exception:
        if _bind_attempts <= 20:
            try:
                import BigWorld
                BigWorld.callback(3.0, _try_bind_inputhandler)
            except Exception:
                pass
        else:
            logs.warn("hotkey: gave up binding InputHandler (game.handleKeyEvent still active)")


def remove():
    global _patched, _ih_bound
    try:
        if _patched and _orig_handle_key_event is not None:
            import game
            game.handleKeyEvent = _orig_handle_key_event
    except Exception:
        pass
    try:
        from gui import InputHandler
        InputHandler.g_instance.onKeyDown -= _on_key_down
    except Exception:
        pass
    _patched = False
    _ih_bound = False


def _target_key():
    try:
        import Keys
        return getattr(Keys, config.get("hotkey", "KEY_F9"), None)
    except Exception:
        return None


def _is_our_key(event):
    key = getattr(event, "key", None)
    if key is None or key != _target_key():
        return False
    try:
        if not event.isKeyDown():
            return False
    except Exception:
        pass
    try:
        if event.isRepeatedEvent():
            return False
    except Exception:
        pass
    return True


def _ingame_key():
    try:
        import Keys
        return getattr(Keys, ingame_dashboard.hotkey_name(), None)
    except Exception:
        return None


def _is_ingame_key(event):
    if not ingame_dashboard.enabled():
        return False
    key = getattr(event, "key", None)
    if key is None or key != _ingame_key():
        return False
    try:
        if not event.isKeyDown() or event.isRepeatedEvent():
            return False
    except Exception:
        pass
    return True


def _on_key_down(event):
    try:
        key = getattr(event, "key", None)
        if key is not None and key == _target_key():
            trigger()
        elif key is not None and ingame_dashboard.enabled() and key == _ingame_key():
            ingame_dashboard.trigger()
    except Exception:
        logs.exception("hotkey: key handler")


def trigger():
    """Public entry (also callable from the Python console for testing)."""
    global _busy, _last_trigger
    now = time.time()
    if _busy or (now - _last_trigger) < 1.5:
        return  # debounce: both key hooks fire for one press
    _last_trigger = now
    _busy = True
    logs.note("hotkey: F9 pressed, building dashboard")
    t = threading.Thread(target=_run, name="StatCollectorReport")
    t.setDaemon(True)
    t.start()


def _run():
    global _busy
    try:
        path = report_export.write_report()
        if path:
            _notify(u"Дашборд обновлён, открываю в браузере")
            if config.get("auto_open_dashboard_on_hotkey", True):
                _open(path)
        else:
            _notify(u"Не удалось собрать дашборд, смотри python.log", good=False)
    except Exception:
        logs.exception("hotkey: report generation failed")
    finally:
        _busy = False


def _notify(text, good=True):
    try:
        from statcollector import notify
        notify.garage_message(u"Stat Collector: " + text, good=good)
    except Exception:
        pass


def _open(path):
    try:
        os.startfile(path)
        return
    except Exception:
        pass
    try:
        import webbrowser
        webbrowser.open("file:///" + path.replace("\\", "/"))
        return
    except Exception:
        pass
    try:
        import subprocess
        subprocess.Popen(["cmd", "/c", "start", "", path])
    except Exception:
        logs.exception("hotkey: could not open dashboard")
