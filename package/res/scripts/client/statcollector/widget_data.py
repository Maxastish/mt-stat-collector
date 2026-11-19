# -*- coding: utf-8 -*-
"""The numbers of the hangar widget: what the small clickable block in the hangar shows.

A pure function of the index of one account, so it can be tested without the game. The widget shows:
  - today: the battles of the current calendar day (local time), their wins, win rate and average damage;
  - last: the last battle in one line (map, tank, result, damage, time);
  - recorded: how many battles the mod has recorded for the account (the "the mod works" line).
"""

import time


def _day_start(now):
    t = time.localtime(now)
    return time.mktime((t.tm_year, t.tm_mon, t.tm_mday, 0, 0, 0, 0, 0, -1))


def build(index, acc, now=None):
    now = now if now is not None else time.time()
    mine = [e for e in (index or []) if str(e.get("acc")) == str(acc) and e.get("ts")]
    start = _day_start(now)
    today = [e for e in mine if e["ts"] >= start]
    decided = [e for e in today if e.get("result") in ("win", "lose", "draw")]
    wins = sum(1 for e in decided if e.get("result") == "win")
    dmg = [e.get("dmg") for e in today if isinstance(e.get("dmg"), (int, float)) and not e.get("partial")]
    out = {
        "recorded": len(mine),
        "today": {
            "battles": len(today),
            "wins": wins,
            "winRate": (100.0 * wins / len(decided)) if decided else None,
            "avgDamage": (sum(dmg) / float(len(dmg))) if dmg else None,
        },
        "last": None,
    }
    if mine:
        e = max(mine, key=lambda x: x["ts"])
        out["last"] = {"map": e.get("mapName") or e.get("map"), "tank": e.get("tankName") or e.get("tank"), "result": e.get("result"),
                       "damage": e.get("dmg"), "ts": e.get("ts"), "type": e.get("battleType")}
    return out


def battles_word(n):
    """1 бой, 2 боя, 5 боёв, 11 боёв, 21 бой."""
    n = abs(int(n))
    if 11 <= n % 100 <= 14:
        return u"боёв"
    return {1: u"бой", 2: u"боя", 3: u"боя", 4: u"боя"}.get(n % 10, u"боёв")


def lines(data):
    """The widget text in short lines (Russian), from build(): [(label, value)]."""
    t = data.get("today") or {}
    rows = []
    if t.get("battles"):
        rows.append((u"Сегодня", u"{0} {1}, {2:.0f} % побед".format(t["battles"], battles_word(t["battles"]), t["winRate"]) if t.get("winRate") is not None
                     else u"{0} {1}".format(t["battles"], battles_word(t["battles"]))))
        if t.get("avgDamage") is not None:
            rows.append((u"Средний урон", u"{0:,}".format(int(round(t["avgDamage"]))).replace(u",", u" ")))
    else:
        rows.append((u"Сегодня", u"боёв нет"))
    last = data.get("last")
    if last:
        res = {"win": u"победа", "lose": u"поражение", "draw": u"ничья"}.get(last.get("result"), u"")
        rows.append((u"Последний бой", u"{0}, {1}, {2}".format(last.get("map") or u"?", last.get("tank") or u"?", res).rstrip(u", ")))
    rows.append((u"Записано", u"{0} {1}".format(data.get("recorded", 0), battles_word(data.get("recorded", 0)))))
    return rows
