# -*- coding: utf-8 -*-
"""Очки славы Спринта кланового сезона: клановые и личные, по публичному рейтингу «Аллея славы» портала игры.

The client's own result of a battle does not carry these points (checked in the real answers of the sprint evening of 2026-11-23: only the
battle-pass points, the points of the base fight and the piggy bank are there - results._points_block); the clan service counts them
and the portal publishes them. The tables are the ones the portal page shows (no key, no login), recalculated every 5 minutes
(``generated_at`` of an answer is the time of the turn: xx:x0:10 / xx:x5:10):

  https://tanki.su/ru/clanwars/rating/alley/clans/search/?event_id=..&front_id=..&page=1&page_size=10&clan=<tag>
      -> clans_ratings [{rank, clan_id, clan_tag, total_fame_points, rank_change}], searched_id = the clan of exactly that tag
         (the table lists also the clans whose tag only contains the text: the row of the tag itself is picked, none = no points yet)
  https://tanki.su/ru/clanwars/rating/alley/users/search/by/clan/?event_id=..&front_id=..&page=1&page_size=100&user=&clan=<tag>
      -> accounts_ratings [{id, name, fame_points, rank, clan_id, updated_at}], pages_count; DATA_NOT_FOUND when nobody of the clan has points

The ids of the event and of its front are not constants (a new season has new ones): they stand in the page of the rating itself
(``var event = {...}``, ``fronts = [...]``), which is read about every six hours; its ``sprint_config`` says which stage runs and until
when. Outside a stage nothing is requested.

Rules of the points (regulation of the stage 4, "Предрассветная мгла", https://tanki.su/ru/content/rules/predrassvetnaya-mgla-sprint-reglament/):
30 levels of the clan's progression (a win of the clan's team raises it); a win gives the player 100..576 personal points (33..190 for a
loss that destroyed at least two enemy tanks) and the clan 500..97 820 clan points (160..32 280 for a loss) plus points for the frag
difference and a bonus for a win over a clan higher in the table; tanks that died in a won battle and all tanks of a lost one become
"frozen" and bring nothing. What the portal shows is the total of a player / a clan for the stage; the points of ONE battle are the
difference of two readings around it (the page does that, skirmish.js).

The portal is someone else's server: one request at a time with a pause between them, the same clan is not read again sooner than
``_MIN_GAP`` seconds (the table changes every 5 minutes), the worker is a daemon thread. Nothing is sent about the player: the clan's tag is the
only parameter, the player's own row is picked out of the clan's list by the account id.

``data/cache/sprint_fame.json``:
  {"event": {id, front, number, sprintId, start, end, status, fetchedAt},
   "stages": {"4": [start, end]},
   "clans": {tag: {"id", "points", "rank", "gen", "readAt", "history": [[readAt, points, rank, gen, stage], ...]}},
   "accounts": {acc: {"name", "clan", "points", "rank", "gen", "readAt", "history": [[readAt, points, rank, gen, stage], ...]}}}
"""

import json
import os
import re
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

HOST = "https://tanki.su"
PAGE = "/ru/clanwars/rating/alley/"
_CLANS = "/ru/clanwars/rating/alley/clans/search/"
_USERS = "/ru/clanwars/rating/alley/users/search/by/clan/"
_EVENT_TTL = 6 * 3600
_EVENT_RETRY = 1800
_MIN_GAP = 240                      # a clan / a clan's members are not read again sooner: the table changes every 5 minutes
_AFTER_DELAYS = (400, 800, 1500)    # seconds after a battle was saved: the next turns of the portal plus the lag of the clan service
_KEEP_CLAN = 160                    # readings kept per clan
_KEEP_ACCOUNT = 600                 # ... per account
_MAX_PAGES = 3                      # pages of 100 players of one clan
_SLACK_AFTER = 6 * 3600             # a stage is still read this long after its end (the last battles, the final turn)

_EVENT_RE = re.compile(r"var\s+event\s*=\s*(\{.*?\})\s*,\s*fronts\s*=\s*(\[.*?\])\s*,", re.S)

_q = _queue.Queue()
_worker = None
_stop = False
_pending = set()
_lock = threading.Lock()


def cache_file():
    return os.path.join(paths.sub("cache"), "sprint_fame.json")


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
        logs.exception("sprint_fame: could not write the cache")


def enabled():
    return bool(config.get("sprint_fame_enabled", True)) and collect.enabled("sprint_fame")


def start():
    global _worker, _stop
    _stop = False
    with _lock:
        _pending.clear()
    if _worker is None or not _worker.is_alive():
        _worker = threading.Thread(target=_run, name="StatCollectorSprintFame")
        _worker.setDaemon(True)
        _worker.start()


def stop():
    global _stop
    _stop = True
    try:
        _q.put_nowait(None)
    except Exception:
        pass


# ---------------------------------------------------------------------------
# the event: which stage runs, and the ids the tables need
# ---------------------------------------------------------------------------

def parse_event_page(text):
    """The event of the rating page: {id, front, number, sprintId, type, start, end, status} or None. ``start`` / ``end`` = the stage (seconds);
    None when the page has no running stage (no ``sprint_config``) or is not the page we know."""
    try:
        if isinstance(text, bytes):
            text = text.decode("utf-8", "replace")
        m = _EVENT_RE.search(text or u"")
        if not m:
            return None
        ev = json.loads(m.group(1))
        fronts = json.loads(m.group(2))
        sc = ev.get("sprint_config") or {}
        if not ev.get("id") or not sc or not fronts or not isinstance(fronts, list):
            return None
        front = fronts[0].get("id")
        if not front:
            return None
        return {"id": ev.get("id"), "front": front, "number": sc.get("sprint_number"), "sprintId": sc.get("sprint_id"),
                "type": sc.get("sprint_type"), "start": sc.get("sprint_start_date"), "end": sc.get("sprint_end_date"),
                "status": ev.get("status")}
    except Exception:
        logs.exception("sprint_fame: parse_event_page")
        return None


def stage_running(ev, now=None):
    """True while the stage of ``ev`` runs (and a few hours after it: the last battles and the final turn of the tables)."""
    try:
        now = int(now if now is not None else time.time())
        return bool(ev) and ev.get("start") is not None and ev.get("end") is not None and ev["start"] - 3600 <= now <= ev["end"] + _SLACK_AFTER
    except Exception:
        return False


def _get(url, timeout=20):
    """The body (bytes) or None. A hook for the tests."""
    from statcollector import kttc_api
    return kttc_api._http_get(url, timeout=timeout, extra_headers={"X-Requested-With": "XMLHttpRequest",
                                                                   "Accept": "application/json, text/html;q=0.8",
                                                                   "Referer": HOST + PAGE})


def _get_doc(url):
    """The parsed JSON answer, or None when the request failed / the answer is not JSON (a failure: nothing is concluded from it)."""
    raw = _get(url)
    if not raw:
        return None
    try:
        if isinstance(raw, bytes):
            raw = raw.decode("utf-8")
        doc = json.loads(raw)
        return doc if isinstance(doc, dict) else None
    except Exception:
        logs.warn("sprint_fame: the answer is not JSON ({0})", url)
        return None


def fetch_event():
    raw = _get(HOST + PAGE, timeout=25)
    return parse_event_page(raw) if raw else None


def _event(cache, now, force=False):
    """The event of the cache, read again from the page when it is old. None = no stage to read (also: the page could not be read and
    nothing is cached)."""
    ev = cache.get("event") if isinstance(cache.get("event"), dict) else None
    age = now - int((ev or {}).get("fetchedAt") or 0)
    if ev and not force and age < _EVENT_TTL:
        return ev
    fresh = fetch_event()
    if fresh:
        fresh["fetchedAt"] = now
        cache["event"] = fresh
        if fresh.get("number") is not None and fresh.get("start") is not None:
            cache.setdefault("stages", {})[str(fresh["number"])] = [fresh.get("start"), fresh.get("end")]
        return fresh
    if ev:       # the page is not reachable now: the old answer stands, asked again in half an hour
        ev["fetchedAt"] = now - _EVENT_TTL + _EVENT_RETRY
        return ev
    return None


# ---------------------------------------------------------------------------
# the tables
# ---------------------------------------------------------------------------

def _quote(s):
    try:
        import urllib2
        return urllib2.quote(s.encode("utf-8") if isinstance(s, type(u"")) else s, safe="")
    except ImportError:
        from urllib.parse import quote
        return quote(s, safe="")


def _query(ev, tag, size):
    return "?event_id={0}&front_id={1}&page=1&page_size={2}&clan={3}".format(_quote(ev["id"]), _quote(ev["front"]), int(size), _quote(tag))


def pick_clan(doc, tag):
    """The row of the clan of exactly this tag from an answer of the clan table -> {id, points, rank, gen}; a clan that is not in the table has
    no points yet ({points: 0, rank: None}); None when the answer is not usable. The table lists every clan whose tag CONTAINS the text
    ('EX' also brings 'EXAY', 'VEXY' ...), so the row is chosen by the tag, not by position."""
    try:
        if not isinstance(doc, dict):
            return None
        if doc.get("status") == "error":
            return {"id": None, "points": 0, "rank": None, "gen": None, "absent": True} if doc.get("code") == "DATA_NOT_FOUND" else None
        if doc.get("status") != "ok":
            return None
        gen = int(doc["generated_at"]) if doc.get("generated_at") else None
        want = (tag or u"").lower()
        for r in doc.get("clans_ratings") or []:
            if (r.get("clan_tag") or u"").lower() == want:
                return {"id": r.get("clan_id"), "points": int(r.get("total_fame_points") or 0), "rank": r.get("rank"), "gen": gen}
        return {"id": doc.get("searched_id"), "points": 0, "rank": None, "gen": gen, "absent": True}
    except Exception:
        logs.exception("sprint_fame: pick_clan")
        return None


def pick_members(doc, tag):
    """(rows, pages, gen) of an answer of the players table: rows = [{id, name, points, rank, updated}] of the clan of that tag, gen = the turn
    of the table; ([], 1, None) when nobody of the clan has points; (None, 0, None) when the answer is not usable."""
    try:
        if not isinstance(doc, dict):
            return None, 0, None
        if doc.get("status") == "error":
            return ([], 1, None) if doc.get("code") == "DATA_NOT_FOUND" else (None, 0, None)
        if doc.get("status") != "ok":
            return None, 0, None
        gen = int(doc["generated_at"]) if doc.get("generated_at") else None
        want = (tag or u"").lower()
        searched = doc.get("searched_id")
        rows = []
        for r in doc.get("accounts_ratings") or []:
            c = r.get("clan") or {}
            same = (c.get("tag") or u"").lower() == want or (searched is not None and r.get("clan_id") == searched)
            if same and r.get("id") is not None:
                rows.append({"id": str(r.get("id")), "name": r.get("name"), "points": int(r.get("fame_points") or 0),
                             "rank": r.get("rank"), "updated": r.get("updated_at")})
        return rows, int(doc.get("pages_count") or 1), gen
    except Exception:
        logs.exception("sprint_fame: pick_members")
        return None, 0, None


class _NetError(Exception):
    """The request failed or the answer was not usable: nothing is concluded, the tag is asked again next time."""


def read_clan(ev, tag):
    doc = _get_doc(HOST + _CLANS + _query(ev, tag, 10))
    got = pick_clan(doc, tag)
    if got is None:
        raise _NetError("clan table")
    return got


def read_members(ev, tag, gap=0.0):
    """(rows, gen): all rows of the players table of the clan (up to _MAX_PAGES pages of 100) and the turn of the table."""
    out = []
    page, pages, gen = 1, 1, None
    while page <= pages and page <= _MAX_PAGES:
        url = HOST + _USERS + "?event_id={0}&front_id={1}&page={2}&page_size=100&user=&clan={3}".format(
            _quote(ev["id"]), _quote(ev["front"]), page, _quote(tag))
        rows, pages, g = pick_members(_get_doc(url), tag)
        if rows is None:
            raise _NetError("players table")
        gen = g or gen
        out.extend(rows)
        page += 1
        if page <= pages and gap:
            time.sleep(gap)
    return out, gen


# ---------------------------------------------------------------------------
# the history
# ---------------------------------------------------------------------------

def _remember(entry, reading, stage, now, keep):
    """Append a reading [readAt, points, rank, gen, stage] unless the same turn of the table is already in the history with the same
    points (a second look at the same turn says nothing new). entry = the dict of the clan / the account in the cache."""
    gen = reading.get("gen")
    row = [now, reading.get("points"), reading.get("rank"), gen, stage]
    if reading.get("id"):
        entry["id"] = reading["id"]
    hist = entry.get("history")
    if not isinstance(hist, list):
        hist = []
    if hist and gen is not None and hist[-1][3] == gen and hist[-1][1] == row[1]:
        pass
    else:
        hist.append(row)
    entry["history"] = hist[-keep:]
    entry["points"] = reading.get("points")
    entry["rank"] = reading.get("rank")
    entry["gen"] = gen
    entry["readAt"] = now


def _forget_old(cache, now):
    """Readings of a stage older than three weeks go (a stage lasts a week; the old ones are of no use to a list of battles)."""
    limit = now - 21 * 86400
    for part in ("clans", "accounts"):
        d = cache.get(part)
        if not isinstance(d, dict):
            continue
        for key in list(d.keys()):
            e = d[key]
            hist = [r for r in (e.get("history") or []) if r and r[0] >= limit]
            if hist:
                e["history"] = hist
            else:
                del d[key]


def _due(entry, now, force):
    if force or not entry:
        return True
    return now - int(entry.get("readAt") or 0) >= _MIN_GAP


def process(job, now=None):
    """One reading of the tables: the own clan, the own account's points (out of the clan's list) and the other clan. ``job`` =
    (own tag, other tag, account id, force). A failed request leaves everything as it was. Returns the number of readings added."""
    own, other, acc, force = job
    now = int(now if now is not None else time.time())
    gap = max(0.5, float(config.get("sprint_fame_gap_seconds", 3) or 3))
    cache = read_cache()
    added = 0
    try:
        ev = _event(cache, now)
        if not ev or not stage_running(ev, now):
            return 0
        stage = ev.get("number")
        clans = cache.setdefault("clans", {})
        accounts = cache.setdefault("accounts", {})
        if own and _due(clans.get(own), now, force):
            try:
                _remember(clans.setdefault(own, {}), read_clan(ev, own), stage, now, _KEEP_CLAN)
                added += 1
            except _NetError:
                pass
            time.sleep(gap)
        if own and acc and _due(accounts.get(str(acc)), now, force):
            try:
                rows, gen = read_members(ev, own, gap)
                mine = None
                for r in rows:
                    if str(r["id"]) == str(acc):
                        mine = r
                a = accounts.setdefault(str(acc), {})
                a["clan"] = own
                if mine:
                    a["name"] = mine.get("name") or a.get("name")
                    _remember(a, {"points": mine["points"], "rank": mine.get("rank"), "gen": gen}, stage, now, _KEEP_ACCOUNT)
                else:        # nobody of the clan has points or the owner is not among them: no points yet
                    _remember(a, {"points": 0, "rank": None, "gen": gen}, stage, now, _KEEP_ACCOUNT)
                added += 1
            except _NetError:
                pass
            time.sleep(gap)
        if other and other != own and _due(clans.get(other), now, force):
            try:
                _remember(clans.setdefault(other, {}), read_clan(ev, other), stage, now, _KEEP_CLAN)
                added += 1
            except _NetError:
                pass
            time.sleep(gap)
    finally:
        _forget_old(cache, now)
        _write_cache(cache)
    if added:
        _refresh_report()
    return added


def _run():
    logs.note("sprint_fame: worker started")
    while not _stop:
        try:
            job = _q.get()
        except Exception:
            break
        if job is None:
            break
        try:
            n = process(job)
            logs.note("sprint_fame: {0} readings ({1} / {2})", n, job[0], job[1])
        except Exception:
            logs.exception("sprint_fame: reading failed")
        finally:
            with _lock:
                _pending.discard(job[:3])
    logs.note("sprint_fame: worker stopped")


def _enqueue(job):
    if not enabled():
        return False
    key = job[:3]
    with _lock:
        if key in _pending:
            return False
        _pending.add(key)
    _q.put(job)
    return True


def after_battle(own_tag, other_tag, acc, delays=None):
    """A Вылазка battle was saved: read the tables now (the state before the battle was counted) and after each of ``delays`` seconds (the
    next turns of the portal, when the battle is counted). The page takes the change between the readings around the battle as the points
    of that battle. Nothing is asked outside a running stage."""
    if not enabled() or not own_tag:
        return False
    job = (own_tag, other_tag, str(acc) if acc else None, True)
    ok = _enqueue(job)
    for d in (_AFTER_DELAYS if delays is None else delays):
        try:
            t = threading.Timer(d, _enqueue, args=((own_tag, other_tag, str(acc) if acc else None, False),))
            t.setDaemon(True)
            t.start()
        except Exception:
            logs.exception("sprint_fame: after_battle timer")
    return ok


def startup(own_tag, acc):
    """At the start of the client: one reading of the own clan and the own points (the state before the first battle of the session) for the
    clan of the newest Вылазка battle. Nothing is asked outside a running stage."""
    if not enabled() or not own_tag:
        return False
    return _enqueue((own_tag, None, str(acc) if acc else None, True))


def _refresh_report():
    try:
        from statcollector import report_export
        report_export.write_report_delayed(30.0)
    except Exception:
        pass


# ---------------------------------------------------------------------------
# for the report
# ---------------------------------------------------------------------------

def export_for(acc, tags):
    """What the page needs for the battles of one account: {"event", "stages", "clans": {tag: {id, history}}, "me": {name, clan, history}} -
    only the clans that stand in the account's Вылазка battles. {} when nothing was ever read."""
    try:
        cache = read_cache()
        if not cache.get("clans") and not cache.get("accounts"):
            return {}
        want = set(tags or [])
        out = {"event": cache.get("event"), "stages": cache.get("stages") or {},
               "clans": dict((t, {"id": e.get("id"), "history": e.get("history") or []}) for t, e in (cache.get("clans") or {}).items() if t in want)}
        me = (cache.get("accounts") or {}).get(str(acc))
        if me:
            out["me"] = {"name": me.get("name"), "clan": me.get("clan"), "history": me.get("history") or []}
        return out
    except Exception:
        logs.exception("sprint_fame: export_for")
        return {}
