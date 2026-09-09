# -*- coding: utf-8 -*-
"""Global hotkey -> regenerate the dashboard and open it in the browser."""

import os
import threading

from statcollector import config
from statcollector import logs
from statcollector import report_export

_handler_installed = False
_busy = False


def install():
    global _handler_installed
    if _handler_installed:
        return
    try:
        from gui import InputHandler
        InputHandler.g_instance.onKeyDown += _on_key_down
        _handler_installed = True
        logs.note("hotkey: bound to {0}".format(config.get("hotkey")))
    except Exception:
        logs.exception("hotkey: could not bind key handler")


def remove():
    global _handler_installed
    try:
        from gui import InputHandler
        InputHandler.g_instance.onKeyDown -= _on_key_down
    except Exception:
        pass
    _handler_installed = False


def _target_key():
    try:
        import Keys
        return getattr(Keys, config.get("hotkey", "KEY_F9"), None)
    except Exception:
        return None


def _on_key_down(event):
    try:
        key = getattr(event, "key", None)
        if key is not None and key == _target_key():
            trigger()
    except Exception:
        logs.exception("hotkey: key handler")


def trigger():
    """Public entry (also callable from the Python console for testing)."""
    global _busy
    if _busy:
        logs.note("hotkey: already generating report")
        return
    _busy = True
    t = threading.Thread(target=_run, name="StatCollectorReport")
    t.setDaemon(True)
    t.start()


def _run():
    global _busy
    try:
        path = report_export.write_report()
        if path and config.get("auto_open_dashboard_on_hotkey", True):
            _open(path)
    except Exception:
        logs.exception("hotkey: report generation failed")
    finally:
        _busy = False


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
