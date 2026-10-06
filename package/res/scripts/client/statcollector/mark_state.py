# -*- coding: utf-8 -*-
"""The tank's gun-mark state at the moment a battle STARTS ("markBefore" in the battle record).

Why: the dashboard used to take the "before" side of a battle's mark / damage-rating percent from the last indexed
battle on the same tank (or from garage snapshots) - so the first battle ever saved on a tank had no baseline. Read
once when the battle loads (before the battle's own result can touch the dossier) it is exact and always there.

Everything here runs in the game's main thread at battle start: it is pure reads of already-cached client data, every
step is wrapped on its own (one failing source never costs the others) and nothing here may raise or block. Sources,
all of them used elsewhere in the client / this mod:

* dossier  - ``itemsCache.items.getVehicleDossier(intCD)`` (the call CurrentVehicle.getDossier() makes; moe_snapshot.py
  uses it for the percent): ``getRecordValue(ACHIEVEMENT_BLOCK.TOTAL, "damageRating")`` (hundredths of a percent, only
  meaningful while ``movingAvgDamage`` is non-zero - WG computes it for random battles only), ``"marksOnGun"`` (0-3).
* style    - the installed style of that tank: ``itemsCache.items.getItemByCD(intCD)`` is the Vehicle gui item;
  ``Vehicle.getOutfitComponent(season).styleId`` (wotstat/wot-src, gui/shared/gui_items/Vehicle.py:
  ``_outfitComponents`` per season, built from the inventory's outfit data; ``styleId`` 0 = no style installed).
  Needed for the style's own gun-mark art (game_icons "insignia").
* snapshot - moe_snapshot's last garage reading of that tank in this session, only when the dossier gave no percent.

Result: ``{"marks": 0-3 | None, "pct": float | None, "avg": float | None, "style": int | None, "src": "dossier" |
"snapshot", "at": unix time}`` or None when nothing at all could be read. ``style`` 0 = known to have none, missing /
None = unknown.
"""

import time

from statcollector import logs

_FALLBACK_SEASONS = (1, 2, 4)      # SeasonType SUMMER / WINTER / DESERT


def read_dossier(items_cache, tcd):
    """(marks, pct, avg) from the vehicle dossier; each None when unreadable."""
    marks = pct = avg = None
    try:
        dossier = items_cache.items.getVehicleDossier(tcd)
    except Exception:
        dossier = None
    if dossier is None:
        return marks, pct, avg
    try:
        from dossiers2.ui.achievements import ACHIEVEMENT_BLOCK
        block = ACHIEVEMENT_BLOCK.TOTAL
    except Exception:
        return marks, pct, avg
    try:
        v = dossier.getRecordValue(block, "marksOnGun")
        if v is not None and 0 <= int(v) <= 3:
            marks = int(v)
    except Exception:
        pass
    try:
        avg = dossier.getRecordValue(block, "movingAvgDamage")
        rating = dossier.getRecordValue(block, "damageRating")
        if avg and rating is not None:
            pct = round(float(rating) / 100.0, 2)
        else:
            pct = None          # no MoE data for this tank / mode (same rule as moe_snapshot)
        avg = float(avg) if avg else None
    except Exception:
        pct = avg = None
    return marks, pct, avg


def _int_style(v):
    try:
        v = int(v)
    except Exception:
        return None
    return v if v >= 0 else None


def read_style(items_cache, tcd):
    """Installed style id of the tank (int, 0 = none installed), None when unknown."""
    try:
        veh = items_cache.items.getItemByCD(tcd)
    except Exception:
        veh = None
    if veh is None:
        return None
    seasons = _FALLBACK_SEASONS
    try:
        from items.components.c11n_constants import SeasonType
        seasons = tuple(SeasonType.SEASONS) or _FALLBACK_SEASONS
    except Exception:
        pass
    known = False
    for season in seasons:
        sid = None
        try:
            sid = _int_style(veh.getOutfitComponent(season).styleId)
        except Exception:
            try:
                sid = _int_style(veh.getOutfit(season).id)
            except Exception:
                sid = None
        if sid:
            return sid
        if sid is not None:
            known = True
    return 0 if known else None


def read_before(tcd, tank_name=None, items_cache=None):
    """The markBefore dict for the tank ``tcd`` (intCD) about to play, or None. Never raises."""
    try:
        if not tcd:
            return None
        if items_cache is None:
            from helpers import dependency
            from skeletons.gui.shared import IItemsCache
            items_cache = dependency.instance(IItemsCache)
        marks, pct, avg = read_dossier(items_cache, tcd)
        style = read_style(items_cache, tcd)
        src = "dossier"
        if pct is None:
            snap = _snapshot(tank_name or _name_of(tcd))
            if snap is not None:
                pct, avg, src = snap[0], snap[1], "snapshot"
        if marks is None and pct is None and style is None:
            return None
        return {"marks": marks, "pct": pct, "avg": avg, "style": style, "src": src, "at": int(time.time())}
    except Exception:
        logs.exception("mark_state: read_before failed")
        return None


def _name_of(tcd):
    try:
        from statcollector import roster
        return roster.resolve(tcd).get("name")
    except Exception:
        return None


def _snapshot(name):
    """(pct, avg) of moe_snapshot's last garage reading of this tank in this session, or None."""
    try:
        if not name:
            return None
        from statcollector import moe_snapshot
        moe_snapshot._same_account()                   # readings of another account are forgotten
        got = moe_snapshot._last_values.get(name)      # {tank name: (damageRating %, movingAvgDamage)}
        if got and got[0] is not None:
            return float(got[0]), float(got[1]) if got[1] else None
    except Exception:
        pass
    return None
