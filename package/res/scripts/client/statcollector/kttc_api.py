# -*- coding: utf-8 -*-
"""Free, no-API-key fallback for per-player WN8/winrate/damage: kttc.ru's
``get-by-battles`` endpoint, so nobody has to register a key just to see
roster/Игроки stats.

Endpoint, response shape, and the fact that it needs no auth were confirmed
live 2026-10-01 against the real site - not guessed, and not just read from
a README: github.com/SerVB/TheRecentStatOfYou (a real, published, Apache-
licensed WoT mod) calls this exact URL from real working code
(``mod_recent_stat_provider_kttc.py``), and a direct request with a real
account_id returned real data during this investigation. See the
``reference-third-party-stats-sources`` memory for the full writeup,
including the XVM/WotStat/noobmeter alternatives that were ruled out.

Deliberate scope (decided 2026-10-01):
- only the "last 1000 battles" rolling window is used, not any of the
  other window sizes KTTC also returns, and not a lifetime total - simpler,
  one shape everywhere;
- the battle count is not shown as a headline number (a fixed ~1000-battle window isn't a "how experienced is this player" number
  the way a real lifetime total would be); it is kept as `battles` only to leave the players with fewer than 50 battles out of the
  average WN8 of a Вылазка side (2026-11-03), and as the BT != 0 validity guard (same guard TheRecentStatOfYou's own code uses).

The "WG" field in the response reads like it might be WG/Lesta's own
Personal Rating (same name as the stat this project already shows
alongside WN8 - see results.py), but that hasn't been cross-checked
against a known-correct value from the real Lesta API for the same
account - not surfaced until that's actually confirmed, rather than
guessed and silently shown as if it were reliable.

This is someone else's server with no published rate-limit contract (not
our own infrastructure, not an official API) - paced conservatively and
cached, and requests are spread across the battle's own duration rather
than fired in a burst right after it ends (see _process_batch()'s caller
in main.py) so even wide adoption doesn't turn into a thundering herd
against a free third-party service. User-Agent spoofs a browser rather
than self-identifying (user's explicit call, 2026-10-01).
"""

import json
import threading
import time

try:
    import Queue as _queue
except ImportError:  # py3 self-test
    import queue as _queue

from statcollector import cache
from statcollector import collect
from statcollector import config
from statcollector import logs

_q = _queue.Queue()
_worker = None
_stop = False

# Accounts currently queued or being fetched. enrich_accounts() is called
# twice per battle - once at battle start (main.py's
# _on_avatar_ready_for_kttc) and again at battle end as a catch-up for
# short battles - almost always for the *same* roster. cache.stale_accounts()
# (the only de-dup _process_batch had) only knows about ids that already
# finished and got written to disk, so without this set the end-of-battle
# call would re-queue every id the start-of-battle call hasn't gotten to
# yet, doubling the sequential fetch slots needed to ever clear one
# battle's roster at the 10s/request pace - found 2026-10-01 while
# investigating persistently-missing WN8/winrate for "far from everyone"
# in the roster tab.
_pending = set()
_pending_lock = threading.Lock()


def start():
    global _worker, _stop
    _stop = False
    with _pending_lock:
        _pending.clear()
    if _worker is None or not _worker.is_alive():
        _worker = threading.Thread(target=_run, name="StatCollectorKTTC")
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
    """Queue a batch of account ids for KTTC enrichment (deduped, cache-
    aware).

    Also skips any id already queued/in-flight from an earlier call (see
    _pending above) - without this, the battle-start and battle-end calls
    for the same roster would each queue their own copy of every
    not-yet-cached id, needing twice as many sequential fetch slots to
    cover one battle's roster as actually necessary."""
    if not config.get("kttc_enabled", True) or not collect.enabled("kttc_stats"):
        return
    ids = set(int(a) for a in account_ids if a)
    if not ids:
        return
    with _pending_lock:
        new_ids = sorted(ids - _pending)
        _pending.update(new_ids)
    if new_ids:
        _q.put(new_ids)


def _release_pending(ids):
    with _pending_lock:
        for aid in ids:
            _pending.discard(aid)


def _run():
    logs.note("kttc_api: worker started")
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
            logs.exception("kttc_api: batch failed")
    logs.note("kttc_api: worker stopped")


def _process_batch(account_ids):
    ttl = config.get("kttc_cache_ttl_hours", 6)
    # a real battle runs several minutes - trickling ~30 roster requests
    # across that whole window (rather than bursting them in the ~30s a
    # naive 1 req/sec pace would take) means there's effectively no KTTC
    # traffic concentrated right after every battle ends, even before
    # considering many clients at once. See enrich_accounts() being called
    # from main.py at battle *start* now, not just battle end - this gap is
    # deliberately slower than "as fast as politely possible".
    gap = max(0.2, float(config.get("kttc_min_gap_seconds", 10) or 10))
    region = config.get("region", "ru")

    need = cache.stale_accounts(account_ids, ttl, "kttcFetchedAt")
    # ids already fresh in cache were never going to be re-fetched - release
    # them from _pending right away so a future enrich_accounts() call for
    # them (e.g. the same player showing up in a later battle) isn't
    # silently swallowed by the de-dup check.
    _release_pending(aid for aid in account_ids if aid not in need)
    try:
        for aid in need:
            if _stop:
                break
            doc = _http_json(_url(region, aid))
            ov = _extract(doc)
            entry = cache.read(aid) or {"account_id": aid}
            if ov is not None:
                entry["kttcOverall"] = ov
                _remember_history(entry, ov)
            entry["kttcFetchedAt"] = int(time.time())
            cache.write(aid, entry)
            _release_pending([aid])
            time.sleep(gap)
    finally:
        # covers ids left un-processed by an early `_stop` break or an
        # exception part-way through - _run() drops the whole batch on
        # exception (logs and moves on), so these must not stay stuck in
        # _pending forever or they'd never be retryable.
        _release_pending(need)


_HISTORY_KEEP = 16
_HISTORY_MIN_GAP = 3 * 86400


def _remember_history(entry, ov):
    """DC7: keep the player's earlier readings [[ts, wn8, winRate, avgDamage], ...] (newest last) so a report can say what the
    statistics were around the date of a battle, not only what they are now. A reading is added when it differs from the last
    one, at most once in three days; the list is capped."""
    try:
        now = int(time.time())
        hist = entry.get("history")
        if not isinstance(hist, list):
            hist = []
        row = [now, ov.get("wn8"), ov.get("winRate"), ov.get("avgDamage")]
        if hist:
            last = hist[-1]
            if now - last[0] < _HISTORY_MIN_GAP or last[1:] == row[1:]:
                return
        hist.append(row)
        entry["history"] = hist[-_HISTORY_KEEP:]
    except Exception:
        logs.exception("kttc_api: history")


def _extract(doc):
    try:
        if not doc or not doc.get("success"):
            return None
        bucket = (doc.get("data") or {}).get("1000")
        if not bucket or not bucket.get("BT"):
            return None
        return {
            "wn8": bucket.get("WN8"),
            "winRate": bucket.get("PW"),
            "avgDamage": bucket.get("DMG"),
            # the number of battles of the window (<= 1000): used only to leave out the players with fewer than 50 battles from the
            # average WN8 of a team in the Вылазка list (their WN8 says little); still not shown as a headline number
            "battles": bucket.get("BT"),
            "globalRating": None,  # "WG" field not yet confirmed - see module docstring
            "source": "kttc",
        }
    except Exception:
        logs.exception("kttc_api: _extract")
        return None


def fetch_baseline(account_id):
    """One-time synchronous fetch of real battle/win/damage totals for a
    single account - see snapshot.ensure_baseline() for how this is used
    (user's own idea, 2026-10-01): pull real stats exactly once, ever, and
    track every battle since then from our own captures instead of ever
    asking an external source again.

    Unlike _extract() (the bulk roster path), this DOES surface battle
    counts - this is the one legitimate case where "how many battles" is
    exactly the number needed (a real anchor to add our own counts onto),
    not a per-opponent headline nobody asked to see.

    Uses the "10000" window as "close enough to lifetime" rather than the
    true lifetime figure the heavier full-profile-page scrape would give
    (see reference-third-party-stats-sources memory) - exact for any
    account under ~10k career games (the common case), undercounts true
    lifetime battles for veteran accounts past that. Deliberately not
    worth the heavier path for a number that's only ever read once, per
    the user's own "не будем идти тяжёлым путём" call.

    globalRating is NOT included - the "WG" field in KTTC's response looks
    like WG/Lesta's own Personal Rating by name, but that's still
    unconfirmed against a known-correct value (see _extract()'s own
    comment on the same point), and unlike the stats above this would be
    frozen forever with no way to even flag it as stale - not worth
    surfacing a guess that never gets a chance to be corrected.
    """
    region = config.get("region", "ru")
    doc = _http_json(_url(region, account_id))
    try:
        if not doc or not doc.get("success"):
            return None
        bucket = (doc.get("data") or {}).get("10000")
        if not bucket or not bucket.get("BT"):
            return None
        bw, bl, bd = bucket.get("BW") or 0, bucket.get("BL") or 0, bucket.get("BD") or 0
        battles = bw + bl + bd
        if not battles:
            return None
        avg_dmg = bucket.get("DMG") or 0
        return {
            "battles": battles,
            "wins": bw,
            "damageDealt": int(round(avg_dmg * battles)),  # DMG is an average, not a total
            "wn8": bucket.get("WN8TOTAL", bucket.get("WN8")),
        }
    except Exception:
        logs.exception("kttc_api: fetch_baseline extract")
        return None


def _url(region, account_id):
    # the {nickname} path segment is cosmetic - confirmed live that lookup
    # is purely by account_id, so a placeholder is used rather than
    # threading a real nickname through just to satisfy the URL shape.
    return "https://kttc.ru/wot/{0}/user/x/get-by-battles/{1}/".format(region, account_id)


def _http_json(url):
    raw = _http_get(url)
    if not raw:
        return None
    try:
        if isinstance(raw, bytes):
            raw = raw.decode("utf-8")
        return json.loads(raw)
    except Exception:
        logs.exception("kttc_api: bad JSON from {0}", url)
        return None


def _user_agent():
    # user's explicit call (2026-10-01, overriding this module's original
    # honest-identification default): blend in as a browser rather than
    # self-identify, same choice TheRecentStatOfYou's own KTTC client makes.
    import random
    ver = random.randint(115, 125)
    return ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
           "(KHTML, like Gecko) Chrome/{0}.0.0.0 Safari/537.36").format(ver)


def _http_get(url, timeout=10, extra_headers=None):
    headers = {"User-Agent": _user_agent()}
    if extra_headers:
        headers.update(extra_headers)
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
        logs.exception("kttc_api: urllib2 GET failed {0}", url)
        return None
    # fallback: python3 urllib (self-test) then BigWorld.fetchURL
    try:
        from urllib.request import Request, urlopen
        import ssl
        ctx = ssl._create_unverified_context()
        return urlopen(Request(url, headers=headers), timeout=timeout, context=ctx).read()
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
        logs.exception("kttc_api: fetchURL failed")
        return None
    ev.wait(timeout)
    return result.get("body")
