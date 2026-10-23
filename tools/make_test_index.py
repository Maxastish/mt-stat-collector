# -*- coding: utf-8 -*-
"""Test helper: copy of the real index.json with the ``mf`` mission numbers added the way storage._mission_fields does (so the ЛБЗ tab
test can run before the mod itself has backfilled the owner's index).  usage: python tools/make_test_index.py <data dir> <out.json>"""
import gzip, io, json, os, sys

data, out = sys.argv[1], sys.argv[2]
idx = json.load(io.open(os.path.join(data, "index.json"), encoding="utf-8"))


def fields(rec):
    o = {"mf": 1}
    p = rec.get("personal") or {}
    for k, n in (("spot", "spotted"), ("rad", "assistRadio"), ("trk", "assistTrack"), ("hits", "hits"), ("pens", "pens"), ("tgt", "damagedTargets")):
        if p.get(n) is not None:
            o[k] = p[n]
    acc = p.get("accountId")
    team = (rec.get("teams") or {}).get(str(rec.get("myTeam")))
    pls = (team or {}).get("players") or []
    me = [x for x in pls if acc is not None and str(x.get("accountId")) == str(acc)]
    if me:
        for k, n in (("xpPos", "xp"), ("dmgPos", "damage")):
            v = me[-1].get(n)
            if v is not None:
                o[k] = 1 + sum(1 for x in pls if (x.get(n) or 0) > v)
    return o


for e in idx:
    try:
        rec = json.load(gzip.open(os.path.join(data, "battles", e["file"].replace("/", os.sep)), "rt", encoding="utf-8"))
        e.update(fields(rec))
    except Exception:
        e["mf"] = 1
json.dump(idx, io.open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
from collections import Counter
print(len(idx), Counter(str(e.get("acc")) for e in idx).most_common(4))
