# -*- coding: utf-8 -*-
"""Offline self-test: exercises the mod's logic without the game client.

Run:  python selftest.py       (works on Python 2.7 and 3.x)

Covers: config load, WN8 maths, battle-results parsing, storage (index /
aggregate), snapshot delta maths and dashboard HTML generation.
"""

import io
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
CLIENT = os.path.join(HERE, "package", "res", "scripts", "client")
sys.path.insert(0, CLIENT)

FAIL = []


def check(name, cond, extra=""):
    mark = "ok  " if cond else "FAIL"
    print("  [{0}] {1}{2}".format(mark, name, (" -> " + str(extra)) if extra else ""))
    if not cond:
        FAIL.append(name)


def load_json(rel):
    with io.open(os.path.join(HERE, rel), "r", encoding="utf-8") as fh:
        return json.load(fh)


def main():
    work = tempfile.mkdtemp(prefix="statcollector_selftest_")
    os.chdir(work)
    print("workdir:", work)

    # ---- config -----------------------------------------------------------
    from statcollector import config
    cfg = config.load()
    cfg_path = os.path.join(work, "mods", "configs", "statcollector", "config.json")
    check("config: defaults present", cfg.get("hotkey") == "KEY_F9")
    check("config: file written", os.path.isfile(cfg_path))
    check("config: api disabled without app id", config.api_enabled() is False)

    # ---- WN8 ------------------------------------------------------------
    from statcollector import wn8 as wn8mod
    ev = wn8mod.ExpectedValues.from_bytes(json.dumps({
        "data": [
            {"IDNum": 1, "expDamage": 1000.0, "expDef": 1.0, "expFrag": 1.0, "expSpot": 1.0, "expWinRate": 50.0},
        ]
    }))
    check("wn8: table loaded", ev.count == 1)
    exact_avg, covered = wn8mod.wn8_from_totals(
        [{"tank_id": 1, "battles": 100, "damage": 100000, "frags": 100,
          "spotted": 100, "def_points": 100, "wins": 50}], ev)
    # all ratios == 1.0 -> canonical WN8 == 980+210+155+75+145 == 1565
    check("wn8: exactly-at-expected -> 1565", exact_avg is not None and abs(exact_avg - 1565.0) < 1.0, exact_avg)
    strong, _ = wn8mod.wn8_from_totals(
        [{"tank_id": 1, "battles": 100, "damage": 200000, "frags": 150,
          "spotted": 150, "def_points": 120, "wins": 62}], ev)
    check("wn8: strong > average", strong > exact_avg, "{0} > {1}".format(strong, exact_avg))
    check("wn8: uncovered tank -> None", wn8mod.wn8_from_totals([{"tank_id": 777, "battles": 10}], ev)[0] is None)

    # ---- results parsing ------------------------------------------------
    from statcollector import results as results_mod
    from statcollector import expected
    seed = expected.load()
    check("expected: seed bundle readable", seed.count >= 5, seed.count)

    payload = load_json("tests/sample_result.json")
    capture = load_json("tests/sample_arena.json")
    rec = results_mod.parse(payload, seed, capture=capture, my_account_id=100)
    check("results: record built", rec is not None)
    check("results: win detected", rec["result"] == "win", rec["result"])
    check("results: my damage", rec["personal"]["damage"] == 2400)
    check("results: my tier via hint", rec["personal"]["vehicle"]["tier"] == 5)
    check("results: battle WN8 computed", rec["personal"]["wn8"] is not None, rec["personal"]["wn8"])
    check("results: mark of mastery", rec["personal"]["markOfMastery"] == 4)
    check("results: achievements parsed", len(rec["personal"]["achievements"]) == 2)
    ikilled = [k["name"] for k in rec["iKilled"]]
    check("results: i killed Vrag1", ikilled == ["Vrag1"], ikilled)
    check("results: killed me by Vrag2", rec["killedMeBy"] and rec["killedMeBy"]["name"] == "Vrag2",
          rec.get("killedMeBy"))
    t1 = rec["teams"]["1"]["tierHistogram"]
    check("results: team1 tier histogram", t1.get("5") == 1 and t1.get("7") == 1, t1)
    check("results: enemy team has 2", len(rec["teams"]["2"]["players"]) == 2)
    me_row = [x for x in rec["teams"]["1"]["players"] if x["accountId"] == 100][0]
    check("results: roster damage joined (vehicles keyed by vehicleID)",
          me_row["damage"] == 2400 and me_row["frags"] == 1, me_row)
    ally = [x for x in rec["teams"]["1"]["players"] if x["accountId"] == 101][0]
    check("results: roster survived flag", ally["survived"] is True and me_row["survived"] is False)
    check("results: roster assist summed", me_row["assist"] == 620, me_row["assist"])
    check("results: prebattleId captured", ally["prebattleId"] == 55)
    check("results: spawn captured", rec["spawn"]["point"] == 1 and rec["spawn"]["pos"][0] == 120.5)

    # ---- storage ------------------------------------------------------
    from statcollector import storage
    path = storage.save_battle(rec)
    check("storage: battle file written", path and os.path.isfile(path))
    idx = storage.read_index()
    check("storage: index has one entry", len(idx) == 1 and idx[0]["result"] == "win")
    check("storage: index entry carries wn8", idx[0]["wn8"] is not None)
    agg = storage.read_aggregate()
    check("storage: aggregate battles", agg["battles"] == 1 and agg["wins"] == 1)
    check("storage: aggregate mark of mastery", agg["marksOfMastery"]["4"] == 1)
    check("storage: aggregate iKilled", agg["iKilled"].get("Vrag1") == 1)
    check("storage: aggregate byMap", "30" in agg["byMap"] or len(agg["byMap"]) == 1)
    check("storage: players seen", storage.read_players_seen().get("200", {}).get("enemy") == 1)
    check("results: stream merged", rec["stream"]["deathAt"] == 26.0 and len(rec["stream"]["route"]) == 5)
    hm = storage.read_heatmaps()
    check("storage: heatmap accumulated", "29_el_hallouf" in hm and len(hm) == 1)
    geo = "29_el_hallouf"
    check("storage: heatmap has route counts", sum(hm[geo]["route"]) == 5)
    check("storage: heatmap death spot recorded", len(hm[geo]["deathSpots"]) == 1 and len(hm[geo]["killSpots"]) == 1)
    check("storage: heatmap death attributed", hm[geo]["deathSpots"][0][2] == "Vrag2")
    # idempotent
    storage.save_battle(rec)
    check("storage: save is idempotent", len(storage.read_index()) == 1)

    # second battle (a loss on another map) for richer aggregates
    rec2 = json.loads(json.dumps(rec))
    rec2["id"] = 999002
    rec2["result"] = "lose"
    rec2["startedAt"] = rec["startedAt"] + 3600
    rec2["map"] = {"geometry": "05_prohorovka", "name": u"Прохоровка", "mode": "ctf", "modeName": u"Стандартный бой"}
    rec2["personal"]["damage"] = 800
    rec2["personal"]["markOfMastery"] = 0
    rec2["personal"]["achievements"] = []
    storage.save_battle(rec2)
    agg = storage.read_aggregate()
    check("storage: two battles aggregated", agg["battles"] == 2 and agg["wins"] == 1)

    # ---- snapshot deltas --------------------------------------------------
    from statcollector import snapshot
    snapshot.set_expected(seed)
    base = {"battles": 1000, "wins": 520, "damage_dealt": 1500000, "tanks": [
        {"tank_id": 81, "battles": 400, "wins": 210, "damage": 640000, "frags": 300, "spotted": 500, "def_points": 100}]}
    cur = {"battles": 1100, "wins": 585, "damage_dealt": 1700000, "tanks": [
        {"tank_id": 81, "battles": 470, "wins": 250, "damage": 760000, "frags": 360, "spotted": 590, "def_points": 120}]}
    d = snapshot._delta(cur, base)
    check("snapshot: delta battles", d and d["battles"] == 100, d)
    check("snapshot: delta winrate", d and abs(d["winRate"] - 65.0) < 0.01, d and d["winRate"])

    # ---- dashboard render -----------------------------------------------
    from statcollector import report_export
    out = report_export.write_report()
    check("report: index.html written", out and os.path.isfile(out))
    html = io.open(out, "r", encoding="utf-8").read()
    check("report: data injected", "window.__DATA__=" in html)
    check("report: placeholder consumed", "/*__STATCOLLECTOR_DATA__*/" not in html)
    check("report: battles embedded", '"999001"' in html)
    check("report: dashboard code intact", "renderSummary" in html and "renderBattles" in html)

    data_start = html.index("window.__DATA__=") + len("window.__DATA__=")
    data_end = html.index(";</script>", data_start)
    blob = json.loads(html[data_start:data_end])
    check("report: index length 2", len(blob["index"]) == 2)
    check("report: full battle retained", "999001" in blob["battles"])
    check("report: aggregate present", blob["aggregate"]["battles"] == 2)

    print("")
    if FAIL:
        print("FAILED ({0}): {1}".format(len(FAIL), ", ".join(FAIL)))
    else:
        print("ALL CHECKS PASSED")
    shutil.rmtree(work, ignore_errors=True)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
