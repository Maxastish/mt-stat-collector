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
derived/approximated one - but it's only ever available in the garage for
whatever tank is currently selected, never from the battle-results payload
(confirmed absent from two independent real payload dumps this session,
including one embedded in a completed .mtreplay). So capture is entirely
garage-side and only loosely time-correlated with individual battles: we log
a timestamped snapshot per tank whenever it's selected (initial garage entry
or a tech-tree click), and the dashboard brackets a battle's timestamp
between the nearest snapshots before/after it to show a real "было X% ->
стало Y%" delta - not an exact per-battle contribution, but real WG numbers,
not an invented formula.
"""

import os
import time

from statcollector import logs
from statcollector import paths

_installed = False
_last_values = {}
_no_data_logged = set()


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
        from CurrentVehicle import g_currentVehicle
        if not g_currentVehicle.item:
            return
        _capture(g_currentVehicle)
    except Exception:
        logs.exception("moe_snapshot: capture_current failed")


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
        from dossiers2.ui.achievements import ACHIEVEMENT_BLOCK
        name = current_vehicle.item.name
        dossier = current_vehicle.getDossier()
        if dossier is None:
            _log_no_data_once(name, "getDossier() returned None")
            return
        rating = dossier.getRecordValue(ACHIEVEMENT_BLOCK.TOTAL, "damageRating")
        avg_damage = dossier.getRecordValue(ACHIEVEMENT_BLOCK.TOTAL, "movingAvgDamage")
        if not avg_damage:
            # real bug under investigation (2026-09, "мы процент отметки так
            # и не сделали ... там отображаются кол-во звезд"): confirmed
            # from real data that this fires (silently, until now) for every
            # battle on special/event-queue vehicles (Ваффентрагер. Резонанс/
            # Алаид Б) - zero moe_snapshots ever recorded for any of them
            # despite the capture mechanism now reliably working for normal
            # tech-tree tanks (v0.3.38's capture_current_soon() fix). Two
            # real possibilities this can't distinguish without a live log:
            # these vehicles' dossiers genuinely carry no movingAvgDamage
            # (marks-of-excellence may just not be a tracked stat for
            # event-only vehicles), or something about that mode's own
            # vehicle-selection screen means g_currentVehicle never actually
            # resolves to them at all - logging once per tank name either
            # way so the next real python.log from one of these battles
            # settles which.
            _log_no_data_once(name, "movingAvgDamage missing/zero (rating={0!r})".format(rating))
            return
        rating = (rating or 0) / 100.0
        # skip re-logging the exact same reading (idle tech-tree browsing
        # re-selects the same tank without anything actually changing) -
        # only real changes (post-battle recompute) get a new entry.
        last = _last_values.get(name)
        if last == (rating, avg_damage):
            return
        _last_values[name] = (rating, avg_damage)
        _append(name, rating, avg_damage)
    except Exception:
        logs.exception("moe_snapshot: _capture failed")


def _append(tank, damage_rating, moving_avg_damage):
    path = _log_file()
    log = _read_json(path, [])
    log.append({"ts": int(time.time()), "tank": tank,
                "damageRating": damage_rating, "movingAvgDamage": moving_avg_damage})
    if len(log) > 5000:
        log = log[-5000:]
    _write_json(path, log)
    # logs.note()'s formatter stringifies every arg before .format() runs (so
    # a bare non-ASCII value never blows up the call), which means format
    # specs like "{:.2f}" silently no-op - pre-format the floats ourselves.
    logs.note("moe_snapshot: captured {0} = {1}% (movingAvgDamage={2})",
              tank, round(damage_rating, 2), int(moving_avg_damage))


def _log_file():
    return os.path.join(paths.data_dir(), "moe_snapshots.json")


def read_snapshots():
    return _read_json(_log_file(), [])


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
