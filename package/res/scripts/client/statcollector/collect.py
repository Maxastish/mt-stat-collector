# -*- coding: utf-8 -*-
"""What the mod collects: the switchable items of docs/DATA_CATALOG.md.

The dashboard page decides (settings section "Что собирать"): it keeps the items that the dashboards in use need, plus the ones the user
ticked by hand, minus the ones switched off, and writes the result as a JSON list of item ids into the page's store (``ui_prefs.json``,
key ``sc_collect_eff``). This module reads it. Nothing written yet (the first start after an update) = everything is collected, as before.

``config.json`` keeps its old switches (``capture_damage_events`` ...): an item whose old switch is False is off whatever the page says.
The items of section 1 of the catalog (the results of the battle) are not here: they are always collected.
"""

import json

from statcollector import config
from statcollector import logs
from statcollector import ui_prefs

PREF_KEY = "sc_collect_eff"
KNOWN_KEY = "sc_collect_known"       # every item id the page's catalog knows (written with the list above)
# items added after the page began to write KNOWN_KEY: an older page has no such list, so an item missing from its answer is "unknown", not
# "switched off" - these stay on until a page that knows them decides (the first start after an update must not lose them)
_NEW_ITEMS = ("clan_elo", "sprint_fame", "sprint_notices")

# item id -> the config.json switch that turns it off for good (None = no switch of its own)
ITEMS = {
    # during the battle (battle_capture.py / capture_extras.py)
    "route": None,
    "ally_routes": None,
    "enemy_spots": "use_arena_positions",
    "kills": None,
    "shots": None,
    "observed": None,
    "dmg_events": "capture_damage_events",
    "hp_series": "capture_hp_series",
    "shells": "capture_shells",
    "equipment": "capture_equipment",
    "perf_5s": "capture_ping_fps",
    "perf_1s": "capture_ping_fps",
    "team_cmds": "capture_commands",
    # between battles / reference data
    "players_seen": None,
    "heatmaps": None,
    "kttc_stats": "kttc_enabled",
    "clan_elo": "clan_elo_enabled",
    "sprint_fame": "sprint_fame_enabled",
    "sprint_notices": "sprint_notices_enabled",
    "snapshots": "snapshot_daily",
    "moe": None,
    "missions": "missions_export",
}
# the items that are decided once per battle (the snapshot goes into the capture)
IN_BATTLE = ("route", "ally_routes", "enemy_spots", "kills", "shots", "observed", "dmg_events", "hp_series", "shells", "equipment",
             "perf_5s", "perf_1s", "team_cmds")


def effective_ids():
    """The set of item ids the page asked for, or None when it has not written anything (collect everything)."""
    try:
        raw = ui_prefs.get_value(PREF_KEY)
        if raw is None:
            return None
        data = json.loads(raw)
        if isinstance(data, list):
            return set(x for x in data if isinstance(x, type(u"")) or isinstance(x, str))
    except Exception:
        logs.exception("collect: could not read {0}", PREF_KEY)
    return None


def known_ids():
    """The item ids the page's catalog knows, or None (an older page wrote no such list)."""
    try:
        raw = ui_prefs.get_value(KNOWN_KEY)
        if raw is None:
            return None
        data = json.loads(raw)
        if isinstance(data, list):
            return set(x for x in data if isinstance(x, type(u"")) or isinstance(x, str))
    except Exception:
        logs.exception("collect: could not read {0}", KNOWN_KEY)
    return None


def enabled(item, ids="unset"):
    """Is this item collected now? ``ids`` = a set read before (a battle asks once for all of its items)."""
    if item not in ITEMS:
        return True
    key = ITEMS[item]
    if key is not None and not config.get(key, True):
        return False
    if ids == "unset":
        ids = effective_ids()
    if ids is None or item in ids:
        return True
    known = known_ids()
    if known is not None:
        return item not in known       # a page that knows the item has switched it off; one that does not know it has not decided yet
    return item in _NEW_ITEMS


def battle_snapshot():
    """{item: bool} for the items decided once per battle; ``enable_battle_tracking`` False turns all of them off."""
    ids = effective_ids()
    master = bool(config.get("enable_battle_tracking", True))
    out = {}
    for item in IN_BATTLE:
        out[item] = master and enabled(item, ids)
    if not config.get("capture_extras", True):
        for item in ("dmg_events", "hp_series", "shells", "equipment", "perf_5s", "perf_1s", "team_cmds"):
            out[item] = False
    return out
