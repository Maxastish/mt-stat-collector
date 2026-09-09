# -*- coding: utf-8 -*-
"""Minimal client for the Lesta Games public API (developers.lesta.ru).

Only two endpoints are used:

* ``wot/account/info/`` - batched (up to 100 account_id per call): battles, wins,
  average damage, global rating, nickname.
* ``wot/tanks/stats/``  - per account: per-vehicle totals, needed for a proper
  WN8 (combined with the XVM expected-values table).

Networking runs on a single background thread using ``urllib2`` with an
unverified SSL context (the client ships an old OpenSSL). ``BigWorld.fetchURL``
is used as a fallback when ``urllib2`` is unavailable.

The ``application_id`` is only ever sent to the configured ``api_base`` host.
"""

import json
import threading
import time

try:
    import Queue as _queue
except ImportError:  # py3 self-test
    import queue as _queue

from statcollector import cache
from statcollector import config
from statcollector import logs
from statcollector import wn8 as wn8mod

_ACCOUNT_FIELDS = ",".join([
    "nickname", "global_rating",
    "statistics.all.battles", "statistics.all.wins",
    "statistics.all.damage_dealt", "statistics.all.frags",
    "statistics.all.spotted", "statistics.all.dropped_capture_points",
])
_TANKS_FIELDS = ",".join([
    "tank_id",
    "all.battles", "all.wins", "all.damage_dealt", "all.frags",
    "all.spotted", "all.dropped_capture_points",
])

_expected = wn8mod.ExpectedValues()
_q = _queue.Queue()
_worker = None
_stop = False


def set_expected(ev):
    global _expected
    if ev is not None:
        _expected = ev


def start():
    global _worker, _stop
    _stop = False
    if _worker is None or not _worker.is_alive():
        _worker = threading.Thread(target=_run, name="StatCollectorAPI")
        _worker.setDaemon(True)
        _worker.start()


def stop():
    global _stop
    _stop = True
    try:
        _q.put_nowait(None)
    except Exception:
        pass


def enrich_accounts(account_ids):
    """Queue a batch of account ids for stat enrichment (deduped, cache-aware)."""
    if not config.api_enabled():
        return
    ids = sorted(set(int(a) for a in account_ids if a))
    if ids:
        _q.put(ids)


def fetch_self_snapshot(account_id):
    """Synchronous full fetch for the player's own account (used by snapshot)."""
    account_id = int(account_id)
    info = _http_json(_url("account/info", account_id=account_id, fields=_ACCOUNT_FIELDS))
    tanks = _http_json(_url("tanks/stats", account_id=account_id, fields=_TANKS_FIELDS))
    acc = _extract_account(info, account_id)
    tank_rows = _extract_tanks(tanks, account_id)
    return {"account": acc, "tanks": tank_rows}


# ---------------------------------------------------------------------------

def _run():
    logs.note("lesta_api: worker started")
    while not _stop:
        try:
            item = _q.get()
        except Exception:
            break
        if item is None:
            break
        try:
            _process_batch(item)
        except Exception:
            logs.exception("lesta_api: batch failed")
    logs.note("lesta_api: worker stopped")


def _process_batch(account_ids):
    ttl_acc = config.get("cache_ttl_account_hours", 6)
    ttl_tanks = config.get("cache_ttl_tanks_hours", 24)
    rps = max(1, int(config.get("api_max_rps", 5) or 5))
    gap = 1.0 / rps

    need_acc = cache.stale_accounts(account_ids, ttl_acc, "fetched_at")
    for chunk in _chunks(need_acc, 100):
        doc = _http_json(_url("account/info",
                              account_id=",".join(str(x) for x in chunk),
                              fields=_ACCOUNT_FIELDS))
        if not doc:
            continue
        for aid in chunk:
            acc = _extract_account(doc, aid)
            if acc is None:
                continue
            entry = cache.read(aid) or {"account_id": aid}
            entry["name"] = acc.get("name") or entry.get("name")
            entry["overall"] = _merge_overall(entry.get("overall"), acc)
            entry["fetched_at"] = int(time.time())
            cache.write(aid, entry)
        time.sleep(gap)

    if _expected.count == 0:
        return
    need_tanks = cache.stale_accounts(account_ids, ttl_tanks, "tanks_fetched_at")
    for aid in need_tanks:
        if _stop:
            break
        doc = _http_json(_url("tanks/stats", account_id=aid, fields=_TANKS_FIELDS))
        rows = _extract_tanks(doc, aid)
        if rows is None:
            continue
        w, covered = wn8mod.wn8_from_totals(rows, _expected)
        entry = cache.read(aid) or {"account_id": aid}
        ov = entry.get("overall") or {}
        if w is not None:
            ov["wn8"] = w
            ov["wn8Battles"] = covered
        entry["overall"] = ov
        entry["tanks_fetched_at"] = int(time.time())
        cache.write(aid, entry)
        time.sleep(gap)


def _merge_overall(prev, acc):
    ov = dict(prev or {})
    battles = acc.get("battles") or 0
    wins = acc.get("wins") or 0
    ov["battles"] = battles
    ov["wins"] = wins
    ov["winRate"] = round(100.0 * wins / battles, 2) if battles else None
    ov["avgDamage"] = round(float(acc["damage_dealt"]) / battles, 1) if battles and acc.get("damage_dealt") else None
    ov["globalRating"] = acc.get("global_rating")
    return ov


def _extract_account(doc, account_id):
    try:
        if not doc or doc.get("status") != "ok":
            return None
        node = (doc.get("data") or {}).get(str(account_id))
        if not node:
            return None
        allst = ((node.get("statistics") or {}).get("all") or {})
        return {
            "name": node.get("nickname"),
            "global_rating": node.get("global_rating"),
            "battles": allst.get("battles"),
            "wins": allst.get("wins"),
            "damage_dealt": allst.get("damage_dealt"),
            "frags": allst.get("frags"),
            "spotted": allst.get("spotted"),
            "dropped_capture_points": allst.get("dropped_capture_points"),
        }
    except Exception:
        logs.exception("lesta_api: _extract_account")
        return None


def _extract_tanks(doc, account_id):
    try:
        if not doc or doc.get("status") != "ok":
            return None
        rows = (doc.get("data") or {}).get(str(account_id))
        if rows is None:
            return None
        out = []
        for r in rows:
            a = r.get("all") or {}
            out.append({
                "tank_id": r.get("tank_id"),
                "battles": a.get("battles", 0),
                "wins": a.get("wins", 0),
                "damage": a.get("damage_dealt", 0),
                "frags": a.get("frags", 0),
                "spotted": a.get("spotted", 0),
                "def_points": a.get("dropped_capture_points", 0),
            })
        return out
    except Exception:
        logs.exception("lesta_api: _extract_tanks")
        return None


# ---------------------------------------------------------------------------

def _url(method, **params):
    base = (config.get("api_base") or "https://api.tanki.su").rstrip("/")
    params["application_id"] = config.get("application_id")
    try:
        from urllib import urlencode
    except ImportError:
        from urllib.parse import urlencode
    return "{0}/wot/{1}/?{2}".format(base, method, urlencode(params))


def _http_json(url):
    raw = _http_get(url)
    if not raw:
        return None
    try:
        if isinstance(raw, bytes):
            raw = raw.decode("utf-8")
        return json.loads(raw)
    except Exception:
        logs.exception("lesta_api: bad JSON from {0}".format(_scrub(url)))
        return None


def _http_get(url, timeout=10):
    try:
        import urllib2
        import ssl
        ctx = None
        try:
            ctx = ssl._create_unverified_context()
        except Exception:
            ctx = None
        req = urllib2.Request(url, headers={"User-Agent": "StatCollector/0.1"})
        try:
            resp = urllib2.urlopen(req, timeout=timeout, context=ctx)
        except TypeError:
            resp = urllib2.urlopen(req, timeout=timeout)
        return resp.read()
    except ImportError:
        pass
    except Exception:
        logs.exception("lesta_api: urllib2 GET failed {0}".format(_scrub(url)))
        return None
    # fallback: python3 urllib (self-test) then BigWorld.fetchURL
    try:
        from urllib.request import Request, urlopen
        import ssl
        ctx = ssl._create_unverified_context()
        return urlopen(Request(url, headers={"User-Agent": "StatCollector/0.1"}),
                       timeout=timeout, context=ctx).read()
    except Exception:
        pass
    return _fetchurl_blocking(url, timeout)


def _fetchurl_blocking(url, timeout):
    try:
        import BigWorld
    except ImportError:
        return None
    result = {}
    ev = threading.Event()

    def _cb(response):
        try:
            result["body"] = getattr(response, "body", None)
        except Exception:
            result["body"] = None
        ev.set()

    try:
        BigWorld.fetchURL(url, _cb)
    except Exception:
        logs.exception("lesta_api: fetchURL failed")
        return None
    ev.wait(timeout)
    return result.get("body")


def _scrub(url):
    aid = config.get("application_id") or ""
    return url.replace(aid, "***") if aid else url


def _chunks(seq, n):
    for i in range(0, len(seq), n):
        yield seq[i:i + n]
