# -*- coding: utf-8 -*-
"""Elo of the clans in the Stronghold sortie ("Вылазка", division X) - for the battles of that mode on the Бои tab.

Source: the public JSON of the clan portal of Lesta (what its own clan page calls; no key, no login):
  - ``/clans/wot/search/api/autocomplete/?search=<tag>&offset=0&limit=5&type=clans`` -> the clan id of a tag,
  - ``/clans/wot/<id>/api/stronghold/``                                             -> ``esh_10`` (Elo of division X) and ``esh_10_rank``.
Found 2026-11-03 (the application_id "demo" of the official API is blocked now; the official API needs a personal key).

The portal is someone else's server: one clan at a time with a pause between the requests, a clan is asked again after a day at
the earliest (a tag that is not found after a week), the worker is a daemon thread. A reading is also kept in a short history, so the
page can say what the Elo was around the date of a battle and not only what it is now.

``data/cache/clans.json``: {tag: {"id", "esh10", "rank", "last", "fetchedAt", "history": [[ts, esh10], ...]}}.
"""

import json
import os
import threading
import time

try:
    import Queue as _queue
except ImportError:  # py3 self-test
    import queue as _queue

from statcollector import collect
from statcollector import config
from statcollector import logs
from statcollector import paths

_HOST = "https://lesta.ru"
_TTL = 24 * 3600
_RETRY_NOT_FOUND = 7 * 86400
_HISTORY_KEEP = 16
_HISTORY_KEEP_FORCED = 80     # readings right after a battle are kept longer: the page measures the change of a battle from them
_AFTER_BATTLE_DELAY = 600    # seconds: the portal updates the Elo some minutes after a battle, so the clans are read again then
_HISTORY_MIN_GAP = 3 * 86400

_q = _queue.Queue()
_worker = None
_stop = False
_pending = set()
_lock = threading.Lock()


def cache_file():
    return os.path.join(paths.sub("cache"), "clans.json")


def read_cache():
    try:
        with open(cache_file(), "rb") as f:
            data = json.loads(f.read().decode("utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _write_cache(data):
    path = cache_file()
    tmp = path + ".tmp"
    try:
        with open(tmp, "wb") as f:
            f.write(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
        try:
            os.remove(path)
        except OSError:
            pass
        os.rename(tmp, path)
    except Exception:
        logs.exception("clan_elo: could not write the cache")


def enabled():
    return bool(config.get("clan_elo_enabled", True)) and collect.enabled("clan_elo")


def start():
    global _worker, _stop
    _stop = False
    with _lock:
        _pending.clear()
    if _worker is None or not _worker.is_alive():
        _worker = threading.Thread(target=_run, name="StatCollectorClanElo")
        _worker.setDaemon(True)
        _worker.start()


def stop():
    global _stop
    _stop = True
    try:
        _q.put_nowait(None)
    except Exception:
        pass


def tags_of_record(record):
    """The clan tags of the two sides of a Вылазка battle record (a side = its most common tag)."""
    out = []
    for team in (record.get("teams") or {}).values():
        c = {}
        for pl in team.get("players") or []:
            t = pl.get("clan")
            if t:
                c[t] = c.get(t, 0) + 1
        if c:
            out.append(sorted(c.items(), key=lambda kv: (-kv[1], kv[0]))[0][0])
    return out


def enqueue(tags, force=False):
    """Queue clan tags for a fresh reading (deduped, cache-aware, a no-op when the item is switched off). force = ask now, whatever the
    age of the last reading (used around a battle)."""
    if not enabled():
        return 0
    ordered, seen_t = [], set()
    for t in tags or []:                 # the order of the caller stays (the newest battles first)
        if t and t not in seen_t:
            seen_t.add(t)
            ordered.append(t)
    tags = ordered
    if not tags:
        return 0
    cache = read_cache()
    now = int(time.time())
    need = []
    with _lock:
        for t in tags:
            if t in _pending:
                continue
            e = cache.get(t)
            if e and not force:
                age = now - int(e.get("fetchedAt") or 0)
                if e.get("id") is None and age < _RETRY_NOT_FOUND:
                    continue
                if e.get("id") is not None and age < _TTL:
                    continue
            need.append(t)
        _pending.update(need)
    if need:
        _q.put((need, True) if force else need)
    return len(need)


def after_battle(tags, delay=None):
    """A Вылазка battle was saved: read both clans now (the Elo before the portal counts the battle) and once more after `delay` seconds
    (the Elo after it). Both readings go into the history of the clan; the page takes the difference as the change of the battle."""
    if not enabled():
        return
    tags = [t for t in (tags or []) if t]
    if not tags:
        return
    enqueue(tags, force=True)
    try:
        t = threading.Timer(_AFTER_BATTLE_DELAY if delay is None else delay, enqueue, args=(tags, True))
        t.setDaemon(True)
        t.start()
    except Exception:
        logs.exception("clan_elo: after_battle timer")


def _run():
    logs.note("clan_elo: worker started")
    while not _stop:
        try:
            item = _q.get()
        except Exception:
            break
        if item is None:
            break
        try:
            if isinstance(item, tuple):
                _process(item[0], item[1])
            else:
                _process(item)
        except Exception:
            logs.exception("clan_elo: batch failed")
    logs.note("clan_elo: worker stopped")


class _NetError(Exception):
    """The request itself failed (no answer / not JSON): the clan is NOT marked as unknown, it is asked again next time."""


def _process(tags, force=False):
    gap = max(0.5, float(config.get("clan_elo_gap_seconds", 3) or 3))
    cache = read_cache()
    done = 0
    try:
        for tag in tags:
            if _stop:
                break
            e = cache.get(tag) or {}
            cid = e.get("id")
            try:
                if cid is None:
                    cid = find_clan_id(tag)
                    time.sleep(gap)
                fresh = {"id": cid, "fetchedAt": int(time.time())}
                if cid is not None:
                    info = fetch_stronghold(cid)
                    time.sleep(gap)
                    if info is None:
                        raise _NetError("no stronghold data")
                    fresh.update(info)
                    _remember(e, fresh, force)
                    fresh["history"] = e.get("history") or []
            except _NetError:
                if cid is not None and e.get("id") is None:
                    e["id"] = cid           # the id is known now, the Elo is asked again next time
                    cache[tag] = e
                with _lock:
                    _pending.discard(tag)
                continue
            e.update(fresh)
            cache[tag] = e
            done += 1
            if done % 10 == 0:
                _write_cache(cache)
            if done % 40 == 0:
                _refresh_report()
            with _lock:
                _pending.discard(tag)
    finally:
        _write_cache(cache)
        with _lock:
            for t in tags:
                _pending.discard(t)
    if done:
        _refresh_report()
    logs.note("clan_elo: {0} clans read", done)


def _refresh_report():
    """The Elo goes into the players file of the report: ask for a rebuild a little later (calls within that time collapse into one), so a
    page opened afterwards, in the game or in a browser, already has the numbers (without this they came with the next battle)."""
    try:
        from statcollector import report_export
        report_export.write_report_delayed(30.0)
    except Exception:
        pass


def _epoch(text):
    """The portal's 'esh_10_last_battle' ("2026-11-21T19:03:11", UTC) as epoch seconds, or None."""
    try:
        import calendar
        return int(calendar.timegm(time.strptime(str(text)[:19], "%Y-%m-%dT%H:%M:%S")))
    except Exception:
        return None


def _remember(old, fresh, force=False):
    try:
        now = int(time.time())
        hist = old.get("history")
        if not isinstance(hist, list):
            hist = []
        row = [now, fresh.get("esh10"), _epoch(fresh.get("last"))]     # [read at, Elo, time of the clan's last battle by the portal]
        if force:        # a reading around a battle is always kept, also when the value did not move
            hist.append(row)
            old["history"] = hist[-_HISTORY_KEEP_FORCED:]
            return
        if hist and (now - hist[-1][0] < _HISTORY_MIN_GAP or hist[-1][1] == row[1]):
            old["history"] = hist
            return
        hist.append(row)
        old["history"] = hist[-_HISTORY_KEEP_FORCED:]
    except Exception:
        logs.exception("clan_elo: history")


def _quote(s):
    try:
        import urllib2
        return urllib2.quote(s.encode("utf-8") if isinstance(s, type(u"")) else s, safe="")
    except ImportError:
        from urllib.parse import quote
        return quote(s, safe="")


def find_clan_id(tag):
    doc = _get_json(_HOST + "/clans/wot/search/api/autocomplete/?search={0}&offset=0&limit=5&type=clans".format(_quote(tag)))
    if doc is None:
        raise _NetError("search failed")
    try:
        for r in (doc or {}).get("search_autocomplete_result") or []:
            if r.get("type") == "clan" and (r.get("tag") or u"").lower() == tag.lower():
                return int(r["id"])
    except Exception:
        logs.exception("clan_elo: find_clan_id")
    return None


def fetch_stronghold(clan_id):
    doc = _get_json(_HOST + "/clans/wot/{0}/api/stronghold/".format(int(clan_id)))
    try:
        s = (doc or {}).get("stronghold")
        if not isinstance(s, dict):
            return None
        return {"esh10": s.get("esh_10"), "rank": s.get("esh_10_rank"), "last": s.get("esh_10_last_battle")}
    except Exception:
        logs.exception("clan_elo: fetch_stronghold")
        return None


def _get_json(url):
    from statcollector import kttc_api
    raw = kttc_api._http_get(url, extra_headers={"X-Requested-With": "XMLHttpRequest"})
    if not raw:
        return None
    try:
        if isinstance(raw, bytes):
            raw = raw.decode("utf-8")
        return json.loads(raw)
    except Exception:
        logs.exception("clan_elo: bad JSON from {0}", url)
        return None
