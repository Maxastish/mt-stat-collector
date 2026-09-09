# -*- coding: utf-8 -*-
"""WN8 calculation.

Uses the XVM ``expected tank values`` table (``wn8exp.json``):

    {"header": {...},
     "data": [{"IDNum": 1, "expDamage": 250.0, "expDef": 0.7,
               "expFrag": 0.55, "expSpot": 0.75, "expWinRate": 48.0}, ...]}

Formula: the community-standard WN8 (https://wotwn8.com / wnefficiency.net).
"""

import json

from statcollector import logs


class ExpectedValues(object):

    def __init__(self, mapping=None, header=None):
        self._m = mapping or {}
        self.header = header or {}

    @property
    def count(self):
        return len(self._m)

    def get(self, tank_id):
        return self._m.get(int(tank_id)) if tank_id is not None else None

    def has(self, tank_id):
        return self.get(tank_id) is not None

    @classmethod
    def from_bytes(cls, blob):
        if not blob:
            return cls()
        try:
            if isinstance(blob, bytes):
                blob = blob.decode("utf-8")
            doc = json.loads(blob)
        except Exception:
            logs.exception("wn8: could not parse expected values")
            return cls()
        rows = doc.get("data") if isinstance(doc, dict) else doc
        mapping = {}
        for row in rows or []:
            try:
                tid = int(row.get("IDNum", row.get("tank_id")))
            except Exception:
                continue
            mapping[tid] = {
                "damage": float(row.get("expDamage", 0.0)),
                "def": float(row.get("expDef", 0.0)),
                "frag": float(row.get("expFrag", 0.0)),
                "spot": float(row.get("expSpot", 0.0)),
                "win": float(row.get("expWinRate", 0.0)),
            }
        header = doc.get("header", {}) if isinstance(doc, dict) else {}
        logs.note("wn8: loaded {0} expected-value rows".format(len(mapping)))
        return cls(mapping, header)


def _finalize(r_dmg, r_spot, r_frag, r_def, r_win):
    r_win_c = max(0.0, (r_win - 0.71) / (1.0 - 0.71))
    r_dmg_c = max(0.0, (r_dmg - 0.22) / (1.0 - 0.22))
    r_frag_c = max(0.0, min(r_dmg_c + 0.2, (r_frag - 0.12) / (1.0 - 0.12)))
    r_spot_c = max(0.0, min(r_dmg_c + 0.1, (r_spot - 0.38) / (1.0 - 0.38)))
    r_def_c = max(0.0, min(r_dmg_c + 0.1, (r_def - 0.10) / (1.0 - 0.10)))
    return (980.0 * r_dmg_c
            + 210.0 * r_dmg_c * r_frag_c
            + 155.0 * r_frag_c * r_spot_c
            + 75.0 * r_def_c * r_spot_c
            + 145.0 * min(1.8, r_win_c))


def wn8_from_totals(tank_totals, expected):
    """``tank_totals``: iterable of dicts with keys
    tank_id, battles, damage, frags, spotted, def_points, wins.

    Only tanks present in the expected table contribute. Returns
    ``(wn8, covered_battles)`` or ``(None, 0)`` when nothing is covered.
    """
    exp_dmg = exp_spot = exp_frag = exp_def = exp_win = 0.0
    act_dmg = act_spot = act_frag = act_def = act_win = 0.0
    covered = 0
    for t in tank_totals:
        b = _num(t.get("battles"))
        if b <= 0:
            continue
        ev = expected.get(t.get("tank_id"))
        if not ev:
            continue
        covered += int(b)
        exp_dmg += b * ev["damage"]
        exp_spot += b * ev["spot"]
        exp_frag += b * ev["frag"]
        exp_def += b * ev["def"]
        exp_win += b * (ev["win"] / 100.0)
        act_dmg += _num(t.get("damage"))
        act_spot += _num(t.get("spotted"))
        act_frag += _num(t.get("frags"))
        act_def += _num(t.get("def_points"))
        act_win += _num(t.get("wins"))
    if covered == 0 or exp_dmg <= 0:
        return (None, 0)
    wn8 = _finalize(
        _ratio(act_dmg, exp_dmg),
        _ratio(act_spot, exp_spot),
        _ratio(act_frag, exp_frag),
        _ratio(act_def, exp_def),
        _ratio(act_win, exp_win),
    )
    return (round(wn8, 1), covered)


def wn8_single_battle(tank_id, damage, frags, spotted, def_points, win, expected):
    val, _ = wn8_from_totals([{
        "tank_id": tank_id,
        "battles": 1,
        "damage": _num(damage),
        "frags": _num(frags),
        "spotted": _num(spotted),
        "def_points": _num(def_points),
        "wins": 1 if win else 0,
    }], expected)
    return val


def _ratio(actual, expected):
    return (actual / expected) if expected > 0 else 0.0


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0
