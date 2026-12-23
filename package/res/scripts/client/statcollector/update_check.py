# -*- coding: utf-8 -*-
"""Is there a newer release of the mod? (task R4)

Once per game start (and not more often than every few hours) the mod asks GitHub for the latest release of the public
releases repository and compares its tag with ``VERSION`` by the numbers (1.10 > 1.9). Nothing is downloaded or started:
the dashboard shows a plate with three actions, and a garage message tells once per start that a new version is out.

* "Обновить"          - opens the release page (the dashboard does that through the whitelisted ``open`` route);
* "Напомнить позже"   - silent until the next start of the game (kept in memory only);
* "Больше не напоминать" - remembers THIS version (``skip``): the plate comes back only for a version newer than that one;
* the settings switch "Проверять новые версии" (``update_check`` in config.json) turns the request off for good.

This is the only request the mod makes "home": GitHub sees the player's address. It is written in the README / agreement.
"""

import json
import os
import re
import threading
import time

from statcollector import VERSION
from statcollector import config
from statcollector import logs
from statcollector import paths

RELEASES_API = "https://api.github.com/repos/Maxastish/mt-stat-collector/releases/latest"
RELEASES_PAGE = "https://github.com/Maxastish/mt-stat-collector/releases/latest"
CHECK_EVERY = 6 * 3600          # seconds between two requests (GitHub allows 60 per hour per address)

_lock = threading.Lock()
_snoozed = False               # "remind later": until the next start
_started = False               # one request per start at most
_notified = None               # the version a garage message was already shown for in this run


def parse_version(text):
    """'v0.3.129' / '0.3.129' / 'Stat Collector 0.3.129' -> (0, 3, 129); None when there are no digits."""
    try:
        nums = re.findall(r"\d+", str(text or ""))
        if not nums:
            return None
        return tuple(int(n) for n in nums[:4])
    except Exception:
        return None


def is_newer(candidate, current):
    a, b = parse_version(candidate), parse_version(current)
    if a is None or b is None:
        return False
    n = max(len(a), len(b))
    a = a + (0,) * (n - len(a))
    b = b + (0,) * (n - len(b))
    return a > b


def _state_file():
    return os.path.join(paths.config_dir(), "update_state.json")


def _read_state():
    try:
        with open(_state_file(), "rb") as fh:
            data = json.loads(fh.read().decode("utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _write_state(state):
    try:
        with open(_state_file(), "wb") as fh:
            fh.write(json.dumps(state, indent=2, sort_keys=True).encode("utf-8"))
    except Exception:
        logs.exception("update_check: state not written")


def enabled():
    return bool(config.get("update_check", True))


def status():
    """What the dashboard needs: {"enabled", "current", "latest", "url", "available", "checked"}. No network."""
    st = _read_state()
    latest = st.get("latest") or ""
    url = st.get("url") or RELEASES_PAGE
    skip = st.get("skip") or ""
    available = bool(enabled() and latest and is_newer(latest, VERSION)
                     and not (skip and not is_newer(latest, skip)) and not _snoozed)
    return {"enabled": enabled(), "current": VERSION, "latest": latest, "url": url, "available": available,
            "checked": int(st.get("lastCheck") or 0)}


def later():
    global _snoozed
    _snoozed = True
    return status()


def skip_this_version():
    st = _read_state()
    if st.get("latest"):
        st["skip"] = st["latest"]
        _write_state(st)
    return status()


def set_enabled(on):
    config.set_value("update_check", bool(on))
    return status()


# ---------------------------------------------------------------------------- the request

def _http_get(url, timeout=10):
    """Body bytes or None. urllib2 of the client's Python 2.7 (the certificates of that Python are not trusted to be complete:
    like kttc_api this reads a public document, nothing secret goes out), falling back to Python 3 urllib (self-test)."""
    headers = {"User-Agent": "StatCollector/" + VERSION, "Accept": "application/vnd.github+json"}
    try:
        import urllib2
        import ssl
        ctx = None
        try:
            ctx = ssl._create_unverified_context()
        except Exception:
            ctx = None
        req = urllib2.Request(url, headers=headers)
        try:
            resp = urllib2.urlopen(req, timeout=timeout, context=ctx)
        except TypeError:
            resp = urllib2.urlopen(req, timeout=timeout)
        return resp.read()
    except ImportError:
        pass
    except Exception:
        logs.warn("update_check: GET failed")
        return None
    try:
        from urllib.request import Request, urlopen
        import ssl
        ctx = ssl._create_unverified_context()
        return urlopen(Request(url, headers=headers), timeout=timeout, context=ctx).read()
    except Exception:
        return None


# the hook the tests replace: () -> body bytes / None
_fetch = lambda: _http_get(RELEASES_API)


def check_now():
    """One request; fills update_state.json. Returns status(). Never raises, silent without network."""
    try:
        body = _fetch()
        if not body:
            return status()
        try:
            doc = json.loads(body.decode("utf-8") if isinstance(body, bytes) else body)
        except ValueError:
            logs.warn("update_check: the answer is not JSON")
            return status()
        if not isinstance(doc, dict) or doc.get("draft") or doc.get("prerelease"):
            return status()
        tag = doc.get("tag_name") or doc.get("name") or ""
        ver = parse_version(tag)
        if ver is None:
            return status()
        st = _read_state()
        st["lastCheck"] = int(time.time())
        st["latest"] = ".".join(str(n) for n in ver)
        url = str(doc.get("html_url") or "")
        st["url"] = url if url.startswith("https://github.com/Maxastish/") else RELEASES_PAGE
        _write_state(st)
        logs.note("update_check: latest release {0}, installed {1}", st["latest"], VERSION)
    except Exception:
        logs.exception("update_check: check failed")
    return status()


def check_async():
    """Called after the garage is up: one request per start, not more often than CHECK_EVERY, off when the switch is off."""
    global _started
    with _lock:
        if _started or not enabled():
            return False
        _started = True
    st = _read_state()
    if st.get("lastCheck") and time.time() - float(st.get("lastCheck") or 0) < CHECK_EVERY:
        return False                      # a recent answer is on disk: status() works from it

    def _run():
        check_now()
    t = threading.Thread(target=_run, name="StatCollectorUpdateCheck")
    t.setDaemon(True)
    t.start()
    return True


def notify_if_needed():
    """On the game's main thread (BigWorld.callback): one garage message per start for the version found."""
    global _notified
    try:
        s = status()
        if s["available"] and _notified != s["latest"]:
            _notified = s["latest"]
            from statcollector import notify
            notify.garage_message(u"Stat Collector: вышла версия {0} (у вас {1}). Откройте дашборд (F10), чтобы обновить или отложить."
                                  .format(s["latest"], s["current"]))
    except Exception:
        logs.exception("update_check: notify")
