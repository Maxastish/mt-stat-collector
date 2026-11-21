# -*- coding: utf-8 -*-
"""Marks-of-excellence (отметка на орудии) real percentage, captured from the
vehicle's own dossier in the garage. Confirmed real, end to end, against the
actual decompiled client source (github.com/izeberg/wot-src, EU branch) -
not just a third-party mod's usage of it:

    g_currentVehicle.getDossier().getRecordValue(ACHIEVEMENT_BLOCK.TOTAL, "damageRating")
    g_currentVehicle.getDossier().getRecordValue(ACHIEVEMENT_BLOCK.TOTAL, "movingAvgDamage")

- ACHIEVEMENT_BLOCK.TOTAL = 'achievements' (dossiers2/ui/achievements.py)
- CurrentVehicle.py: getDossier() = self.itemsCache.items.getVehicleDossier(
  self.item.intCD) - so this *is* the sanctioned way to reach a vehicle's
  dossier, not a workaround.
- _Dossier.getRecordValue(block, key) is a plain self._dossier[block][key]
  lookup (gui/shared/gui_items/dossier/__init__.py); 'movingAvgDamage'
  appears throughout dossiers2/custom/ (records.py, updaters.py,
  battle_results_processors.py) as a real record key.
- g_currentVehicle.onChanged is the officially documented event for
  "player selected a different tank in the hangar" (wgmods.dev's own
  Reading Game Data guide uses exactly this, with a worked example) - used
  here instead of the lower-level ServicesLocator.hangarSpace.
  onVehicleChangeStarted an earlier version of this file used (also real,
  just not the documented/recommended one).

This is a real WG-computed percentage (already divided by 100 below), not a
derived/approximated one - but it's only ever available in the garage,
never from the battle-results payload (confirmed absent from two
independent real payload dumps this session, including one embedded in a
completed .mtreplay). So capture is entirely garage-side and only loosely
time-correlated with individual battles: we log a timestamped snapshot per
tank, and the dashboard brackets a battle's timestamp between the nearest
snapshots before/after it to show a real "было X% -> стало Y%" delta - not
an exact per-battle contribution, but real WG numbers, not an invented
formula.

Two independent capture paths feed the same log:

1. capture_current() / capture_current_soon() - follows whatever tank is
   *currently selected* in the garage (g_currentVehicle), triggered by
   tech-tree clicks and by onAccountShowGUI. Cheap, and captures organic
   browsing of tanks that weren't just played.
2. capture_tank_soon(tcd) - targets one *specific* tank by its
   typeCompDescr, independent of garage selection. Added 2026-09-30 after
   confirming the real remaining gap in path 1 alone: g_currentVehicle
   only reflects whatever the user last clicked, so a battle played in
   tank A while tank B happens to still be selected when the garage
   reopens (the common case - no tech-tree click happened) never gets a
   fresh capture for A at all, even though A's dossier *did* just update.
   This is the root cause behind "moe_snapshot rarely captures" surviving
   the v0.3.48 retry-timing fix (that fix only made path 1 retry sooner,
   not target the right tank). Found while reviewing
   github.com/wotstat/wotstat-analytics's moeLogger.py: itemsCache.items.
   getVehicleDossier(tcd) - the exact same call CurrentVehicle.getDossier()
   makes internally, per the CurrentVehicle.py source cited above - takes
   an arbitrary compact descriptor, not just the selected one, so the tank
   that was actually just played can be read directly. main.py remembers
   the played tank's typeCompDescr from the battle record and fires this
   on the next garage visit (see main._pending_moe_tcd), mirroring the
   existing _pending_replay_arena_id pattern.
"""

import os
import time

from statcollector import logs
from statcollector import paths

_installed = False
_last_values = {}      # tank name -> (damageRating %, movingAvgDamage) of the account logged in (see _same_account)
_last_acc = [None]
_no_data_logged = set()
KEEP_PER_ACCOUNT = 5000


def _same_account():
    """The id of the logged-in account; forgets the remembered readings when it changed (a tank's mark belongs to
    the account's dossier - the same tank on another account is a different reading)."""
    try:
        from statcollector import accounts
        acc = accounts.current_id()
    except Exception:
        acc = None
    if acc != _last_acc[0]:
        _last_acc[0] = acc
        _last_values.clear()
    return acc


def _log_no_data_once(tank, reason):
    if tank in _no_data_logged:
        return
    _no_data_logged.add(tank)
    logs.note("moe_snapshot: no marks-of-excellence data for {0} ({1}) - "
              "no % available for this tank, dashboard will fall back to stars",
              tank, reason)


def install():
    global _installed
    if _installed:
        return
    try:
        from CurrentVehicle import g_currentVehicle
        g_currentVehicle.onChanged += _on_vehicle_changed
        _installed = True
        logs.note("moe_snapshot: installed")
    except Exception:
        logs.exception("moe_snapshot: install failed")


def remove():
    global _installed
    if not _installed:
        return
    try:
        from CurrentVehicle import g_currentVehicle
        g_currentVehicle.onChanged -= _on_vehicle_changed
    except Exception:
        pass
    _installed = False


def _on_vehicle_changed(*args):
    capture_current()


def capture_current():
    """Best-effort: snapshot whatever tank is currently selected in the
    garage. Safe to call speculatively (e.g. right after returning to the
    garage post-battle) - does nothing if there's no vehicle selected yet."""
    try:
        sweep_garage()
    except Exception:
        pass
    try:
        from CurrentVehicle import g_currentVehicle
        if not g_currentVehicle.item:
            return
        _capture(g_currentVehicle)
    except Exception:
        logs.exception("moe_snapshot: capture_current failed")


def _collecting():
    from statcollector import collect
    return collect.enabled("moe")


def capture_current_soon():
    """Real bug (2026-09, "отметка отображается не в процентах"): called
    from onAccountShowGUI, capture_current() almost never actually captured
    anything on an ordinary post-battle return to the garage - confirmed
    from a real moe_snapshots.json: only 3 entries total across 124 saved
    battles, and every one of those 3 lines up with a genuine manual
    tech-tree click (which fires g_currentVehicle.onChanged directly, not
    this path) rather than a battle just played. Root cause: right as
    onAccountShowGUI fires, g_currentVehicle.item is still very often not
    populated yet (the dossier/inventory sync that fills it in hasn't
    caught up), so capture_current()'s "nothing selected yet" guard bails
    out - and nothing ever retries it, since onChanged only fires on an
    actual vehicle *change*, not once the already-selected vehicle's data
    finally loads. Same class of "too early" bug as battle_capture.
    _capture_spawn(), fixed there with the same medicine: try immediately in
    case it already works, then let BigWorld.callback give the client a
    couple of seconds to finish loading before trying again."""
    capture_current()
    try:
        import BigWorld
        BigWorld.callback(2.0, capture_current)
        BigWorld.callback(5.0, capture_current)
    except Exception:
        logs.exception("moe_snapshot: capture_current_soon could not schedule a retry")


def _capture(current_vehicle):
    try:
        name = current_vehicle.item.name
        dossier = current_vehicle.getDossier()
        if dossier is None:
            _log_no_data_once(name, "getDossier() returned None")
            return
        _capture_from_dossier(name, dossier)
    except Exception:
        logs.exception("moe_snapshot: _capture failed")


def capture_tank_soon(tcd):
    """Snapshot one specific tank's dossier by its typeCompDescr, regardless
    of what's currently selected in the garage - see the module docstring
    for why this exists alongside capture_current_soon(). Same immediate-
    plus-retry timing as capture_current_soon(), for the same reason (the
    dossier's post-battle recompute isn't necessarily synced to the client
    the instant the garage reopens)."""
    if not tcd:
        return
    _capture_tank(tcd)
    try:
        import BigWorld
        BigWorld.callback(2.0, lambda: _capture_tank(tcd))
        BigWorld.callback(5.0, lambda: _capture_tank(tcd))
    except Exception:
        logs.exception("moe_snapshot: capture_tank_soon could not schedule a retry")


def _capture_tank(tcd):
    try:
        from helpers import dependency
        from skeletons.gui.shared import IItemsCache
        from statcollector import roster
        items_cache = dependency.instance(IItemsCache)
        dossier = items_cache.items.getVehicleDossier(tcd)
        name = roster.resolve(tcd).get("name") or str(tcd)
        if dossier is None:
            _log_no_data_once(name, "getVehicleDossier() returned None")
            return
        _capture_from_dossier(name, dossier)
    except Exception:
        logs.exception("moe_snapshot: _capture_tank failed")


def _stats_file():
    return os.path.join(paths.data_dir(), "tank_stats.json")


def account_stats_of(dossier):
    """(battles, damage dealt) of a vehicle's RANDOM battles over the whole life of the account, from its dossier (the garage's own numbers,
    the Lesta API does not give them per tank any more). (None, None) when the dossier does not say."""
    try:
        rs = dossier.getRandomStats()
        b = int(rs.getBattlesCount())
        d = int(rs.getDamageDealt())
        if b < 0 or d < 0:
            return None, None
        return b, d
    except Exception:
        return None, None


def remember_account_stats(name, dossier, acc=None):
    """Task 14: keep the account-wide battles and damage of this tank (data/tank_stats.json: {acc: {tank: {"b", "d", "ts"}}}), the dashboard shows
    the average damage of the tank next to a battle. Only a changed reading is written."""
    b, d = account_stats_of(dossier)
    if b is None or not b:
        return False
    try:
        from statcollector import accounts
        owner = accounts.norm(acc or _same_account()) or accounts.default_id() or ""
    except Exception:
        owner = ""
    path = _stats_file()
    data = _read_json(path, {})
    if not isinstance(data, dict):
        data = {}
    mine = data.setdefault(owner, {})
    old = mine.get(name)
    if old and old.get("b") == b and old.get("d") == d:
        return False
    mine[name] = {"b": b, "d": d, "ts": int(time.time())}
    _write_json(path, data)
    return True


def read_account_stats(acc=None):
    """{tank: {"b", "d", "ts"}} of one account (the default one when acc is None)."""
    data = _read_json(_stats_file(), {})
    if not isinstance(data, dict):
        return {}
    try:
        from statcollector import accounts
        owner = accounts.norm(acc) or accounts.default_id() or ""
    except Exception:
        owner = acc or ""
    return data.get(owner) or {}


def read_all_account_stats():
    data = _read_json(_stats_file(), {})
    return data if isinstance(data, dict) else {}


_swept = [False]


def sweep_garage():
    """Once per session: the account-wide numbers of every tank in the garage (a cheap loop over the dossiers)."""
    if _swept[0] or not _collecting():
        return
    _swept[0] = True
    try:
        from helpers import dependency
        from skeletons.gui.shared import IItemsCache
        from gui.shared.utils.requesters import REQ_CRITERIA
        from statcollector import roster
        items_cache = dependency.instance(IItemsCache)
        n = 0
        for v in items_cache.items.getVehicles(REQ_CRITERIA.INVENTORY).values():
            try:
                dossier = items_cache.items.getVehicleDossier(v.intCD)
                name = roster.resolve(v.intCD).get("name") or str(v.intCD)
                if dossier is not None and remember_account_stats(name, dossier):
                    n += 1
            except Exception:
                continue
        logs.note("moe_snapshot: account-wide stats of {0} tank(s) read from the garage", n)
    except Exception:
        logs.exception("moe_snapshot: sweep_garage failed")


def _capture_from_dossier(name, dossier):
    if not _collecting():
        return
    try:
        remember_account_stats(name, dossier)
        sweep_garage()          # once per session: the account-wide numbers of the other tanks too (capture_current is not the only way in)
    except Exception:
        logs.exception("moe_snapshot: remember_account_stats failed")
    from dossiers2.ui.achievements import ACHIEVEMENT_BLOCK
    rating = dossier.getRecordValue(ACHIEVEMENT_BLOCK.TOTAL, "damageRating")
    avg_damage = dossier.getRecordValue(ACHIEVEMENT_BLOCK.TOTAL, "movingAvgDamage")
    if not avg_damage:
        # confirmed (2026-09, user): WG only computes marks-of-excellence
        # for random battles - event/special queue vehicles (Ваффентрагер.
        # Резонанс, Алаид Б, ...) never get a movingAvgDamage record at
        # all, so this isn't a bug to chase further, just a real WG
        # limitation. Kept the one-log-per-tank note (rather than
        # removing it) since it's cheap and still useful if a genuinely
        # unexpected tank ever hits this path.
        _log_no_data_once(name, "movingAvgDamage missing/zero (rating={0!r})".format(rating))
        return
    rating = (rating or 0) / 100.0
    # skip re-logging the exact same reading (idle tech-tree browsing
    # re-selects the same tank without anything actually changing) - only
    # real changes (post-battle recompute) get a new entry.
    acc = _same_account()
    last = _last_values.get(name)
    if last == (rating, avg_damage):
        return
    _last_values[name] = (rating, avg_damage)
    _append(name, rating, avg_damage, acc)


def _append(tank, damage_rating, moving_avg_damage, acc=None):
    """One reading of one tank's mark, labelled with the account it was read for (``acc``: the one logged in now).
    Read at capture time on purpose - the garage's login can change between a battle and the next garage visit."""
    path = _log_file()
    log = _read_json(path, [])
    row = {"ts": int(time.time()), "tank": tank,
           "damageRating": damage_rating, "movingAvgDamage": moving_avg_damage}
    try:
        from statcollector import accounts
        owner = accounts.norm(acc) or accounts.default_id()
        if owner:
            row["acc"] = owner
    except Exception:
        pass
    log.append(row)
    if len(log) > KEEP_PER_ACCOUNT:
        log = _trim(log)
    _write_json(path, log)
    # logs.note()'s formatter stringifies every arg before .format() runs (so
    # a bare non-ASCII value never blows up the call), which means format
    # specs like "{:.2f}" silently no-op - pre-format the floats ourselves.
    logs.note("moe_snapshot: captured {0} = {1}% (movingAvgDamage={2})",
              tank, round(damage_rating, 2), int(moving_avg_damage))


def _log_file():
    return os.path.join(paths.data_dir(), "moe_snapshots.json")


def _trim(log):
    """Keep the newest KEEP_PER_ACCOUNT rows of EACH account (a busy account must not evict another's history)."""
    seen = {}
    out = []
    for row in reversed(log):
        k = row.get("acc")
        seen[k] = seen.get(k, 0) + 1
        if seen[k] <= KEEP_PER_ACCOUNT:
            out.append(row)
    out.reverse()
    return out


def read_snapshots(acc=None):
    """Every reading (rows carry ``acc``), or only those of one account when ``acc`` is given."""
    log = _read_json(_log_file(), [])
    if acc is None:
        return log
    return [r for r in log if str(r.get("acc")) == str(acc)]


def _read_json(path, default):
    import json
    try:
        if os.path.isfile(path):
            with open(path, "rb") as fh:
                return json.loads(fh.read().decode("utf-8"))
    except Exception:
        logs.exception("moe_snapshot: could not read {0}", path)
    return default


def _write_json(path, obj):
    import json
    tmp = path + ".tmp"
    try:
        blob = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
        with open(tmp, "wb") as fh:
            fh.write(blob.encode("utf-8"))
        if os.path.isfile(path):
            os.remove(path)
        os.rename(tmp, path)
    except Exception:
        logs.exception("moe_snapshot: could not write {0}", path)
        try:
            if os.path.isfile(tmp):
                os.remove(tmp)
        except Exception:
            pass
