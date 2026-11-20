# -*- coding: utf-8 -*-
"""Research for task 29: can the result of a random battle be estimated from the two line-ups, and where does the real
result drift from that estimate ("открутки" / "подкрутки")?

Reads a data folder (python 3, numpy + scikit-learn):
  - the index (every battle: result, tank, map, day, accounts of both teams are in the per-battle record),
  - the per-battle records (teams: account ids, tanks, tiers, classes),
  - the players file of the report (cache: KTTC overall WN8 and number of battles of every player met).

Model: logistic regression on the difference of the teams (mean WN8 of the known players, mean tier, shares of classes, a platoon
mark) - the result is "win of my team". It prints how well that line-up estimate separates wins from losses (cross-validated AUC and
the calibration) and, per tank and per week, the sum of (real result - estimated chance): a positive sum is "the battles went better
than the line-ups said", a negative one worse. Writes docs/research/outcomes.md.

    python tools/research_outcomes.py [--data D:/games/Tanki/mods/configs/statcollector/data] [--acc 12002063]
"""
from __future__ import print_function

import argparse
import collections
import gzip
import io
import json
import os
import re
import sys
import time

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import cross_val_predict, StratifiedKFold

MIN_KNOWN = 0.3        # share of a team whose WN8 is known (the cache is filled over time: older battles have less)
CLASSES = ["lightTank", "mediumTank", "heavyTank", "AT-SPG", "SPG"]


def load_players(data, acc):
    path = os.path.join(data, "report", "lazy", "players-%s.js" % acc)
    if not os.path.exists(path):
        return {}
    t = io.open(path, encoding="utf-8").read()
    j = json.loads(t[t.index("{"):t.rindex("}") + 1])
    cache = j.get("cache") or {}
    out = {}
    for k, v in cache.items():
        if isinstance(v, dict) and isinstance(v.get("wn8"), (int, float)):
            out[str(k)] = float(v["wn8"])
    return out


def features(rec, wn8):
    """-> (vector, known share) or None. Difference my team - enemy team."""
    teams = rec.get("teams") or {}
    my = str(rec.get("myTeam"))
    if my not in teams:
        return None
    other = [k for k in teams if k != my]
    if len(other) != 1:
        return None
    A = teams[my].get("players") or []
    B = teams[other[0]].get("players") or []
    if len(A) < 10 or len(B) < 10:
        return None

    def side(pl):
        w = [wn8[str(p["accountId"])] for p in pl if str(p.get("accountId")) in wn8]
        tiers = [p.get("tier") for p in pl if isinstance(p.get("tier"), int)]
        cls = [0.0] * len(CLASSES)
        for p in pl:
            c = p.get("class")
            if c in CLASSES:
                cls[CLASSES.index(c)] += 1.0 / len(pl)
        return (np.mean(w) if w else None, len(w) / float(len(pl)), np.mean(tiers) if tiers else None, cls)

    a, b = side(A), side(B)
    if a[0] is None or b[0] is None or a[1] < MIN_KNOWN or b[1] < MIN_KNOWN:
        return None
    vec = [(a[0] - b[0]) / 1000.0, (a[2] - b[2]) if a[2] is not None and b[2] is not None else 0.0]
    vec += [a[3][i] - b[3][i] for i in range(len(CLASSES))]
    return vec


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="D:/games/Tanki/mods/configs/statcollector/data")
    ap.add_argument("--acc", default="12002063")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "docs", "research", "outcomes.md"))
    a = ap.parse_args()
    idx = json.load(io.open(os.path.join(a.data, "index.json"), encoding="utf-8"))
    idx = [e for e in idx if str(e.get("acc")) == a.acc and e.get("battleType") == u"Случайный бой" and e.get("result") in ("win", "lose")]
    wn8 = load_players(a.data, a.acc)
    print("random battles with a result:", len(idx), "players with WN8:", len(wn8))
    X, y, rows = [], [], []
    for e in idx:
        f = os.path.join(a.data, "battles", e["file"].replace("/", os.sep))
        if not os.path.exists(f):
            continue
        try:
            rec = json.loads(gzip.open(f).read().decode("utf-8"))
        except Exception:
            continue
        v = features(rec, wn8)
        if v is None:
            continue
        X.append(v)
        y.append(1 if e["result"] == "win" else 0)
        rows.append(e)
    X = np.array(X)
    y = np.array(y)
    print("battles with both line-ups known:", len(y), "wins:", int(y.sum()))
    if len(y) < 60:
        print("too few battles for a model")
        return 1
    if len(y) < 300:     # too few battles for seven features: the WN8 difference and the tier only
        X = X[:, :2]
        print("few battles: the model keeps the WN8 difference and the tier difference only")
    clf = LogisticRegression(C=1.0, max_iter=1000)
    cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=1)
    p = cross_val_predict(clf, X, y, cv=cv, method="predict_proba")[:, 1]
    auc = roc_auc_score(y, p)
    base = roc_auc_score(y, X[:, 0])
    print("AUC of the line-ups (cross-validated): %.3f; of the WN8 difference alone: %.3f" % (auc, base))
    clf.fit(X, y)
    names = (["WN8 diff / 1000", "tier diff"] + ["share " + c for c in CLASSES])[:X.shape[1]]
    coefs = dict(zip(names, [round(float(c), 3) for c in clf.coef_[0]]))
    print("coefficients:", coefs)
    # calibration: the estimated chance in 5 bins against the real share of wins
    bins = np.linspace(0, 1, 6)
    cal = []
    for i in range(5):
        m = (p >= bins[i]) & (p < bins[i + 1] if i < 4 else p <= bins[i + 1])
        if m.sum():
            cal.append((round(bins[i], 1), round(bins[i + 1], 1), int(m.sum()), round(float(p[m].mean()), 3), round(float(y[m].mean()), 3)))
    for c in cal:
        print("estimated %.1f-%.1f: %d battles, estimated %.3f, real %.3f" % c)
    # drift: the sum of (real - estimated) per tank and per ISO week
    res = y - p
    by_tank = collections.defaultdict(lambda: [0, 0.0])
    by_week = collections.defaultdict(lambda: [0, 0.0])
    for e, r in zip(rows, res):
        t = by_tank[e.get("tankName") or e.get("tank")]
        t[0] += 1
        t[1] += r
        w = time.strftime("%G-W%V", time.localtime(e["ts"]))
        k = by_week[w]
        k[0] += 1
        k[1] += r
    tanks = sorted([(k, v[0], v[1]) for k, v in by_tank.items() if v[0] >= 25], key=lambda x: x[2])
    weeks = sorted([(k, v[0], v[1]) for k, v in by_week.items() if v[0] >= 10])
    print("tanks with the biggest negative / positive drift (sum of real - estimated):")
    for t in (tanks if len(tanks) <= 6 else tanks[:3] + tanks[-3:]):
        print("  %-18s %3d battles  %+.1f wins" % t)
    # write the report
    d = os.path.dirname(a.out)
    if not os.path.isdir(d):
        os.makedirs(d)
    L = []
    L.append(u"# Оценка исхода боя по составам и «открутки» (задача 29, %s)\n" % time.strftime("%Y-%m-%d"))
    L.append(u"Скрипт: `tools/research_outcomes.py`. Случайные бои аккаунта %s, где известен WN8 хотя бы у 30 %% игроков каждой команды: %d боёв из %d, побед %d.\n" % (a.acc, len(y), len(idx), int(y.sum())))
    L.append(u"## Насколько состав предсказывает исход\n")
    L.append(u"- AUC модели по составам (перекрёстная проверка): **%.3f** (0,5 - угадывание, 1 - полное предсказание); по одной разнице среднего WN8: %.3f.\n" % (auc, base))
    L.append(u"- Коэффициенты (разница моя команда - враг): " + u", ".join(u"%s %+.2f" % (k, v) for k, v in coefs.items()) + u".\n")
    L.append(u"\n| Оценка шанса | Боёв | Оценено | Было побед |\n|---|---|---|---|\n")
    for c in cal:
        L.append(u"| %.1f-%.1f | %d | %.0f %% | %.0f %% |\n" % (c[0], c[1], c[2], 100 * c[3], 100 * c[4]))
    L.append(u"\n## Танки, где бои шли хуже или лучше оценки\n")
    L.append(u"Сумма (результат - оценённый шанс) по танку, танки от 25 боёв. Минус: проиграно больше, чем говорят составы.\n\n| Танк | Боёв | Побед сверх оценки |\n|---|---|---|\n")
    for t in (tanks if len(tanks) <= 10 else tanks[:5] + tanks[-5:]):
        L.append(u"| %s | %d | %+.1f |\n" % t)
    L.append(u"\n## Недели\n\n| Неделя | Боёв | Побед сверх оценки |\n|---|---|---|\n")
    for w in weeks:
        L.append(u"| %s | %d | %+.1f |\n" % w)
    L.append(u"\n## Как читать\n\nЕсли AUC около 0,5-0,6, составы почти не объясняют исход, и «открутки» нельзя доказать или опровергнуть на этих данных. ")
    L.append(u"Отклонения по танкам и неделям при таком числе боёв чаще всего случайны (разброс одной суммы около корня из числа боёв, умноженного на 0,5). ")
    L.append(u"Для вывода о подкрутке нужны сотни боёв на танк или сравнение с боями других игроков.\n")
    io.open(a.out, "w", encoding="utf-8").write(u"".join(L))
    print("written", a.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
