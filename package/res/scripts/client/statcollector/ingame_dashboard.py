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

import json
import mimetypes
import os
import sys
import threading
import time
import uuid

try:
    from BaseHTTPServer import BaseHTTPRequestHandler, HTTPServer  # Python 2 (the client)
    from SocketServer import ThreadingMixIn
    from urllib import quote as _quote
except ImportError:  # Python 3 (dev selftest)
    from http.server import BaseHTTPRequestHandler, HTTPServer
    from socketserver import ThreadingMixIn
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


class _Server(ThreadingMixIn, HTTPServer):
    """One thread per request. The first version was a plain single-threaded HTTPServer: the Gameface page asks
    for ~50 icons at once, each one a zip read out of a 2 GB client package, and the page's own XHRs queued
    behind them (and a listen backlog of 5 refused the overflow: "Failed loading resource" in python.log). The
    real log of 2026-10-06 shows the whole client frozen ~30 s right after F10 while the icons were being cut
    out; so no request may wait for another one, and the icon work is serialised and throttled below."""
    daemon_threads = True
    request_queue_size = 128
    allow_reuse_address = True


# Font types for the static file route (Python 2.7's mimetypes table has none; Python 3 may or may not).
_FONT_TYPES = {".ttf": "font/ttf", ".otf": "font/otf", ".woff": "font/woff", ".woff2": "font/woff2"}

# The opt-in symbol font of the in-game page (gf_font.js, "Шрифт для символов" in the settings panel): GET <base>font/symbols.ttf.
# A symbols.ttf the user dropped into mods/configs/statcollector/ wins over the one bundled in the mod
# (res/statcollector_data/symbols.ttf, a subset of DejaVu Sans, see THIRD_PARTY_NOTICES.md). Nothing is read until the page asks.
SYMBOLS_FONT_URL = "font/symbols.ttf"
_FONT_MAX = 2 * 1024 * 1024


def symbols_font_bytes():
    """The bytes of the symbol font (the user's file first, else the bundled subset) or None."""
    try:
        user = os.path.join(paths.config_dir(), "symbols.ttf")
        if os.path.isfile(user) and 0 < os.path.getsize(user) <= _FONT_MAX:
            with open(user, "rb") as fh:
                return fh.read()
    except Exception:
        logs.exception("ingame_dashboard: cannot read the user's symbols.ttf")
    data = _bundled_binary("SYMBOLS_TTF_B64", "symbols.ttf")
    if data and len(data) <= _FONT_MAX:
        return data
    return None


def _bundled_binary(const, fname):
    """A binary data file of the mod: the generated ``assets`` module first (base64; the packed .mtmod does not expose data
    files), else the file itself. None when neither is there."""
    try:
        from statcollector import assets
        b64 = getattr(assets, const, None)
        if b64:
            import base64
            return base64.b64decode(b64)
    except Exception:
        logs.exception("ingame_dashboard: assets.{0}", const)
    try:
        return paths.read_bundled(fname)
    except Exception:
        logs.exception("ingame_dashboard: cannot read the bundled {0}", fname)
    return None


_icon_lock = threading.Lock()
_stats = {"requests": 0, "slow": 0, "icons": 0, "icon_s": 0.0}
_SLOW_S = 1.0
_SLOW_LOG_MAX = 12


def _note_slow(what, seconds):
    _stats["slow"] += 1
    if _stats["slow"] <= _SLOW_LOG_MAX:
        try:
            logs.note("ingame_dashboard: slow request {0} took {1}s", what, "%.2f" % seconds)
        except Exception:
            pass


_pages_busy = [0]  # page / data requests in flight: the icon work waits for them (real log 2026-10-07: day / players
                   # files took 4-6 s while ~50 icon threads were cutting PNGs out of the packages at the same time)


def _wait_for_pages(limit=4.0):
    t0 = time.time()
    while _pages_busy[0] > 0 and time.time() - t0 < limit:
        time.sleep(0.02)


def reveal_replay(arena_id):
    """Open Explorer on the game's own replay of one battle with the file selected. The file is found by the arenaUniqueID in
    its header (replay_finder) inside the game's replays folder - the request can only name a battle id, never a path."""
    arena_id = str(arena_id or "")
    if not arena_id.isdigit():
        return False
    try:
        from statcollector import replay_finder
        path = replay_finder.path_for(arena_id)
    except Exception:
        logs.exception("ingame_dashboard: replay lookup failed")
        return False
    if not path:
        return False
    try:
        import subprocess
        # explorer /select,"<path>" wants the whole argument in one piece with backslashes
        cmd = u'explorer /select,"%s"' % os.path.normpath(path)
        if not isinstance(cmd, str):  # Python 2: the Windows ANSI API wants bytes in the filesystem encoding
            cmd = cmd.encode(sys.getfilesystemencoding() or "mbcs", "replace")
        subprocess.Popen(cmd, close_fds=True)
        logs.note("ingame_dashboard: revealed replay {0}", path)
        return True
    except Exception:
        logs.exception("ingame_dashboard: reveal replay failed")
        return False


# ---- "open a link in the PC browser" (GET /open?u=<url-encoded>) -------------------------------------------------
# The Gameface view has no window.open (and the client's own browser refuses everything that is not on Lesta's list),
# so the dashboard's link buttons ("KTTC", "tanki.su" in the player menus) ask the mod to start the user's DEFAULT
# browser. A loopback request must never be able to start anything else: only https URLs of these sites (the host
# itself or a subdomain of it) are accepted - exactly the sites the dashboard links to. No port, no user info, no
# other scheme, printable ASCII only (everything else must be percent-encoded), a hard length cap.
_OPEN_HOSTS = ("kttc.ru", "tanki.su", "github.com", "boosty.to", "patreon.com", "t.me", "vk.com", "vk.ru")
_OPEN_MAX_LEN = 600
_OPEN_BAD_CHARS = set(' "<>\\^`{}|')


def open_url_allowed(url):
    """The URL as a plain ``str`` if the mod may open it in the PC browser, else None."""
    try:
        if not isinstance(url, (type(u""), type(""))) or not url or len(url) > _OPEN_MAX_LEN:
            return None
        for ch in url:
            if not (32 < ord(ch) < 127) or ch in _OPEN_BAD_CHARS:
                return None
        url = str(url)
        if not url.startswith("https://"):
            return None
        rest = url[len("https://"):]
        end = len(rest)
        for sep in "/?#":
            k = rest.find(sep)
            if k >= 0 and k < end:
                end = k
        host = rest[:end]
        if not host or len(host) > 100:
            return None
        for ch in host:  # no "@" (user info), ":" (port), "%", "[" (IPv6), upper case, backslash ...
            if not (ch.islower() or ch.isdigit() or ch in ".-") or ord(ch) > 127:
                return None
        labels = host.split(".")
        for lab in labels:
            if not lab or lab[0] == "-" or lab[-1] == "-":
                return None
        for allowed in _OPEN_HOSTS:
            if host == allowed or host.endswith("." + allowed):
                return url
    except Exception:
        pass
    return None


def _launch_url(url):
    """Start the default browser on ``url`` (already validated). os.startfile = ShellExecute, no shell is involved."""
    if hasattr(os, "startfile"):
        try:
            os.startfile(url)
            return True
        except Exception:
            logs.exception("ingame_dashboard: os.startfile failed, trying FileProtocolHandler")
    try:
        import subprocess
        if os.name == "nt":
            subprocess.Popen(["rundll32.exe", "url.dll,FileProtocolHandler", url], close_fds=True)
        else:
            import webbrowser
            webbrowser.open(url)
        return True
    except Exception:
        logs.exception("ingame_dashboard: could not start the browser")
        return False


# ---- the user's own background pictures (the game has no file picker) -------------------------------------------------
# Files dropped into <config>/backgrounds/ are listed by GET /bglist and served by GET /bg/<hex of the UTF-8 file name>.jpg?b=<blur %>.
# The game's page engine must never get a 12 MB photo: the first request makes a JPEG of at most 2560 px (and, for a blur setting, a
# much smaller one - the page stretches it over the screen, which is a blur without any filter) with System.Drawing through a hidden
# PowerShell, cached under <data>/cache/bg/. Non-ASCII file names travel hex-encoded (a non-ASCII URL kills the game client).
_BG_EXT = (".jpg", ".jpeg", ".png", ".bmp", ".gif", ".webp")
_BG_MAX_W = 2560
_BG_PS = u"""param([string]$In,[string]$Out,[int]$W)
Add-Type -AssemblyName System.Drawing
$img = [System.Drawing.Image]::FromFile($In)
try {
  if ($img.PropertyIdList -contains 274) {
    $o = $img.GetPropertyItem(274).Value[0]
    if ($o -eq 3) { $img.RotateFlip('Rotate180FlipNone') } elseif ($o -eq 6) { $img.RotateFlip('Rotate90FlipNone') } elseif ($o -eq 8) { $img.RotateFlip('Rotate270FlipNone') }
  }
  $w = [Math]::Min($W, $img.Width); $h = [int]($img.Height * $w / $img.Width); if ($h -lt 1) { $h = 1 }
  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.DrawImage($img, 0, 0, $w, $h)
  $enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
  $p = New-Object System.Drawing.Imaging.EncoderParameters(1)
  $p.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]85)
  $bmp.Save($Out, $enc, $p)
} finally { $img.Dispose() }
"""


def bg_dir():
    d = os.path.join(paths.config_dir(), "backgrounds")
    try:
        if not os.path.isdir(d):
            os.makedirs(d)
    except Exception:
        logs.exception("ingame_dashboard: could not create {0}", d)
    return d


def bg_list():
    """[{"name": text, "size": bytes}] of the usable picture files in the backgrounds folder."""
    out = []
    try:
        d = bg_dir()
        for n in sorted(os.listdir(d)):
            if n.lower().endswith(_BG_EXT) and os.path.isfile(os.path.join(d, n)):
                if not isinstance(n, type(u"")):
                    try:
                        n = n.decode("utf-8")
                    except Exception:
                        try:
                            n = n.decode("mbcs")
                        except Exception:
                            continue
                out.append({"name": n, "size": os.path.getsize(os.path.join(d, n))})
    except Exception:
        logs.exception("ingame_dashboard: bg_list failed")
    return out


def bg_find(hex_name):
    """Full path of the picture whose UTF-8 name is the hex string (a base name inside the folder only), or None."""
    try:
        import binascii
        name = binascii.unhexlify(str(hex_name)).decode("utf-8")
        if not name or name != os.path.basename(name) or not name.lower().endswith(_BG_EXT):
            return None
        full = os.path.join(bg_dir(), name)
        return full if os.path.isfile(full) else None
    except Exception:
        return None


def bg_image_bytes(full, blur_pct):
    """JPEG bytes for the game: <= 2560 px wide, smaller for a blur setting (0..100 %), cached. None when it cannot be made."""
    try:
        import hashlib
        import subprocess
        blur = max(0, min(100, int(blur_pct)))
        w = _BG_MAX_W if blur <= 0 else max(48, int(_BG_MAX_W * (1.0 - 0.94 * blur / 100.0)))
        st = os.stat(full)
        key = hashlib.md5((full + "|%d|%d|%d" % (st.st_size, int(st.st_mtime), w)).encode("utf-8")).hexdigest()
        cdir = os.path.join(paths.sub("cache"), "bg")
        if not os.path.isdir(cdir):
            os.makedirs(cdir)
        out = os.path.join(cdir, key + ".jpg")
        if not (os.path.isfile(out) and os.path.getsize(out) > 0):
            script = os.path.join(cdir, "resize.ps1")
            with open(script, "wb") as fh:
                fh.write(u"\ufeff".encode("utf-8") + _BG_PS.encode("utf-8"))
            # PowerShell gets ASCII-only paths (a Cyrillic file name does not survive the command line): the picture is copied
            # to a plain-named temporary file first
            import shutil
            src = os.path.join(cdir, key + ".src" + os.path.splitext(full)[1].lower())
            shutil.copyfile(full, src)
            cmd = ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script,
                   "-In", src, "-Out", out, "-W", str(w)]
            flags = 0x08000000 if os.name == "nt" else 0   # CREATE_NO_WINDOW
            p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=flags)
            t0 = time.time()
            while p.poll() is None and time.time() - t0 < 60:
                time.sleep(0.1)
            if p.poll() is None:
                p.kill()
                logs.warn("ingame_dashboard: the picture resize of {0} timed out", os.path.basename(full))
                try:
                    os.remove(src)
                except Exception:
                    pass
                return None
            try:
                os.remove(src)
            except Exception:
                pass
            if p.returncode != 0 or not os.path.isfile(out):
                logs.warn("ingame_dashboard: the picture resize failed ({0}): {1}", p.returncode,
                          repr((p.stderr.read() or b"")[:200]))
        if os.path.isfile(out):
            with open(out, "rb") as fh:
                return fh.read()
    except Exception:
        logs.exception("ingame_dashboard: bg_image_bytes failed")
    return None


def open_external(url):
    """Open an allowlisted https URL in the PC browser. Returns True when it was started, False when it was refused."""
    ok = open_url_allowed(url)
    if not ok:
        logs.note("ingame_dashboard: refused to open {0}", repr(url)[:120])
        return False
    started = _launch_url(ok)
    if started:
        logs.note("ingame_dashboard: opened {0} in the PC browser", ok[:120])
    return started


class _Handler(BaseHTTPRequestHandler):
    server_version = "StatCollector"
    timeout = 20  # an idle / half-open connection must not keep a thread forever

    def log_message(self, *args):
        pass

    def do_POST(self):
        # POST /<token>/kv   body = JSON {"k": key, "v": text-or-null}: one setting of the page (ui_prefs.py)
        try:
            path = self.path.split("?", 1)[0]
            if path != "/" + (_token or "-") + "/kv":
                return self._send(404, b"not found")
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                n = 0
            if n <= 0 or n > 2 * 1024 * 1024:
                return self._send(400, b"bad length")
            body = self.rfile.read(n)
            from statcollector import ui_prefs
            msg = json.loads(body.decode("utf-8"))
            ok = ui_prefs.set_value(msg.get("k"), msg.get("v"))
            return self._send(200 if ok else 400, b"ok" if ok else b"refused")
        except Exception:
            try:
                self._send(500, b"error")
            except Exception:
                pass

    def do_GET(self):
        t0 = time.time()
        _stats["requests"] += 1
        is_icon = "/gi/" in self.path.split("?", 1)[0]
        if not is_icon:
            _pages_busy[0] += 1
        try:
            self._do_get()
        finally:
            if not is_icon:
                _pages_busy[0] -= 1
            dt = time.time() - t0
            if dt > _SLOW_S:
                _note_slow(self.path.split("?", 1)[0][-60:], dt)

    def _do_get(self):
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
            if rel == "logo.png":
                data = _bundled_binary("LOGO_PNG_B64", "logo.png")
                if not data:
                    return self._send(404, b"not found")
                return self._send(200, data, "image/png")
            if rel == SYMBOLS_FONT_URL:
                data = symbols_font_bytes()
                if not data:
                    return self._send(404, b"not found")
                return self._send(200, data, "font/ttf")
            if rel == "kv":
                from statcollector import ui_prefs
                return self._send(200, ui_prefs.dump().encode("utf-8"), "application/json")
            if rel == "bglist":
                return self._send(200, json.dumps(bg_list(), ensure_ascii=False).encode("utf-8"), "application/json")
            if rel == "bgopen":
                try:
                    os.startfile(bg_dir())
                    return self._send(200, b"ok")
                except Exception:
                    return self._send(500, b"error")
            if rel.startswith("bg/"):
                q = self.path.split("?", 1)[1] if "?" in self.path else ""
                blur = 0
                for part in q.split("&"):
                    if part.startswith("b="):
                        try:
                            blur = int(part[2:])
                        except ValueError:
                            blur = 0
                full = bg_find(rel[3:].split(".")[0])
                data = bg_image_bytes(full, blur) if full else None
                if not data:
                    return self._send(404, b"not found")
                return self._send(200, data, "image/jpeg")
            if rel == "kvset":
                # GET fallback of POST /kv for small values: kvset?k=<key>&v=<text>&d=1 (d=1 deletes)
                from statcollector import ui_prefs
                q = self.path.split("?", 1)[1] if "?" in self.path else ""
                args = {}
                for part in q.split("&"):
                    if "=" in part:
                        a, b = part.split("=", 1)
                        args[unquote(a)] = unquote(b)
                try:
                    if args.get("d") == "1":
                        val = None
                    elif "vh" in args:
                        # the page sends the HEX of the UTF-8 bytes: a percent-encoded non-ASCII URL kills the game client
                        import binascii
                        val = binascii.unhexlify(str(args["vh"])).decode("utf-8")
                    else:
                        val = args.get("v", "")
                    if val is not None and not isinstance(val, type(u"")):
                        val = val.decode("utf-8")
                except Exception:
                    val = False
                ok = val is not False and ui_prefs.set_value(args.get("k"), val)
                return self._send(200 if ok else 400, b"ok" if ok else b"refused")
            if rel == "reveal":
                query = self.path.split("?", 1)[1] if "?" in self.path else ""
                arena = ""
                for part in query.split("&"):
                    if part.startswith("f="):
                        arena = part[2:]
                ok = reveal_replay(arena)
                return self._send(200 if ok else 404, b"ok" if ok else b"no such replay")
            if rel == "delbattles":
                # the page asks to delete battles (the danger zone of a battle page): numeric ids only, soft delete (storage.delete_battles)
                query = self.path.split("?", 1)[1] if "?" in self.path else ""
                ids = []
                for part in query.split("&"):
                    if part.startswith("ids="):
                        ids = [x for x in unquote(part[4:]).split(",") if x.isdigit()][:20]
                res = {"deleted": 0, "unapplied": 0, "unknown": 0, "recycled": 0}
                if ids:
                    from statcollector import storage
                    res = storage.delete_battles(ids)
                    if res.get("deleted"):
                        def _refresh():
                            try:
                                from statcollector import report_export
                                report_export.write_report()
                            except Exception:
                                logs.exception("ingame_dashboard: report rebuild after deleting battles failed")
                        t = threading.Thread(target=_refresh, name="StatCollectorDelRefresh")
                        t.setDaemon(True)
                        t.start()
                return self._send(200, json.dumps(res).encode("utf-8"), "application/json")
            if rel == "updateinfo" or rel == "updatecmd":
                # R4: the state of the new-version check / one command of the plate (later | skip | off | on | check)
                from statcollector import update_check
                query = self.path.split("?", 1)[1] if "?" in self.path else ""
                cmd = ""
                for part in query.split("&"):
                    if part.startswith("a="):
                        cmd = unquote(part[2:])
                if rel == "updatecmd":
                    if cmd == "later":
                        update_check.later()
                    elif cmd == "skip":
                        update_check.skip_this_version()
                    elif cmd == "off":
                        update_check.set_enabled(False)
                    elif cmd == "on":
                        update_check.set_enabled(True)
                    elif cmd == "check":
                        update_check.check_now()
                return self._send(200, json.dumps(update_check.status()).encode("utf-8"), "application/json")
            if rel == "open":
                query = self.path.split("?", 1)[1] if "?" in self.path else ""
                target = ""
                for part in query.split("&"):
                    if part.startswith("u="):
                        target = unquote(part[2:])
                ok = open_external(target)
                return self._send(200 if ok else 403, b"ok" if ok else b"refused")
            base = os.path.realpath(paths.report_dir())
            full = os.path.realpath(os.path.join(base, rel.replace("/", os.sep)))
            if not (full == base or full.startswith(base + os.sep)) or not os.path.isfile(full):
                return self._send(404, b"not found")
            with open(full, "rb") as fh:
                body = fh.read()
            ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
            ctype = _FONT_TYPES.get(os.path.splitext(full)[1].lower(), ctype)   # Python 2.7 has no font types in its table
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
            t0 = time.time()
            with _icon_lock:
                _wait_for_pages()
                data = game_icons.read_icon(kind, rest, os.path.join(paths.report_dir(), "gi"))
                time.sleep(0.003)  # leave the GIL to the game's own thread between two icons
            _stats["icons"] += 1
            _stats["icon_s"] += time.time() - t0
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
    srv = _Server(("127.0.0.1", 0), _Handler)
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


def _file_url(path, acc=None):
    """file:/// URL of the report; ``acc`` (text dbid of the logged-in account) rides along as ``?acc=<id>`` - the page
    opens on that account (the id is digits only, nothing else is ever appended)."""
    if isinstance(path, bytes):
        path = path.decode(sys.getfilesystemencoding() or "utf-8", "replace")
    raw = path.replace(u"\\", u"/").encode("utf-8")
    url = "file:///" + _quote(raw, safe="/:")
    if acc and str(acc).isdigit():
        url += "?acc=" + str(acc)
    return url


def _app_command(exe, url, geometry):
    w, h, x, y = geometry
    return [exe, "--app=" + url, "--window-size={0},{1}".format(w, h),
            "--window-position={0},{1}".format(x, y)]


def open_app_window(path, acc=None):
    """The dashboard in a frameless browser window (no tabs, no address bar) over
    the game - the same page and engine as F9, just not in a browser tab. ``acc``: the account to open on."""
    exe = _browser_exe()
    if not exe:
        logs.note("ingame_dashboard: no Edge/Chrome found, opening the default browser")
        return False
    import subprocess
    try:
        url = local_url("index.html")
        if acc and str(acc).isdigit():
            url += "?acc=" + str(acc)
    except Exception:
        url = _file_url(path, acc)
    cmd = _app_command(exe, url, _window_geometry())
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
            from statcollector import accounts
            if not open_app_window(path, accounts.current_id()):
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
