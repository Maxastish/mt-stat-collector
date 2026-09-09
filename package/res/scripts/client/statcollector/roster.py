# -*- coding: utf-8 -*-
"""Resolve a vehicle descriptor to tier / class / nation / display name.

In the client this uses ``items.vehicles``. Outside the client (self-test) it
degrades gracefully and simply echoes whatever hints are supplied.
"""

from statcollector import logs

_CLASS_TAGS = ("lightTank", "mediumTank", "heavyTank", "AT-SPG", "SPG")

_CLASS_RU = {
    "lightTank": u"ЛТ",
    "mediumTank": u"СТ",
    "heavyTank": u"ТТ",
    "AT-SPG": u"ПТ",
    "SPG": u"САУ",
}

_cache = {}


def class_ru(cls):
    return _CLASS_RU.get(cls, cls or u"?")


def resolve(type_comp_descr, hints=None):
    """``type_comp_descr``: int typeCompDescr from battle results.
    ``hints``: optional dict already carrying name/tier/class (used by tests).
    Returns dict: {name, userName, tier, class, nation}.
    """
    hints = hints or {}
    if type_comp_descr in _cache:
        return dict(_cache[type_comp_descr])

    out = {
        "name": hints.get("name"),
        "userName": hints.get("userName") or hints.get("shortName"),
        "tier": hints.get("tier"),
        "class": hints.get("class"),
        "nation": hints.get("nation"),
    }
    try:
        from items import vehicles as vitems
        vt = vitems.getVehicleType(type_comp_descr)
        out["name"] = vt.name
        out["tier"] = int(vt.level)
        out["nation"] = vt.name.split(":")[0] if ":" in vt.name else out["nation"]
        try:
            out["userName"] = vt.shortUserString or vt.userString
        except Exception:
            pass
        tags = set(getattr(vt, "tags", ()) or ())
        for t in _CLASS_TAGS:
            if t in tags:
                out["class"] = t
                break
    except ImportError:
        pass
    except Exception:
        logs.exception("roster: resolve failed for {0}".format(type_comp_descr))

    if type_comp_descr is not None and out["tier"] is not None:
        _cache[type_comp_descr] = dict(out)
    return out


def tier_histogram(vehicles):
    """``vehicles``: iterable of resolved vehicle dicts. -> {tier(str): count}."""
    hist = {}
    for v in vehicles:
        t = v.get("tier")
        if t:
            hist[str(t)] = hist.get(str(t), 0) + 1
    return hist


def class_histogram(vehicles):
    hist = {}
    for v in vehicles:
        c = v.get("class") or "?"
        hist[c] = hist.get(c, 0) + 1
    return hist
