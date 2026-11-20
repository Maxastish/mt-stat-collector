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


# ---------------------------------------------------------------------------------------------------------------------------------
# Per-mode widgets: the last battles of ONE mode, a short row each, with the data of that mode.

MODE_KEYS = ("random", "comp7", "skirmish", "frontline", "other")
_MODE_BY_TYPE = {u"Случайный бой": "random", u"Натиск": "comp7", u"Вылазка": "skirmish", u"Линия фронта": "frontline"}

# what each mode may show in a row besides the common part (result colour, class, tank, map); the user picks from these on the dashboard
MODE_FIELDS = {
    "random": ("damage", "mark"),
    "comp7": ("points",),
    "skirmish": ("elo",),
    "frontline": ("silver",),
    "other": (),
}
DEFAULT_FIELDS = {"random": ("damage", "mark"), "comp7": ("points",), "skirmish": ("elo",), "frontline": ("silver",), "other": ()}
FIELD_TITLES = {"damage": u"Урон", "mark": u"Отметка", "points": u"Очки", "elo": u"Эло клана", "silver": u"Серебро"}


def mode_of(entry):
    """'random' / 'comp7' / 'skirmish' / 'frontline' / 'other' for an index entry (by the mode of the battle, the type name as a fallback)."""
    if entry.get("mode") == "assault2":
        return "skirmish"
    return _MODE_BY_TYPE.get(entry.get("battleType"), "other")


def _fmt_int(v):
    return u"{0:,}".format(int(round(v))).replace(u",", u" ")


def _signed(v, digits=0):
    if v is None:
        return u""
    s = (u"{0:." + str(digits) + u"f}").format(abs(v))
    return (u"+" if v > 0 else (u"\u2212" if v < 0 else u"")) + s


def _field(name, e, nxt, clans):
    """(title, text) of one mode field of a battle, or None when there is nothing to show. nxt = the next battle of the same tank (for the mark)."""
    if name == "damage":
        v = e.get("dmg")
        return (FIELD_TITLES[name], _fmt_int(v)) if isinstance(v, (int, float)) else None
    if name == "mark":
        before = (e.get("markBefore") or {}).get("pct")
        after = ((nxt or {}).get("markBefore") or {}).get("pct")
        if not isinstance(before, (int, float)):
            return None
        if isinstance(after, (int, float)):
            return (FIELD_TITLES[name], u"{0:.1f} {1}".format(after, _signed(after - before, 1)))
        return (FIELD_TITLES[name], u"{0:.1f}".format(before))
    if name == "points":
        v = e.get("pts")
        return (FIELD_TITLES[name], _signed(v)) if isinstance(v, (int, float)) else None
    if name == "elo":
        tags = (e.get("sk") or {}).get("c") or []
        c = (clans or {}).get(tags[0]) if tags else None
        v = (c or {}).get("esh10")
        return (FIELD_TITLES[name], _fmt_int(v)) if isinstance(v, (int, float)) else None
    if name == "silver":
        v = e.get("credits")
        return (FIELD_TITLES[name], _fmt_int(v)) if isinstance(v, (int, float)) else None
    return None


def last_battles(index, acc, mode, n=5, fields=None, clans=None):
    """The last `n` battles of one mode of an account, newest first: [{"id", "result", "class", "tank", "map", "ts", "extra": [(title, text)]}].
    `fields` = the mode fields to show (default DEFAULT_FIELDS[mode]); unknown names are ignored. `clans` = {tag: {"esh10": ...}} for the Elo."""
    mine = [e for e in (index or []) if str(e.get("acc")) == str(acc) and e.get("ts") and mode_of(e) == mode]
    mine.sort(key=lambda x: x["ts"], reverse=True)
    want = [f for f in (fields if fields is not None else DEFAULT_FIELDS.get(mode, ())) if f in MODE_FIELDS.get(mode, ())]
    rows = []
    for e in mine[:max(0, int(n))]:
        nxt = None
        if "mark" in want:      # the next battle of the same tank carries the mark after this one
            later = [x for x in mine if x["ts"] > e["ts"] and x.get("tank") == e.get("tank")]
            nxt = min(later, key=lambda x: x["ts"]) if later else None
        extra = []
        for f in want:
            r = _field(f, e, nxt, clans)
            if r:
                extra.append(r)
        rows.append({"id": e.get("id"), "result": e.get("result"), "class": e.get("class"),
                     "tank": e.get("tankName") or e.get("tank"), "map": e.get("mapName") or e.get("map"), "ts": e["ts"], "extra": extra})
    return rows
