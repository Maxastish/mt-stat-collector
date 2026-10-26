# -*- coding: utf-8 -*-
"""Is the pool of maps different on different servers and at different times of day?

Reads the battle index of the mod (data/index.json) and, for the random battles only, compares the share of every map
between the groups (server, time of day, week) with a chi-square test of homogeneity. A group with few battles is shown but
not judged. Standard library only.

    python tools/map_pool_check.py [path to index.json] [--type "Случайный бой"]
"""
from __future__ import print_function
import io, json, math, os, sys, time, collections

DEFAULT = "D:/games/Tanki/mods/configs/statcollector/data/index.json"
MIN_GROUP = 40       # fewer battles in a group: listed, not judged


def chi2_stat(table, names, tot, n_all):
    """chi-square statistic of a table {group: Counter(map -> n)} against the shares of the whole."""
    chi = 0.0
    for g in names:
        n_g = float(sum(table[g].values()))
        for m, t in tot.items():
            e = t * n_g / n_all
            chi += (table[g].get(m, 0) - e) ** 2 / e
    return chi


def homogeneity(groups, rounds=2000):
    """groups: {name: Counter(map -> n)}. A permutation test (the maps are many and the battles few, so the usual
    chi-square table is useless: expected counts per map are below 5): the group labels are shuffled and the chi-square
    statistic of the real table is compared with the shuffled ones. Returns (chi2, rounds, p) or None."""
    import random
    names = [g for g in groups if sum(groups[g].values()) >= MIN_GROUP]
    if len(names) < 2:
        return None
    pairs = []
    for g in names:
        for m, n in groups[g].items():
            pairs.extend([(g, m)] * n)
    tot = collections.Counter(m for _, m in pairs)
    n_all = float(len(pairs))
    sizes = dict((g, sum(groups[g].values())) for g in names)
    obs = chi2_stat(groups, names, tot, n_all)
    rnd = random.Random(20261026)
    labels = [g for g, _ in pairs]
    maps = [m for _, m in pairs]
    more = 0
    for _ in range(rounds):
        rnd.shuffle(labels)
        table = dict((g, collections.Counter()) for g in names)
        for g, m in zip(labels, maps):
            table[g][m] += 1
        if chi2_stat(table, names, tot, n_all) >= obs:
            more += 1
    return obs, rounds, (more + 1.0) / (rounds + 1)


def server_name(e):
    p = e.get("server") or e.get("peripheryID")
    return "RU%d" % (int(p) - 100) if p and 100 < int(p) < 200 else "?"


def part_of_day(ts):
    h = time.localtime(ts).tm_hour
    return "ночь 00-06" if h < 6 else "утро 06-12" if h < 12 else "день 12-18" if h < 18 else "вечер 18-24"


def week(ts):
    return time.strftime("%G-W%V", time.localtime(ts))


def show(title, groups, names):
    print("\n== %s" % title)
    res = homogeneity(groups)
    allmaps = collections.Counter()
    for g in groups:
        allmaps.update(groups[g])
    top = [m for m, _ in allmaps.most_common(8)]
    print("  %-12s %5s   %s" % ("группа", "боёв", "  ".join("%-10s" % names.get(m, m)[:10] for m in top)))
    for g in sorted(groups):
        n = sum(groups[g].values())
        mark = "" if n >= MIN_GROUP else "  (мало боёв, не оцениваю)"
        print("  %-12s %5d   %s%s" % (g, n, "  ".join("%9.1f%%" % (100.0 * groups[g][m] / n) for m in top), mark))
    if res is None:
        print("  вывод: групп с достаточным числом боёв меньше двух")
    else:
        chi, rounds, p = res
        verdict = "РАЗНЫЕ (набор или частоты карт различаются)" if p < 0.01 else "нет заметной разницы"
        print("  chi2=%.1f, перестановочный тест (%d перемешиваний): p=%.3f -> %s" % (chi, rounds, p, verdict))


def main(argv):
    path = DEFAULT
    btype = u"Случайный бой"
    args = argv[1:]
    while args:
        a = args.pop(0)
        if a == "--type":
            btype = args.pop(0)
            if not isinstance(btype, type(u"")):
                btype = btype.decode("utf-8")
        else:
            path = a
    with io.open(path, encoding="utf-8") as f:
        idx = json.load(f)
    sel = [e for e in idx if (e.get("battleType") or "") == btype and e.get("map") and e.get("ts")]
    names = {}
    for e in sel:
        names[e["map"]] = e.get("mapName") or e["map"]
    print("боёв типа «%s»: %d из %d в индексе" % (btype, len(sel), len(idx)))
    by_srv, by_day, by_week = {}, {}, {}
    for e in sel:
        for d, k in ((by_srv, server_name(e)), (by_day, part_of_day(e["ts"])), (by_week, week(e["ts"]))):
            d.setdefault(k, collections.Counter())[e["map"]] += 1
    show("по серверам", by_srv, names)
    show("по времени суток (местное время)", by_day, names)
    show("по неделям", by_week, names)
    print("\nКак читать: p < 0.01 - различие вряд ли случайное. Мало боёв в группе - вывод слабый. Доля карты - от боёв группы.")


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    main(sys.argv)
