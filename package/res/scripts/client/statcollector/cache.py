# -*- coding: utf-8 -*-
"""On-disk cache of per-player statistics fetched from the Lesta API.

One file per account: ``data/cache/players/<account_id>.json``::

    {"account_id": 123, "fetched_at": 1725800000,
     "tanks_fetched_at": 1725700000,
     "overall": {"battles": 12000, "wins": 6500, "winRate": 54.1,
                 "avgDamage": 1650.0, "wn8": 2100.0, "globalRating": 8000},
     "name": "SomePlayer"}
"""

import json
import os
import time

from statcollector import paths
from statcollector import logs


def _path(account_id):
    return os.path.join(paths.players_cache_dir(), "{0}.json".format(account_id))


def read(account_id):
    p = _path(account_id)
    try:
        if os.path.isfile(p):
            with open(p, "rb") as fh:
                return json.loads(fh.read().decode("utf-8"))
    except Exception:
        logs.exception("cache: read {0}".format(account_id))
    return None


def write(account_id, entry):
    p = _path(account_id)
    tmp = p + ".tmp"
    try:
        with open(tmp, "wb") as fh:
            fh.write(json.dumps(entry, ensure_ascii=False).encode("utf-8"))
        if os.path.isfile(p):
            os.remove(p)
        os.rename(tmp, p)
    except Exception:
        logs.exception("cache: write {0}".format(account_id))


def is_fresh(entry, key, ttl_hours):
    if not entry:
        return False
    ts = entry.get(key)
    if not ts:
        return False
    return (time.time() - ts) < ttl_hours * 3600.0


def stale_accounts(account_ids, ttl_hours, key="fetched_at"):
    out = []
    for aid in account_ids:
        if not is_fresh(read(aid), key, ttl_hours):
            out.append(aid)
    return out


def overall(account_id):
    e = read(account_id)
    return (e or {}).get("overall")
