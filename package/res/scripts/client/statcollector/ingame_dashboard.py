# -*- coding: utf-8 -*-
"""F10 in the garage: the whole dashboard inside the game.

The client's own browser window (``IBrowserController`` / ``MTWebBrowser``) is
no way in: it refuses every address that is not on Lesta's list (real log,
2026-10-03: ``Http code: 418`` for ``file:///`` and for ``http://127.0.0.1``
alike, within 16 ms and before our server was even asked). What does work is a
Gameface view (the F10 mini panel proved that on the real client), so F10 now
opens ``gameface_widget``'s view, whose page (``gui/gameface/mods/StatCollector``)
downloads the very same ``report/index.html`` from the small loopback server
below and runs it inside the game - nothing is re-implemented.

If Gameface is switched off (``enable_gameface_widget``), F10 behaves like F9 and
opens the dashboard in the PC browser. Every entry point is guarded - a failure
here must never take the rest of the mod down.
"""

import mimetypes
import os
import sys
import threading
import time
import uuid

try:
    from BaseHTTPServer import BaseHTTPRequestHandler, HTTPServer  # Python 2 (the client)
    from urllib import quote as _quote
except ImportError:  # Python 3 (dev selftest)
    from http.server import BaseHTTPRequestHandler, HTTPServer
    from urllib.parse import quote as _quote

from statcollector import config
from statcollector import logs
from statcollector import paths

_last_trigger = 0.0


def enabled():
    return bool(config.get("ingame_dashboard", True))


def hotkey_name():
    return config.get("ingame_dashboard_hotkey", "KEY_F10")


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


# ---- tiny local web server -------------------------------------------------
# The client's browser refuses file:/// pages (real log, 2026-10-03: HTTP code 418
# right after the page was accepted), so the report folder is served over
# http://127.0.0.1 instead - own machine only, random port, a random secret path
# prefix (so another local page can't guess where the data is), GET only, and
# nothing outside the report folder.
_server = None
_server_port = None
_token = None


class _Handler(BaseHTTPRequestHandler):
    server_version = "StatCollector"

    def log_message(self, *args):
        pass

    def do_GET(self):
        try:
            path = self.path.split("?", 1)[0].split("#", 1)[0]
            prefix = "/" + (_token or "-") + "/"
            if not path.startswith(prefix):
                return self._send(404, b"not found")
            rel = path[len(prefix):] or "index.html"
            try:
                from urllib import unquote
            except ImportError:
                from urllib.parse import unquote
            rel = unquote(rel)
            if rel.startswith("gi/"):
                return self._send_icon(rel[3:])
            base = os.path.realpath(paths.report_dir())
            full = os.path.realpath(os.path.join(base, rel.replace("/", os.sep)))
            if not (full == base or full.startswith(base + os.sep)) or not os.path.isfile(full):
                return self._send(404, b"not found")
            with open(full, "rb") as fh:
                body = fh.read()
            ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
            if full.endswith(".js"):
                ctype = "application/javascript"
            self._send(200, body, ctype)
        except Exception:
            try:
                self._send(500, b"error")
            except Exception:
                pass

    def _send_icon(self, spec):
        # the icon pack cut out of the client (game_icons.read_icon): gi/<kind>/<name>.png
        try:
            from statcollector import game_icons
            kind, _, rest = spec.partition("/")
            data = game_icons.read_icon(kind, rest, os.path.join(paths.report_dir(), "gi"))
        except Exception:
            data = None
        if not data:
            return self._send(404, b"not found")
        self._send(200, data, "image/png")

    def _send(self, code, body, ctype="text/plain"):
        self.send_response(code)
        self.send_header("Content-Type", ctype + ("; charset=utf-8" if ctype.startswith(("text/", "application/javascript")) else ""))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        # the reader is the Gameface page (origin coui://); the secret path prefix is
        # what keeps other local pages out
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)


def _ensure_server():
    global _server, _server_port, _token
    if _server is not None:
        return _server_port
    srv = HTTPServer(("127.0.0.1", 0), _Handler)
    _token = uuid.uuid4().hex[:16]
    _server = srv
    _server_port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, name="StatCollectorHttp")
    t.setDaemon(True)
    t.start()
    logs.note("ingame_dashboard: local server on 127.0.0.1:{0}", _server_port)
    return _server_port


def shutdown():
    global _server, _server_port
    srv, _server, _server_port = _server, None, None
    if srv is not None:
        try:
            srv.shutdown()
            srv.server_close()
        except Exception:
            pass


def local_url_base():
    """http://127.0.0.1:<port>/<secret>/ - the report folder, as the Gameface page sees it."""
    port = _ensure_server()
    return "http://127.0.0.1:{0}/{1}/".format(port, _token)


def local_url(name="index.html"):
    return local_url_base() + name


def _browser_exe():
    """Edge (always there on Windows 10/11) or Chrome, or the configured path."""
    custom = config.get("ingame_dashboard_browser", "") or ""
    if custom and os.path.isfile(custom):
        return custom
    roots = [os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"),
             os.environ.get("LOCALAPPDATA")]
    rels = (("Microsoft", "Edge", "Application", "msedge.exe"),
            ("Google", "Chrome", "Application", "chrome.exe"))
    for rel in rels:
        for root in roots:
            if root:
                path = os.path.join(root, *rel)
                if os.path.isfile(path):
                    return path
    return None


def _window_geometry():
    """(width, height, x, y) of a window covering most of the screen, centred."""
    sw, sh = 1920, 1080
    try:
        import ctypes
        sw = ctypes.windll.user32.GetSystemMetrics(0) or sw
        sh = ctypes.windll.user32.GetSystemMetrics(1) or sh
    except Exception:
        pass
    w, h = int(sw * 0.82), int(sh * 0.86)
    return w, h, (sw - w) // 2, (sh - h) // 2


def _file_url(path):
    if isinstance(path, bytes):
        path = path.decode(sys.getfilesystemencoding() or "utf-8", "replace")
    raw = path.replace(u"\\", u"/").encode("utf-8")
    return "file:///" + _quote(raw, safe="/:")


def _app_command(exe, url, geometry):
    w, h, x, y = geometry
    return [exe, "--app=" + url, "--window-size={0},{1}".format(w, h),
            "--window-position={0},{1}".format(x, y)]


def open_app_window(path):
    """The dashboard in a frameless browser window (no tabs, no address bar) over
    the game - the same page and engine as F9, just not in a browser tab."""
    exe = _browser_exe()
    if not exe:
        logs.note("ingame_dashboard: no Edge/Chrome found, opening the default browser")
        return False
    import subprocess
    cmd = _app_command(exe, _file_url(path), _window_geometry())
    logs.note("ingame_dashboard: app window: {0}", cmd)
    subprocess.Popen(cmd, close_fds=True)
    return True


def _open_app_window_async():
    if not _in_lobby():
        logs.note("ingame_dashboard: ignoring open request - not in the garage")
        return

    def _run():
        try:
            from statcollector import report_export
            path = report_export.write_report()
            if not path:
                return
            if not open_app_window(path):
                _open_in_pc_browser()
        except Exception:
            logs.exception("ingame_dashboard: app window failed")
            try:
                _open_in_pc_browser()
            except Exception:
                pass

    t = threading.Thread(target=_run, name="StatCollectorAppWindow")
    t.setDaemon(True)
    t.start()


def trigger():
    """F10 (call from the game thread): toggle the in-game dashboard."""
    global _last_trigger
    now = time.time()
    if now - _last_trigger < 1.0:
        return  # both key hooks fire for one press
    _last_trigger = now
    if not enabled():
        return
    try:
        mode = config.get("ingame_dashboard_mode", "app_window")
        from statcollector import gameface_widget
        if mode == "app_window":
            _open_app_window_async()
        elif mode == "gameface" and gameface_widget.available():
            gameface_widget.toggle_widget()
        else:
            _open_in_pc_browser()
    except Exception:
        logs.exception("ingame_dashboard: trigger")


def _open_in_pc_browser():
    from statcollector import hotkey
    hotkey.trigger()
