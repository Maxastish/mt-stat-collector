# -*- coding: utf-8 -*-
"""Offline self-test: exercises the mod's logic without the game client.

Run:  python tests/selftest.py       (works on Python 2.7 and 3.x)

Covers: config load, WN8 maths, battle-results parsing, storage (index /
aggregate), snapshot delta maths and dashboard HTML generation.
"""

import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CLIENT = os.path.join(ROOT, "package", "res", "scripts", "client")
sys.path.insert(0, CLIENT)

FAIL = []


def check(name, cond, extra=""):
    mark = "ok  " if cond else "FAIL"
    suffix = ""
    if extra:
        try:
            suffix = " -> " + str(extra)
        except UnicodeEncodeError:
            # a bare Cyrillic unicode `extra` (not nested in a dict/list,
            # whose repr() would auto-escape it) hits Python 2's str()
            # trying to encode as ascii - confirmed by a real CI run under
            # python:2.7-slim, which defaults to an ascii stdout. repr() is
            # always ascii-safe in both py2 and py3.
            suffix = " -> " + repr(extra)
    line = "  [{0}] {1}{2}".format(mark, name, suffix)
    try:
        print(line)
    except UnicodeEncodeError:
        print(repr(line))
    if not cond:
        FAIL.append(name)


def load_json(rel):
    with io.open(os.path.join(ROOT, rel), "r", encoding="utf-8") as fh:
        return json.load(fh)


LAZY_ARGS = {}


def read_lazy_js(path):
    """Parse a lazy file: ``window.__lazy&&window.__lazy.<kind>(args...);``"""
    txt = io.open(path, "r", encoding="utf-8").read()
    check("lazy: {0} calls the window.__lazy callback".format(os.path.basename(path)),
          txt.startswith("window.__lazy&&window.__lazy."), txt[:40])
    inner = txt[txt.index("(") + 1:txt.rindex(")")]
    return json.loads("[" + inner + "]")


def lazy_incremental_checks(rec, ldir, lz, day1, geo):
    """Mutates storage (new battles, deleted files) - runs last."""
    from statcollector import report_export, storage, paths
    from statcollector import cache as cache_mod
    # settle (the first signature of the players file still contains the
    # "directory modified just now" marker), then nothing may be rewritten
    cdir = paths.players_cache_dir()
    long_ago = time.time() - 3600
    os.utime(cdir, (long_ago, long_ago))
    built = []
    orig_bd, orig_bh, orig_bp = report_export._build_day, report_export._build_heat, report_export._build_players
    report_export._build_day = lambda key, *a: built.append(("day", key)) or orig_bd(key, *a)
    report_export._build_heat = lambda key, *a: built.append(("heat", key)) or orig_bh(key, *a)
    report_export._build_players = lambda p, *a: built.append(("players", p.get("acc"))) or orig_bp(p, *a)
    try:
        report_export._generate(report_export._make_plan(), False)
        del built[:]
        n = report_export._generate(report_export._make_plan(), False)
        check("lazy: nothing changed -> no lazy file is rebuilt", n == 0 and built == [], built)

        # one more battle on another day: only that day + what it touches
        # (its map's heat map, players_seen) are rebuilt, old days stay as is
        sig_before = report_export._make_plan()["days"][day1]["sig"]
        rec_new = json.loads(json.dumps(rec))
        rec_new["id"] = 999050
        rec_new["startedAt"] = rec["startedAt"] + 5 * 86400
        storage.save_battle(rec_new)
        day_new = time.strftime("%Y-%m-%d", time.localtime(rec_new["startedAt"]))
        plan1 = report_export._make_plan()
        check("lazy: the new battle's day appears in the plan, old day signature unchanged",
              day_new in plan1["days"] and plan1["days"][day1]["sig"] == sig_before,
              sorted(plan1["days"]))
        del built[:]
        report_export._generate(plan1, False)
        check("lazy: new battle -> only its own day file (+ its heat map and players) rebuilt",
              ("day", day_new) in built and ("day", day1) not in built
              and set(k for k, _ in built) <= set(["day", "heat", "players"])
              and [b for b in built if b[0] == "heat"] == [("heat", geo)], built)
        check("lazy: the newest day is built first",
              built[0] == ("day", day_new), built)

        # a changed battle file (newer mtime) invalidates just its day
        bpath = storage.battle_file([e for e in storage.read_index() if str(e["id"]) == "999001"][0]["file"])
        future = time.time() + 30
        os.utime(bpath, (future, future))
        del built[:]
        report_export._generate(report_export._make_plan(), False)
        check("lazy: a changed battle file rebuilds exactly its day", built == [("day", day1)], built)

        # a deleted lazy file is noticed and rebuilt
        os.remove(os.path.join(ldir, day1 + ".js"))
        del built[:]
        report_export._generate(report_export._make_plan(), False)
        check("lazy: a missing lazy file is rebuilt", built == [("day", day1)]
              and os.path.isfile(os.path.join(ldir, day1 + ".js")), built)

        # player stats: a cache entry changes the players file only
        cache_mod.write(200, {"account_id": 200, "fetched_at": int(time.time()),
                                 "overall": {"battles": 5000, "winRate": 55.5, "avgDamage": 1800.0,
                                             "wn8": 2000.0, "globalRating": 7000, "extra": "dropped"}})
        os.utime(cdir, (long_ago + 5, long_ago + 5))
        del built[:]
        report_export._generate(report_export._make_plan(), False)
        check("lazy: a new cached player rebuilds only players-<acc>.js (of the accounts that met him)",
              built == [("players", "100")], built)
        pc = read_lazy_js(os.path.join(ldir, "players-100.js"))[2]["cache"]
        check("lazy: players-<acc>.js carries the compact stats of the cached player",
              pc.get("200") == {"battles": 5000, "winRate": 55.5, "avgDamage": 1800.0, "wn8": 2000.0,
                                "globalRating": 7000, "source": "cache"}, pc.get("200"))

        # a notice of the game's notification centre about a Спринт battle (notice_tap.py): the players file of that account is rewritten
        # and carries it; the notice of an account that never played is not in the other files
        from statcollector import notice_tap
        notice_tap.reset_for_tests()
        with open(notice_tap.cache_file(), "wb") as fh:
            fh.write(json.dumps({"items": [
                {"k": "x", "nid": "3:1", "acc": "100", "t": 1000.0, "res": "lose", "enemy": "ZZZ", "clan": -20568, "lb": -8973,
                 "me": None, "pairs": [["a", -20568]]},
                {"k": "y", "nid": "3:2", "acc": "777", "t": 2000.0, "res": "win", "enemy": "YYY", "clan": 5, "me": 1, "pairs": []}]}).encode("utf-8"))
        del built[:]
        report_export._generate(report_export._make_plan(), False)
        check("lazy: a sprint notice rebuilds only the players files", set(k for k, _ in built) == set(["players"]) and ("players", "100") in built, built)
        sp = read_lazy_js(os.path.join(ldir, "players-100.js"))[2].get("sprint") or {}
        check("lazy: players-<acc>.js carries the sprint notices of that account only",
              [(n["enemy"], n["clan"], n["lb"]) for n in sp.get("notices", [])] == [("ZZZ", -20568, -8973)], sp)
        del built[:]
        report_export._generate(report_export._make_plan(), False)
        check("lazy: the notices unchanged -> nothing is rebuilt", built == [], built)

        # pruned/deleted battles: the day's file and manifest entry go away
        os.remove(storage.battle_file([e for e in storage.read_index() if str(e["id"]) == "999050"][0]["file"]))
        del built[:]
        report_export._generate(report_export._make_plan(), False)
        check("lazy: a day left without battle files is dropped (file + manifest)",
              not os.path.exists(os.path.join(ldir, day_new + ".js"))
              and day_new not in json.load(io.open(os.path.join(ldir, ".manifest.json"), "r", encoding="utf-8"))["days"],
              sorted(os.listdir(ldir))[:6])
    finally:
        report_export._build_day, report_export._build_heat, report_export._build_players = orig_bd, orig_bh, orig_bp


def _fake_replay(arena, vehicle="ussr-X", map_name="01_karelia", date="05.10.2026 23:15:25"):
    import struct
    j = json.dumps({"arenaUniqueID": arena, "playerVehicle": vehicle, "mapName": map_name,
                    "dateTime": date, "playerName": "me"}).encode("utf-8")
    return struct.pack("<III", 0x11343212, 2, len(j)) + j + b"\x00" * 64


def missing_checks(work):
    """missing.py: replay header parsing, index/replay comparison on fake data (the real
    2026-10-06 shape: replays filed under the previous battle's id, game-folder replays of
    event battles, a battle file the index lost), the battle journal."""
    from statcollector import missing, paths
    print("-- missing")
    hdr = missing.parse_replay_header(_fake_replay(11986602679334727))
    check("missing: replay header parsed", hdr and hdr["arenaUniqueID"] == 11986602679334727, hdr)
    check("missing: garbage / short / wrong magic -> None",
          missing.parse_replay_header(b"") is None and missing.parse_replay_header(b"x" * 40) is None
          and missing.parse_replay_header(b"\x00" * 12 + b"{}") is None)
    # A..E indexed. saved: A holds B's replay (misfiled, A's own is gone), C correct,
    # E flagged hasReplay but no file. game folder: D's replay (unlinked), Z (no entry, battle file
    # on disk) and Y (no entry at all), one unreadable.
    index = [{"id": "100", "hasReplay": True, "ts": 1}, {"id": "200", "ts": 2},
             {"id": "300", "hasReplay": True, "ts": 3}, {"id": "400", "ts": 4},
             {"id": "500", "hasReplay": True, "ts": 5}]
    rows = [missing.replay_info("100.mtreplay", "saved", {"arenaUniqueID": 200}),
            missing.replay_info("300.mtreplay", "saved", {"arenaUniqueID": 300}),
            missing.replay_info("20261004_2100_x.mtreplay", "game", {"arenaUniqueID": 400}),
            missing.replay_info("20261004_2112_z.mtreplay", "game", {"arenaUniqueID": 900}),
            missing.replay_info("20261004_2119_y.mtreplay", "game", {"arenaUniqueID": 901}),
            missing.replay_info("junk.mtreplay", "game", None)]
    g = missing.find_gaps(index, rows, battle_file_ids=["100", "200", "300", "400", "500", "900"])
    check("missing: misfiled replay found with its real owner",
          [(m["claimed"], m["arena"], m["owner_in_index"]) for m in g["misfiled"]] == [("100", "200", True)],
          g["misfiled"])
    check("missing: replay without entry (battle file on disk or not)",
          sorted((r["arena"], r["battle_file"]) for r in g["replay_without_entry"]) == [("900", True), ("901", False)],
          g["replay_without_entry"])
    check("missing: game-folder replay of an indexed battle is 'unlinked'",
          [r["arena"] for r in g["unlinked"]] == ["400"], g["unlinked"])
    check("missing: battles without a correctly filed replay (+ where a misfiled one holds it)",
          [(e["id"], e["misfiled_as"]) for e in g["entries_without_replay"]]
          == [("100", None), ("200", "100.mtreplay"), ("500", None)], g["entries_without_replay"])
    check("missing: hasReplay set but no correct saved file",
          g["flag_wrong"] == ["100", "500"], g["flag_wrong"])
    check("missing: battle file without an index entry", g["battle_files_without_entry"] == ["900"],
          g["battle_files_without_entry"])
    check("missing: unreadable replay reported, not fatal", [r["name"] for r in g["unreadable"]] == ["junk.mtreplay"])
    g2 = missing.find_gaps([], [], None)
    check("missing: empty input -> empty result", not any(g2.values()), g2)

    # reasons
    r1 = missing.reason_for({"start": 1, "left": 5, "period": 3, "pull": [3, -10]})
    check("missing: reason - early exit + pull code", "left before the battle ended" in r1 and "errorCode=-10" in r1, r1)
    r2 = missing.reason_for({"start": 1}, session_ended=True)
    check("missing: reason - mod stopped mid-battle", "mod stopped" in r2, r2)
    r3 = missing.reason_for({"start": 1, "left": 5, "period": 4, "summary": 100})
    check("missing: reason - summary arrived but nothing saved",
          "results never arrived" in r3 and "summary DID arrive" in r3, r3)
    jr = {"1": {"start": 10}, "2": {"start": 20, "reported": True}, "3": {"start": 5}}
    check("missing: unresolved() skips stored, oldest first",
          [u for u, _e in missing.unresolved(jr, ["2"])] == ["3", "1"])
    tj = missing.trim_journal(dict((str(i), {"start": i}) for i in range(10)), ["0"], 100, limit=5)
    check("missing: trim_journal drops stored and keeps the newest", sorted(tj) == ["5", "6", "7", "8", "9"], sorted(tj))
    tj = missing.trim_journal({"a": {"start": 1, "reported": True}, "b": {"start": 99, "reported": True}}, [], 100,
                              keep_reported=10)
    check("missing: trim_journal drops old reported entries", sorted(tj) == ["b"], sorted(tj))

    # journal round trip in the selftest's own data dir
    from statcollector import storage
    jp = os.path.join(paths.data_dir(), missing.JOURNAL_NAME)
    if os.path.isfile(jp):
        os.remove(jp)
    ipath = paths.index_file()
    had_index = os.path.isfile(ipath)
    saved_index = io.open(ipath, "r", encoding="utf-8").read() if had_index else None
    try:
        storage._write_json(ipath, [{"id": "555"}])
        missing.on_battle_start(777, {"geometry": "01_karelia"})
        missing.on_battle_start(555, {"geometry": "02_malinovka"})
        d = json.load(io.open(jp, "r", encoding="utf-8"))
        check("missing: battle start is journaled", sorted(d["battles"]) == ["555", "777"], sorted(d["battles"]))
        missing.note_pull(777, -10)
        missing.note_summary(777)
        missing.on_battle_left(555)
        missing.on_battle_left(777)
        missing.on_shutdown()
        d = json.load(io.open(jp, "r", encoding="utf-8"))
        check("missing: stored battle dropped, unstored one kept as reported",
              list(d["battles"]) == ["777"] and d["battles"]["777"]["reported"] is True
              and d["battles"]["777"]["pull"] == [1, -10] and d["battles"]["777"]["summary"], d)
        missing.report_previous_sessions()   # second session: must not fire twice
        storage._write_json(ipath, [{"id": "555"}, {"id": "777"}])
        missing.report_previous_sessions()
        d = json.load(io.open(jp, "r", encoding="utf-8"))
        check("missing: a late-arriving result clears the journal entry", d["battles"] == {}, d)
        # folder scan on real files
        rdir = paths.sub("replays")
        with open(os.path.join(rdir, "555.mtreplay"), "wb") as fh:
            fh.write(_fake_replay(555))
        with open(os.path.join(rdir, "556.mtreplay"), "wb") as fh:
            fh.write(_fake_replay(557))
        gaps = missing.scan([{"id": "555"}])
        check("missing: scan() reads headers from disk",
              [m["claimed"] for m in gaps["misfiled"]] == ["556"]
              and [r["arena"] for r in gaps["replay_without_entry"]] == ["557"], gaps)
        os.remove(os.path.join(rdir, "555.mtreplay"))
        os.remove(os.path.join(rdir, "556.mtreplay"))
    finally:
        if os.path.isfile(jp):
            os.remove(jp)
        if had_index:
            with io.open(ipath, "w", encoding="utf-8") as fh:
                fh.write(saved_index)
        elif os.path.isfile(ipath):
            os.remove(ipath)


def _dir_digest(root):
    """Hash of every file under ``root`` (names + bytes) - 'running it twice changes nothing'."""
    import hashlib
    h = hashlib.md5()
    for base, dirs, files in sorted(os.walk(root)):
        dirs.sort()
        for fn in sorted(files):
            fp = os.path.join(base, fn)
            h.update(fp.encode("utf-8"))
            with open(fp, "rb") as fh:
                h.update(fh.read())
    return h.hexdigest()


def _acc_fake_battle(rec, bid, acc, ts, name, real=None, result="win", dmg=1000, tank="ussr:R1_Fake", partial=False):
    """A copy of the sample battle owned by ``acc`` (the owner row of the roster renamed)."""
    import copy
    r = copy.deepcopy(rec)
    for k in ("acc", "accName"):
        r.pop(k, None)
    r["id"], r["startedAt"], r["result"] = bid, ts, result
    r["personal"]["accountId"] = int(acc)
    r["personal"]["damage"] = dmg
    r["personal"]["vehicle"]["name"] = tank
    r["personal"]["achievements"] = []
    for team in r["teams"].values():
        for pl in team["players"]:
            if pl.get("accountId") == 100:
                pl["accountId"], pl["name"], pl["realName"] = int(acc), name, real
    if partial:
        r["partial"] = True
    return r


def _acc_make_legacy(root, recs, extra_agg_battles=0, prune=()):
    """Write the PRE-accounts layout of ``recs`` under ``root`` (cwd) the way the old code did: battle files, an
    index without acc / accName, ONE aggregate.json (schema 2), ONE players_seen.json, global heat maps, one
    _baseline.json + _session.json, moe rows without acc. Entries in ``prune`` lose their battle file."""
    from statcollector import storage, paths
    idx, agg, seen = [], storage._blank_aggregate(), {}
    for r in recs:
        legacy = dict(r)
        owner = legacy.pop("acc", None), legacy.pop("accName", None)
        month = time.strftime("%Y-%m", time.localtime(r["startedAt"]))
        rel = month + "/" + str(r["id"]) + ".json.gz"
        path = os.path.join(paths.battles_dir(month), str(r["id"]) + ".json.gz")
        storage._write_battle_file(path, legacy)
        e = storage._index_entry(dict(legacy, acc=None), rel)
        e.pop("acc", None)
        e.pop("accName", None)
        idx.append(e)
        storage._apply_to_totals(agg, r)
        for team in r["teams"].values():
            for pl in team["players"]:
                aid = str(pl["accountId"])
                if aid != str(r["personal"]["accountId"]):
                    seen.setdefault(aid, storage._blank_seen_entry(pl.get("name")))["met"] += 1
        if str(r["id"]) in [str(x) for x in prune]:
            os.remove(path)
    idx.sort(key=lambda e: e["ts"])
    agg["battles"] += extra_agg_battles
    agg["schemaVersion"] = 2
    agg["byType"] = {}
    storage._write_json(paths.index_file(), idx)
    storage._write_json(os.path.join(paths.data_dir(), "aggregate.json"), agg)
    storage._write_json(os.path.join(paths.data_dir(), "players_seen.json"), seen)
    storage._write_gz(os.path.join(paths.sub("heatmaps"), "29_el_hallouf.json.gz"),
                      storage._blank_heatmap("29_el_hallouf", [[-500.0, -500.0], [500.0, 500.0]]))
    return idx, agg


def accounts_checks(work, rec):
    """Several accounts: owner of a battle, per-account stores, the migration of an old data folder (idempotent,
    empty / partly empty folders, single-account 'move' and multi-account 'rebuild', pruned entries), per-account
    summary / session / baseline, MoE rows, the report contract, hidden flag, F9 / F10 opening."""
    import copy
    from statcollector import accounts, battle_capture as bc, config as config_mod, migrate_accounts
    from statcollector import moe_snapshot, paths, report_export, snapshot, storage, ui_prefs
    from statcollector import ingame_dashboard, gameface_widget, hotkey
    print("-- accounts")
    A, B = "12002063", "310890601"
    check("accounts: norm accepts ids as int / long text, rejects 0 / None / garbage",
          accounts.norm(12002063) == A and accounts.norm(u"310890601") == B and accounts.norm("12002063L") == A
          and accounts.norm(0) is None and accounts.norm(None) is None and accounts.norm("abc") is None
          and accounts.norm(True) is None and accounts.norm("unknown") == accounts.UNKNOWN)
    check("accounts: the sample battle is stamped with its owner (acc = text dbid)",
          rec.get("acc") == "100" and storage._index_entry(rec, "x")["acc"] == "100", rec.get("acc"))
    old_cwd = os.getcwd()
    try:
        # ---- empty data folder: nothing to migrate, nothing created, nothing breaks ----
        root0 = os.path.join(work, "acc_empty")
        os.makedirs(root0)
        os.chdir(root0)
        accounts.reset_for_tests()
        ui_prefs.reset_cache_for_tests()
        check("migrate: empty data folder -> no legacy artifact", migrate_accounts.legacy_present() == [])
        storage.maybe_rebuild()
        check("migrate: maybe_rebuild on an empty data folder is a no-op (no backup, no archive, no accounts dir)",
              migrate_accounts.run() == {} and not os.path.exists(os.path.join(paths.data_dir(), "_pre_accounts"))
              and not os.path.exists(os.path.join(paths.data_dir(), "accounts"))
              and not os.path.exists(os.path.join(paths.config_dir(), "backups", ".last_backup")))
        out0 = report_export.write_report(background=False)
        h0 = io.open(out0, "r", encoding="utf-8").read()
        d0 = json.loads(h0[h0.index("window.__DATA__=") + 16:h0.index(";</script>", h0.index("window.__DATA__="))])
        check("report: no battles -> accounts [], byAccount {}, nothing logged in", d0["accounts"] == []
              and d0["byAccount"] == {} and d0["currentAccount"] is None and d0["defaultAccount"] is None, d0["accounts"])

        # ---- two accounts in a legacy folder (the real shape: A flips with B, same tank never shared) ----
        root1 = os.path.join(work, "acc_two")
        os.makedirs(root1)
        os.chdir(root1)
        accounts.reset_for_tests()
        ui_prefs.reset_cache_for_tests()
        t0 = 1790000000
        recs = [_acc_fake_battle(rec, 5001, A, t0, u"AnonFake1", u"Maxastish", "win", 2000, "ussr:R10_A"),
                _acc_fake_battle(rec, 5002, A, t0 + 600, u"AnonFake2", u"Maxastish", "lose", 500, "ussr:R10_A"),
                _acc_fake_battle(rec, 5003, B, t0 + 1200, u"AltPlayer", None, "win", 9000, "uk:GB1_B"),
                _acc_fake_battle(rec, 5004, A, t0 + 2400, u"AnonFake3", u"Maxastish", "win", 1500, "ussr:R10_A"),
                _acc_fake_battle(rec, 5005, B, t0 + 90000, u"AltPlayer", None, "win", 8000, "uk:GB1_B")]
        idx_old, agg_old = _acc_make_legacy(root1, recs)
        moe_rows = [{"ts": t0 + 5, "tank": "ussr:R10_A", "damageRating": 50.0, "movingAvgDamage": 1000},
                    {"ts": t0 + 3000, "tank": "uk:GB1_B", "damageRating": 11.0, "movingAvgDamage": 100},
                    {"ts": t0 + 3100, "tank": "france:F_browsed", "damageRating": 70.0, "movingAvgDamage": 2000},
                    {"ts": t0 + 3200, "tank": "ussr:R10_A", "damageRating": 51.0, "movingAvgDamage": 1010}]
        moe_snapshot._write_json(moe_snapshot._log_file(), moe_rows)
        storage._write_json(os.path.join(paths.snapshots_dir(), "_baseline.json"),
                            {"account_id": int(A), "ts": t0 - 100, "battles": 7000, "wins": 4000,
                             "damage_dealt": 14000000, "wn8": 1600})
        storage._write_json(os.path.join(paths.snapshots_dir(), "_session.json"), {"ts": t0})
        check("migrate: the legacy folder is detected (files + entries without acc + moe rows without acc)",
              len(migrate_accounts.legacy_present()) == 3, migrate_accounts.legacy_present())
        storage.maybe_rebuild()
        idx = storage.read_index()
        per = dict((a, [e for e in idx if e["acc"] == a]) for a in (A, B))
        check("migrate: every index entry got the acc of its battle file (3 + 2)", len(per[A]) == 3 and len(per[B]) == 2
              and len(idx) == 5, [(e["id"], e["acc"]) for e in idx])
        check("migrate: owner name = realName or name (anonymised A -> Maxastish, B -> AltPlayer)",
              all(e["accName"] == u"Maxastish" for e in per[A]) and all(e["accName"] == u"AltPlayer" for e in per[B]),
              [e.get("accName") for e in idx])
        check("migrate: no entry is a guess when every battle file exists", not any(e.get("accGuess") for e in idx))
        agg_a, agg_b = storage.read_aggregate(A), storage.read_aggregate(B)
        check("migrate: aggregates are per account (3 / 2 battles) and sum to the old total",
              agg_a["battles"] == 3 and agg_b["battles"] == 2 and agg_a["battles"] + agg_b["battles"] == agg_old["battles"]
              and agg_a["wins"] == 2 and agg_b["wins"] == 2 and agg_a["wins"] + agg_b["wins"] == agg_old["wins"]
              and agg_a["damageSum"] == 4000 and agg_b["damageSum"] == 17000
              and agg_a["schemaVersion"] == storage.AGGREGATE_SCHEMA_VERSION, (agg_a["battles"], agg_b["battles"]))
        check("migrate: players seen are per account (each met the 4 others, the owner never)",
              len(storage.read_players_seen(A)) == 4 and len(storage.read_players_seen(B)) == 4
              and A not in storage.read_players_seen(A) and B not in storage.read_players_seen(B)
              and storage.read_players_seen(A)["200"]["met"] == 3 and storage.read_players_seen(B)["200"]["met"] == 2)
        check("migrate: heat maps are per account", set(storage.read_heatmaps(A)) == {"29_el_hallouf"}
              and set(storage.read_heatmaps(B)) == {"29_el_hallouf"}
              and storage.read_heatmaps(A)["29_el_hallouf"]["battles"] == 3
              and storage.read_heatmaps(B)["29_el_hallouf"]["battles"] == 2)
        check("migrate: the global heat map / aggregate / players_seen / session are gone, baseline renamed",
              migrate_accounts._legacy_files() == []
              and os.path.isfile(os.path.join(paths.snapshots_dir(), "_baseline_" + A + ".json"))
              and sorted(os.listdir(paths.snapshots_dir())) == ["_baseline_" + A + ".json"])
        moe_new = moe_snapshot.read_snapshots()
        check("migrate: MoE rows: a tank of one account -> that account; a tank nobody played -> the old baseline's owner",
              dict(((r["tank"], r["ts"]), r["acc"]) for r in moe_new) ==
              {("ussr:R10_A", t0 + 5): A, ("uk:GB1_B", t0 + 3000): B, ("france:F_browsed", t0 + 3100): A,
               ("ussr:R10_A", t0 + 3200): A}, moe_new)
        shared = [{"tank": "t", "acc": A}, {"tank": "t", "acc": B}]
        rows_sh = [{"ts": 10, "tank": "t", "acc": A}, {"ts": 100, "tank": "t", "acc": B},
                   {"ts": 12, "tank": "t"}, {"ts": 90, "tank": "t"}]
        migrate_accounts._label_moe(rows_sh, shared, A)
        check("migrate: MoE rows of a tank both accounts played follow the nearest row whose owner is known",
              [r["acc"] for r in rows_sh] == [A, B, A, B], rows_sh)
        arc = os.path.join(paths.data_dir(), migrate_accounts.ARCHIVE_DIR)
        check("migrate: the originals are archived in data/_pre_accounts before anything was rewritten",
              all(os.path.isfile(os.path.join(arc, f)) for f in ("index.json", "aggregate.json", "players_seen.json",
                                                                 "moe_snapshots.json"))
              and os.path.isfile(os.path.join(arc, "snapshots", "_baseline.json"))
              and os.path.isfile(os.path.join(arc, "snapshots", "_session.json"))
              and os.path.isfile(os.path.join(arc, "heatmaps", "29_el_hallouf.json.gz"))
              and "acc" not in json.load(io.open(os.path.join(arc, "index.json"), "r", encoding="utf-8"))[0])
        check("migrate: the zip backup (backup.py) was written first",
              any(f.startswith("statcollector_backup_") for f in os.listdir(os.path.join(paths.config_dir(), "backups"))))
        check("accounts: the names are in <config>/accounts.json (outside data/)",
              accounts.known_name(A) == u"Maxastish" and accounts.known_name(B) == u"AltPlayer"
              and os.path.isfile(os.path.join(paths.config_dir(), "accounts.json"))
              and not os.path.exists(os.path.join(paths.data_dir(), "accounts.json")))
        d1 = _dir_digest(paths.data_dir())
        again = migrate_accounts.run()
        storage.maybe_rebuild()
        check("migrate: running it twice changes nothing (idempotent, state based)",
              again == {} and _dir_digest(paths.data_dir()) == d1)
        check("migrate: reindex_missing still works on the migrated index (nothing missing)",
              storage.reindex_missing() == 0)
        # a lost index entry comes back WITH its owner (acc / accName taken from the battle file)
        lost = storage.read_index()
        storage._write_json(paths.index_file(), [e for e in lost if str(e["id"]) != "5003"])
        check("storage: reindex_missing restores an entry with its acc / accName", storage.reindex_missing() == 1
              and [(e["acc"], e["accName"]) for e in storage.read_index() if str(e["id"]) == "5003"] ==
              [(B, u"AltPlayer")])

        # ---- per account summary / session / baseline: accounts are never mixed ----
        idx = storage.read_index()
        smy_a, smy_b = snapshot.summary(A, idx), snapshot.summary(B, idx)
        check("snapshot: A overall = its KTTC baseline + its captures since (7000 + 3), B has none -> captures only",
              smy_a["overall"]["battles"] == 7003 and smy_a["overall"]["source"] == "baseline"
              and smy_b["overall"]["battles"] == 2 and smy_b["overall"]["source"] == "captures", (smy_a, smy_b))
        check("snapshot: the session of an account is the run of ITS OWN battles (B's battle 20 min after A's first "
              "one does not join A's session; the 25 h gap ends B's)",
              snapshot.session_start(A, idx) == t0 and smy_a["session"]["battles"] == 3
              and smy_a["session"]["start"] == t0 and snapshot.session_start(B, idx) == t0 + 90000
              and smy_b["session"]["battles"] == 1, (smy_a.get("session"), smy_b.get("session")))
        check("snapshot: an unknown account has no summary and no session",
              snapshot.summary("999", idx) == {} and snapshot.session_start("999", idx) is None)
        tried = []
        from statcollector import kttc_api
        orig_fb = kttc_api.fetch_baseline
        kttc_api.fetch_baseline = lambda aid: tried.append(aid) or None
        try:
            snapshot.ensure_baseline(B)
            snapshot.ensure_baseline(B)
            check("snapshot: an account KTTC has no data for is tried once, the failure is remembered (24 h)",
                  tried == [B] and snapshot.read_baseline(B) is None
                  and snapshot._load("_baseline_" + B + ".json").get("tried"), tried)
            b = snapshot._load("_baseline_" + B + ".json")
            b["tried"] -= 2 * 86400
            snapshot._save("_baseline_" + B + ".json", b)
            snapshot.ensure_baseline(B)
            check("snapshot: ... and tried again after a day", tried == [B, B], tried)
            snapshot.ensure_baseline(A)
            check("snapshot: an account that already has its baseline is never fetched again", tried == [B, B], tried)
        finally:
            kttc_api.fetch_baseline = orig_fb

        # ---- MoE capture is labelled with the account logged in at that moment ----
        accounts.set_current(B, u"AltPlayer")
        moe_snapshot._last_values.clear()
        moe_snapshot._last_acc[0] = None
        moe_snapshot._append("uk:GB1_B", 12.0, 120.0, accounts.current_id())
        accounts.set_current(A)
        moe_snapshot._append("ussr:R10_A", 52.0, 1020.0, accounts.current_id())
        rows = moe_snapshot.read_snapshots()
        check("moe_snapshot: new rows carry the account they were read for", rows[-2]["acc"] == B and rows[-1]["acc"] == A,
              rows[-2:])
        check("moe_snapshot: read_snapshots(acc) filters", all(r["acc"] == B for r in moe_snapshot.read_snapshots(B))
              and len(moe_snapshot.read_snapshots(A)) + len(moe_snapshot.read_snapshots(B)) == len(rows))
        moe_snapshot._last_values["x"] = (1.0, 2.0)
        moe_snapshot._last_acc[0] = B
        moe_snapshot._same_account()
        check("moe_snapshot: a login of another account forgets the remembered readings",
              moe_snapshot._last_values == {} and moe_snapshot._last_acc[0] == A)

        # ---- hidden flag: ui_prefs (config folder), not data/ ----
        check("accounts: nobody is hidden by default", not accounts.is_hidden(A) and not accounts.is_hidden(B))
        check("accounts: set_hidden stores the flag in ui_prefs.json next to config.json",
              accounts.set_hidden(B, True) and accounts.is_hidden(B) and not accounts.is_hidden(A)
              and os.path.isfile(os.path.join(paths.config_dir(), "ui_prefs.json"))
              and "acc_hidden:" + B in json.load(io.open(os.path.join(paths.config_dir(), "ui_prefs.json"), "r",
                                                         encoding="utf-8"))
              and "acc_hidden" not in " ".join(os.listdir(paths.data_dir())))

        # ---- the report contract ----
        accounts.set_current(A)
        out1 = report_export.write_report(background=False)
        h1 = io.open(out1, "r", encoding="utf-8").read()
        a0 = h1.index("window.__DATA__=") + 16
        D = json.loads(h1[a0:h1.index(";</script>", a0)])
        check("report: D.accounts = [{id, name, hidden, battles, last}] newest activity first",
              [(a["id"], a["name"], a["hidden"], a["battles"]) for a in D["accounts"]] ==
              [(B, u"AltPlayer", True, 2), (A, u"Maxastish", False, 3)]
              and set(D["accounts"][0]) == {"id", "name", "hidden", "battles", "last"}
              and D["accounts"][0]["last"] == t0 + 90000, D["accounts"])
        check("report: currentAccount = the logged-in one, defaultAccount follows it",
              D["currentAccount"] == A and D["defaultAccount"] == A, (D["currentAccount"], D["defaultAccount"]))
        check("report: every index entry carries acc (text), names are not repeated per row",
              sorted((e["id"], e["acc"]) for e in D["index"]) ==
              [("5001", A), ("5002", A), ("5003", B), ("5004", A), ("5005", B)]
              and not any("accName" in e for e in D["index"]))
        check("report: byAccount[id] = {aggregate, summary, baseline} of that account only",
              D["byAccount"][A]["aggregate"]["battles"] == 3 and D["byAccount"][B]["aggregate"]["battles"] == 2
              and D["byAccount"][A]["summary"]["overall"]["battles"] == 7003
              and D["byAccount"][B]["summary"]["overall"]["source"] == "captures"
              and D["byAccount"][A]["baseline"]["battles"] == 7000 and D["byAccount"][B]["baseline"] is None,
              sorted(D["byAccount"][A]))
        check("report: moeSnapshots rows carry acc", D["moeSnapshots"] and all(r.get("acc") for r in D["moeSnapshots"]))
        check("report: lazy.heat is {acc: {geo: {f, sig}}}, lazy.players is {acc: {f, sig}}",
              set(D["lazy"]["heat"]) == {A, B} and D["lazy"]["heat"][A]["29_el_hallouf"]["f"] ==
              "heat-" + A + "-29_el_hallouf.js" and D["lazy"]["players"][B]["f"] == "players-" + B + ".js"
              and "aggregate" not in D and "summary" not in D, sorted(D["lazy"]))
        ldir1 = report_export.lazy_dir()
        pa = read_lazy_js(os.path.join(ldir1, "players-" + A + ".js"))
        pb = read_lazy_js(os.path.join(ldir1, "players-" + B + ".js"))
        check("report: players-<acc>.js carries only that account's players (+ trailing account id)",
              pa[3] == A and pb[3] == B and pa[2]["seen"]["200"]["met"] == 3 and pb[2]["seen"]["200"]["met"] == 2)
        ha = read_lazy_js(os.path.join(ldir1, D["lazy"]["heat"][A]["29_el_hallouf"]["f"]))
        hb = read_lazy_js(os.path.join(ldir1, D["lazy"]["heat"][B]["29_el_hallouf"]["f"]))
        check("report: heat-<acc>-<geo>.js is that account's heat map (+ trailing account id)",
              ha[4] == A and hb[4] == B and ha[3]["battles"] == 3 and hb[3]["battles"] == 2)
        check("report: the day files stay shared (both accounts' battles of a day in one file)",
              all(os.path.isfile(os.path.join(ldir1, k + ".js")) for k in D["lazy"]["days"])
              and sum(d["n"] for d in D["lazy"]["days"].values()) == 5)
        # the account logged in but with no battles yet still gets an entry (and an empty players file)
        accounts.set_current("777")
        D2 = report_export.build_data(report_export._make_plan())
        check("report: the logged-in account without battles is listed (empty byAccount block)",
              [a["id"] for a in D2["accounts"]][-1] == "777" and D2["accounts"][-1]["battles"] == 0
              and D2["byAccount"]["777"]["summary"] == {} and D2["currentAccount"] == "777", D2["accounts"])
        accounts.set_current(A)

        # ---- opening: ?acc= for the browser / app window, dashAcc for the Gameface view ----
        check("ingame_dashboard: the file URL carries ?acc=<id> (digits only)",
              ingame_dashboard._file_url("C:\\r\\index.html", A) == "file:///C:/r/index.html?acc=" + A
              and ingame_dashboard._file_url("C:\\r\\index.html") == "file:///C:/r/index.html"
              and "acc=" not in ingame_dashboard._file_url("C:\\r\\index.html", "1;rm"))
        import webbrowser
        import subprocess as _sp
        opened, popen_calls = [], []
        orig_wb, orig_dbc, orig_popen = webbrowser.open, hotkey._default_browser_command, _sp.Popen
        webbrowser.open = lambda url, *a, **k: opened.append(url) or True
        _sp.Popen = lambda cmd, *a, **k: popen_calls.append(cmd)
        try:
            hotkey._default_browser_command = lambda url: u'"C:\\b\\chrome.exe" --single-argument ' + url
            hotkey._open(os.path.join(root1, "index.html"), A)
            check("hotkey: F9 starts the default browser itself with the loopback URL of the logged-in account's page",
                  len(popen_calls) == 1 and not opened
                  and str(popen_calls[0]).endswith("index.html?acc=" + A) and "http://127.0.0.1:" in str(popen_calls[0]),
                  popen_calls)
            orig_local = hotkey._local_dashboard_url
            try:
                hotkey._local_dashboard_url = lambda acc=None: None
                hotkey._default_browser_command = lambda url: None
                hotkey._open(os.path.join(root1, "index.html"), A)
                check("hotkey: ... or webbrowser with file:// when loopback and registry command are unavailable", len(opened) == 1
                      and opened[0].startswith("file:///") and opened[0].endswith("index.html?acc=" + A), opened)
            finally:
                hotkey._local_dashboard_url = orig_local
            check("hotkey: the registered browser command gets the URL in place of %1 / %L (env vars expanded)",
                  hotkey._fill_browser_command(u'"C:\\x\\c.exe" --single-argument %1', u"file:///a?acc=5")
                  == u'"C:\\x\\c.exe" --single-argument file:///a?acc=5'
                  and hotkey._fill_browser_command(u'"C:\\x\\c.exe" "%L"', u"U") == u'"C:\\x\\c.exe" "U"'
                  and hotkey._fill_browser_command(u'"C:\\x\\c.exe"', u"U") is None)
        finally:
            webbrowser.open, hotkey._default_browser_command, _sp.Popen = orig_wb, orig_dbc, orig_popen
        orig_cfg = config_mod._cfg.get("ingame_dashboard_mode")
        config_mod._cfg["ingame_dashboard_mode"] = "gameface"
        try:
            gameface_widget._prepare_dashboard()
            report_export.wait_lazy(60)
            check("gameface_widget: the view model gets the logged-in account (model.dashAcc -> window.__SC_ACC)",
                  gameface_widget._dash_acc == A and gameface_widget._dash_url, gameface_widget._dash_acc)
        finally:
            config_mod._cfg["ingame_dashboard_mode"] = orig_cfg
            ingame_dashboard.shutdown()
            gameface_widget._dash_url = gameface_widget._dash_acc = None

        # ---- single account, a pruned battle: the old stores are MOVED, nothing is lost ----
        root2 = os.path.join(work, "acc_single")
        os.makedirs(root2)
        os.chdir(root2)
        accounts.reset_for_tests()
        ui_prefs.reset_cache_for_tests()
        recs2 = [_acc_fake_battle(rec, 6001 + i, A, t0 + i * 100, u"Anon" + str(i), u"Maxastish") for i in range(4)]
        idx_old, agg_old = _acc_make_legacy(root2, recs2, extra_agg_battles=250, prune=(6001, 6002))
        storage.maybe_rebuild()
        idx = storage.read_index()
        check("migrate: pruned entries of a single account stay (accGuess from the neighbours) and their stores are "
              "kept as they were (aggregate 254, not 2)",
              len(idx) == 4 and all(e["acc"] == A for e in idx) and sum(1 for e in idx if e.get("accGuess")) == 2
              and storage.read_aggregate(A)["battles"] == 254
              and storage.read_aggregate(A)["schemaVersion"] == storage.AGGREGATE_SCHEMA_VERSION
              and len(storage.read_players_seen(A)) == 4, [(e["id"], e.get("accGuess")) for e in idx])
        d1 = _dir_digest(paths.data_dir())
        storage.maybe_rebuild()
        check("migrate: idempotent in the single-account (move) case too", _dir_digest(paths.data_dir()) == d1)
        # a legacy file that comes back later (an old backup was restored) is archived apart and removed again
        storage._write_json(os.path.join(paths.snapshots_dir(), "_session.json"), {"ts": t0})
        again = migrate_accounts.run()
        arcs = sorted(d for d in os.listdir(paths.data_dir()) if d.startswith(migrate_accounts.ARCHIVE_DIR))
        check("migrate: legacy files that reappear after a finished migration are archived in a new folder and dropped",
              again and len(arcs) == 2 and migrate_accounts._legacy_files() == []
              and os.path.isfile(os.path.join(paths.data_dir(), arcs[1], "snapshots", "_session.json")), arcs)

        # ---- partly wiped: battle files + a stale aggregate but no index (the user deleted index.json) ----
        root3 = os.path.join(work, "acc_partial")
        os.makedirs(root3)
        os.chdir(root3)
        accounts.reset_for_tests()
        recs3 = [_acc_fake_battle(rec, 7001, A, t0, u"x", u"Maxastish"), _acc_fake_battle(rec, 7002, B, t0 + 50, u"AltPlayer")]
        _acc_make_legacy(root3, recs3)
        os.remove(paths.index_file())
        storage.maybe_rebuild()    # no index: nothing can be labelled, the old stores wait / are archived
        check("migrate: no index -> nothing is rewritten wrongly (the index file is not invented)",
              not os.path.isfile(paths.index_file()) or storage.read_index() == [])
        added = storage.reindex_missing()
        if added:
            storage.rebuild_all()
        idx = storage.read_index()
        check("migrate: the lost index comes back from the battle files with each battle's own account",
              added == 2 and sorted((e["id"], e["acc"]) for e in idx) == [("7001", A), ("7002", B)],
              [(e["id"], e.get("acc")) for e in idx])
        storage.maybe_rebuild()
        check("migrate: ... and the per-account stores follow (1 + 1 battles)",
              storage.read_aggregate(A)["battles"] == 1 and storage.read_aggregate(B)["battles"] == 1)

        # ---- save_battle: a live battle goes to its own account's stores, not the logged-in one's ----
        root4 = os.path.join(work, "acc_live")
        os.makedirs(root4)
        os.chdir(root4)
        accounts.reset_for_tests()
        accounts.set_current(B)           # B is logged in now ...
        live = _acc_fake_battle(rec, 8001, A, t0, u"Anon", u"Maxastish")
        live["acc"] = A                   # ... but the battle was A's (results.parse took it from the capture)
        storage.save_battle(live)
        check("storage: a battle is stored under its OWN account, not the logged-in one",
              storage.read_aggregate(A)["battles"] == 1 and storage.read_aggregate(B)["battles"] == 0
              and storage.read_index()[0]["acc"] == A and storage.read_index()[0]["accName"] == u"Maxastish"
              and accounts.known_name(A) == u"Maxastish")
        nameless = _acc_fake_battle(rec, 8002, A, t0 + 10, u"Anon", None)
        nameless.pop("acc", None)
        nameless["personal"]["accountId"] = None
        storage.save_battle(nameless)
        e2 = [e for e in storage.read_index() if str(e["id"]) == "8002"][0]
        check("storage: a record that names no owner gets the logged-in account and is flagged accGuess (never 0)",
              e2["acc"] == B and e2.get("accGuess") is True, e2.get("acc"))
        part = _acc_fake_battle(rec, 8003, A, t0 + 20, u"RandomFake", None, partial=True)
        part["accName"] = u"RandomFake"
        storage.save_battle(part)
        check("accounts: a partial (service-channel) record never replaces the account's known name",
              accounts.known_name(A) == u"Maxastish")

        # ---- capture: the owner is written at avatar ready and survives a later login ----
        main_for_acc = __import__("statcollector.main", fromlist=["_my_account_id"])
        old_acc = main_for_acc._my_account_id
        cap = {"accountId": None}
        main_for_acc._my_account_id = int(A)
        accounts.reset_for_tests()
        try:
            bc._capture_owner(cap, None)
            main_for_acc._my_account_id = int(B)     # the user logs into B afterwards (an early exit is pulled later)
            accounts.set_current(B)
            bc._capture_owner(cap, None)
            check("battle_capture: cap['accountId'] is written once at avatar ready and never overwritten",
                  cap["accountId"] == A, cap)
        finally:
            main_for_acc._my_account_id = old_acc
            accounts.reset_for_tests()
    finally:
        os.chdir(old_cwd)
        accounts.reset_for_tests()
        ui_prefs.reset_cache_for_tests()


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
    # the retired Lesta API keys of an older install are dropped from config.json at the next load
    old_cfg = dict(config.DEFAULTS)
    old_cfg["application_id"] = "MY_OWN_KEY"
    old_cfg["api_base"] = "https://api.tanki.su"
    old_cfg["enable_api_lookups"] = True
    with open(cfg_path, "wb") as fh:
        fh.write(json.dumps(old_cfg, indent=4, sort_keys=True, ensure_ascii=False).encode("utf-8"))
    cfg2 = config.load()
    with io.open(cfg_path, "r", encoding="utf-8") as fh:
        persisted = json.loads(fh.read())
    check("config: retired Lesta API keys are dropped from memory and from config.json",
          "application_id" not in cfg2 and not any(k in persisted for k in ("application_id", "api_base", "enable_api_lookups")),
          sorted(persisted.keys()))
    check("config: no api_enabled() any more", not hasattr(config, "api_enabled"))

    # ---- the new-version check (task R4): versions by numbers, the state machine of the example, silence without a network ----
    from statcollector import update_check as uc
    check("update_check: versions are compared by the numbers (0.3.10 > 0.3.9, v-prefix, equal is not newer)",
          uc.is_newer("0.3.10", "0.3.9") and not uc.is_newer("0.3.9", "0.3.10") and not uc.is_newer("v0.3.129", "0.3.129")
          and uc.is_newer("1.0", "0.9.9") and uc.parse_version("v0.3.129") == (0, 3, 129) and uc.parse_version("beta") is None)
    calls = []

    def _release(tag, **kw):
        d = {"tag_name": tag, "html_url": "https://github.com/Maxastish/mt-stat-collector/releases/tag/" + tag}
        d.update(kw)
        return json.dumps(d).encode("utf-8")
    real_fetch = uc._fetch
    try:
        uc._fetch = lambda: (calls.append(1), _release("v99.0.0"))[1]
        st = uc.check_now()
        check("update_check: a newer release is offered with its page", st["available"] and st["latest"] == "99.0.0"
              and st["url"].endswith("/v99.0.0") and st["enabled"], st)
        st = uc.later()
        check("update_check: remind later - silent for the rest of this start", not st["available"] and st["latest"] == "99.0.0", st)
        uc._snoozed = False    # "the next start"
        check("update_check: ... and offered again at the next start", uc.status()["available"])
        st = uc.skip_this_version()
        check("update_check: don't remind - silent for this version", not st["available"])
        uc._fetch = lambda: _release("v99.0.1")
        st = uc.check_now()
        check("update_check: ... but a newer one is offered again", st["available"] and st["latest"] == "99.0.1", st)
        uc._fetch = lambda: _release("v99.0.2", draft=True)
        check("update_check: a draft release is ignored", uc.check_now()["latest"] == "99.0.1")
        uc._fetch = lambda: None
        check("update_check: no network - nothing changes, no error", uc.check_now()["latest"] == "99.0.1")
        uc._fetch = lambda: b"not json"
        check("update_check: a broken answer is ignored", uc.check_now()["latest"] == "99.0.1")
        uc._fetch = lambda: _release("v99.0.3", html_url="https://evil.example/x")
        check("update_check: a foreign page url is replaced by the releases page",
              uc.check_now()["url"] == uc.RELEASES_PAGE)
        st = uc.set_enabled(False)
        n0 = len(calls)
        uc._started = False
        check("update_check: switched off - nothing offered and no request is started",
              not st["available"] and not st["enabled"] and uc.check_async() is False and len(calls) == n0)
        uc.set_enabled(True)
        uc._started = False
        uc._fetch = lambda: (calls.append(1), _release("v99.0.3"))[1]
        import time as _t
        st0 = uc._read_state(); st0["lastCheck"] = int(_t.time()); uc._write_state(st0)
        check("update_check: a fresh answer on disk means no new request at this start", uc.check_async() is False)
    finally:
        uc._fetch = real_fetch
        uc._snoozed = False
        uc._started = False
        uc.set_enabled(True)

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

    # results.py reads expected.get() fresh on every battle (not a cached
    # copy handed out once at startup), so a background refresh landing a
    # fuller table just works without any repush mechanism - confirmed
    # directly: load() updates module-level _cached, get() always reads it.
    # (lesta_api.py/snapshot.py's old set_expected()/_repush() dance, which
    # this used to test, was specific to lesta_api's own per-tank WN8 calc -
    # removed along with it, see archive/lesta_api.py.)
    fuller = wn8mod.ExpectedValues({1: {"damage": 100.0, "def": 1.0, "frag": 1.0, "spot": 1.0, "win": 50.0},
                                     2: {"damage": 200.0, "def": 1.0, "frag": 1.0, "spot": 1.0, "win": 50.0}})
    expected._cached = fuller
    check("expected: get() reflects a freshly-loaded table immediately",
          expected.get() is fuller)

    payload = load_json("tests/sample_result.json")
    capture = load_json("tests/sample_arena.json")
    rec = results_mod.parse(payload, seed, capture=capture, my_account_id=100)
    check("results: record built", rec is not None)
    check("results: win detected", rec["result"] == "win", rec["result"])
    check("results: my damage", rec["personal"]["damage"] == 2400)
    # "Серебро" must be the *net* amount after auto-repair/reload/re-equip
    # costs, not just the gross reward - confirmed from a real payload dump
    # (2026-09) where factualCredits alone (38280) still didn't subtract a
    # real battle's autoRepairCost=13488/autoLoadCost=[96680,0]/autoEquipCost
    # =[20000,0,0]. Sample fixture: factualCredits=47600, autoRepairCost=1200,
    # autoLoadCost=[800,0] -> net 45600.
    check("results: credits is net of repair/reload/re-equip costs",
          rec["personal"]["credits"] == 45600, rec["personal"]["credits"])
    check("results: creditsEarned is the gross (pre-repair) reward",
          rec["personal"]["creditsEarned"] == 47600, rec["personal"]["creditsEarned"])
    check("results: creditsSpent sums repair+reload+re-equip",
          rec["personal"]["creditsSpent"] == 2000, rec["personal"]["creditsSpent"])
    check("results: _credits_net handles list-valued cost fields directly",
          results_mod._credits_net({"credits": 10000, "autoRepairCost": 3000,
                                     "autoLoadCost": [1000, 500], "autoEquipCost": [200]}) == 5300)
    check("results: my tier via hint", rec["personal"]["vehicle"]["tier"] == 5)
    check("results: personal vehicle carries its raw typeCompDescr (for "
          "moe_snapshot.capture_tank_soon)",
          rec["personal"]["vehicle"]["typeCompDescr"] == 81, rec["personal"]["vehicle"])
    check("results: battle WN8 computed", rec["personal"]["wn8"] is not None, rec["personal"]["wn8"])
    check("results: mark of mastery", rec["personal"]["markOfMastery"] == 4)
    # "marks on gun" (отметки на орудии) is a *different* rolling percentile
    # system from markOfMastery (65/85/95% accuracy percentile, not overall
    # battle performance) - confirmed real field name from a real payload
    # dump. Unlike markOfMastery there's no "prev" sibling from WG, so any
    # delta has to come from our own battle history, not the payload.
    check("results: marks on gun captured", rec["personal"]["marksOnGun"] == 2, rec["personal"]["marksOnGun"])

    # real bug (2026-09, confirmed from 40+ real battles across 9 different
    # maps): winter/event map variants (geometry ending "_wt") have no
    # "#arenas:<geometry>/name" localization key, so the old hand-built
    # i18n guess fell back to the raw unresolved key string as the map's
    # displayed "name" ("11_murovanka_wt/name" shown literally in the
    # dashboard). ArenaType's own .name attribute (same __getattr__ pattern
    # already confirmed working for .gameplayName) is resolved from
    # whatever key the map's own XML config actually specifies, which
    # correctly points a variant at its base map's name - _map_info() must
    # read that instead of guessing.
    class _FakeArenaTypeCfg(object):
        geometryName = "11_murovanka_wt"
        gameplayName = "ctf"
        name = u"Мурованка"

    class _FakeArenaTypeModule(object):
        g_cache = {123: _FakeArenaTypeCfg()}

    sys.modules["ArenaType"] = _FakeArenaTypeModule()
    try:
        geometry, gameplay, map_name = results_mod._map_info(123)
        check("results: _map_info reads ArenaType's own .name instead of guessing an i18n key",
              map_name == u"Мурованка", map_name)
        check("results: _map_info still reads geometry/gameplay correctly alongside the fix",
              geometry == "11_murovanka_wt" and gameplay == "ctf", (geometry, gameplay))
    finally:
        del sys.modules["ArenaType"]
    check("results: achievements parsed", len(rec["personal"]["achievements"]) == 2)
    # reverse-engineered from a real third-party mod's decompiled source:
    # achievements should resolve from "dossierPopUps" (recordIdx -> a
    # (section, name) tuple via dossiers2.custom.records.DB_ID_TO_RECORD),
    # not the raw "achievements" id list. That module only exists inside a
    # real client, so outside of one this must degrade gracefully back to
    # the old "achievements" array rather than losing data or crashing.
    dpu_result = results_mod._achievements_from_pop_ups([(1614, 1), (521, 1)])
    check("results: _achievements_from_pop_ups degrades to None outside a real client",
          dpu_result is None, dpu_result)
    veh_with_pop_ups = {"achievements": ["warrior"], "dossierPopUps": [(1614, 1)]}
    check("results: _achievements falls back to the achievements array when dossierPopUps can't resolve",
          len(results_mod._achievements(veh_with_pop_ups)) == 1,
          results_mod._achievements(veh_with_pop_ups))
    ikilled = [k["name"] for k in rec["iKilled"]]
    check("results: i killed Vrag1", ikilled == ["Vrag1"], ikilled)
    check("results: killed me by Vrag2", rec["killedMeBy"] and rec["killedMeBy"]["name"] == "Vrag2",
          rec.get("killedMeBy"))
    # the game exposes both the (possibly anonymizer-faked) displayed name
    # and the real account name separately - only report realName when it
    # actually differs, so a de-anonymized badge can be shown on the
    # dashboard for exactly those players.
    check("results: killed me by exposes the real name behind an anonymizer fake",
          rec["killedMeBy"].get("realName") == "RealVrag2", rec["killedMeBy"])
    t1 = rec["teams"]["1"]["tierHistogram"]
    check("results: team1 tier histogram", t1.get("5") == 1 and t1.get("7") == 1, t1)
    check("results: enemy team has 3", len(rec["teams"]["2"]["players"]) == 3)
    vrag2_row = [x for x in rec["teams"]["2"]["players"] if x["accountId"] == 201][0]
    check("results: roster entry also exposes the real name behind an anonymizer fake",
          vrag2_row.get("realName") == "RealVrag2", vrag2_row)
    vrag1_row = [x for x in rec["teams"]["2"]["players"] if x["accountId"] == 200][0]
    check("results: roster realName is None when name isn't anonymized",
          vrag1_row.get("realName") is None, vrag1_row)
    me_row = [x for x in rec["teams"]["1"]["players"] if x["accountId"] == 100][0]
    check("results: roster damage joined (vehicles keyed by vehicleID)",
          me_row["damage"] == 2400 and me_row["frags"] == 1, me_row)
    ally = [x for x in rec["teams"]["1"]["players"] if x["accountId"] == 101][0]
    check("results: roster survived flag", ally["survived"] is True and me_row["survived"] is False)
    check("results: roster assist summed", me_row["assist"] == 620, me_row["assist"])

    # every player's vehicle block (not just "me") carries a raw achievement
    # id list - resolve it the same DB_ID_TO_RECORD way, just without a
    # dossierPopUps value (real payload dump, 2026-09: other players only
    # ever have the plain id list, never dossierPopUps).
    check("results: other players' achievements resolve from the raw id list",
          vrag1_row.get("achievements") == [{"id": 521, "name": None, "icon": None}],
          vrag1_row.get("achievements"))
    check("results: roster player with no achievements gets an empty list",
          me_row.get("achievements") == [], me_row.get("achievements"))

    # per-player death time, sourced from capture["kills"] (battle_capture.py)
    # rather than the post-battle payload - sample_arena.json has a kill at
    # t=18.0 for account 200 (mine=true) and t=26.0 for account 100 (me,
    # iDied=true). Account 201 has deathReason=1 in the payload (didn't
    # survive) but no matching capture["kills"] entry - deathAt must be None
    # rather than guessed, since _survived() is the actual source of truth
    # for whether they died at all.
    check("results: my own death time from the kill feed", me_row.get("deathAt") == 26.0, me_row)
    check("results: enemy death time from the kill feed", vrag1_row.get("deathAt") == 18.0, vrag1_row)
    check("results: death time is None without a matching kill-feed entry",
          vrag2_row.get("deathAt") is None and vrag2_row.get("survived") is False, vrag2_row)
    check("results: no death time recorded for a survivor", ally.get("deathAt") is None, ally)

    # real gap (task "death time missing for anonymized players", 2026-10):
    # account 202 has WG's "скрыть боевую статистику" enabled, so
    # sample_arena.json's vehicleIdToAccount never got an entry for its
    # vehicle (vid 702) during the live battle - the exact same accountDBID=0
    # situation battle_capture._refresh_roster hits for real,
    # which is why the kill-feed entry for that death only has victimVid, not
    # a resolved victimAcc. results._death_time_by_acc() must fall back to
    # id_to_account (built from the post-battle "vehicles" payload, which is
    # never anonymized) to still recover t=30.0 for this account instead of
    # losing it the way the live-only resolution would.
    vrag3_row = [x for x in rec["teams"]["2"]["players"] if x["accountId"] == 202][0]
    check("results: death time recovered for an anonymized victim via post-battle vehicle id",
          vrag3_row.get("deathAt") == 30.0, vrag3_row)
    check("results: anonymized victim's real name still resolves normally",
          vrag3_row.get("realName") == "RealVrag3", vrag3_row)

    # my_team must not fall back to capture["team"] (BigWorld's live player.team,
    # which can use a different base/convention than the "1"/"2" strings used
    # everywhere else) when the personal/avatar team fields are missing but the
    # arena vehicles dict - which shares that same "1"/"2" convention - has it.
    payload_no_team = json.loads(json.dumps(payload))
    del payload_no_team["personal"]["avatar"]["team"]
    del payload_no_team["personal"]["81"]["team"]
    capture_wrong_team = dict(capture)
    capture_wrong_team["team"] = 0  # deliberately conflicting/wrong-convention value
    rec_team_fallback = results_mod.parse(payload_no_team, seed, capture=capture_wrong_team, my_account_id=100)
    check("results: my_team prefers vehicles dict over stale capture[team]",
          rec_team_fallback["myTeam"] == 1, rec_team_fallback["myTeam"])
    check("results: prebattleId captured", ally["prebattleId"] == 55)
    check("results: spawn captured", rec["spawn"]["point"] == 1 and rec["spawn"]["pos"][0] == 120.5)
    # spawn.pos must go through the same orientation fix as route/kills - a
    # real battle showed route[0]'s z as the exact negation of spawn.pos's z
    # (same physical spot, so that's what a missing flip on one of them looks
    # like). Raw sample_arena.json spawnPos z is -230.1, same as route[0]'s
    # raw z, so both must flip to +230.1 identically.
    check("results: spawn.pos gets the same orientation fix as the route",
          rec["spawn"]["pos"][2] == rec["stream"]["route"][0][2] == 230.1,
          (rec["spawn"]["pos"], rec["stream"]["route"][0]))

    # map-orientation correction - world Z runs opposite to the minimap
    # image's vertical axis on every map checked so far (Pearl River,
    # Himmelsdorf, Monastery all reported the same top/bottom mirror live),
    # so flipZ is now the *default* for every geometry, not a per-map guess.
    # `rec` above used "29_el_hallouf" (not in the override table) - confirm
    # its route got the default flip applied (raw z=-230.1 -> stored 230.1).
    check("results: default orientation flips Z for an unlisted map",
          rec["stream"]["route"][0][2] == 230.1, rec["stream"]["route"][0])

    # ally/enemy positions ("purely from the map markers" - allies always
    # visible, enemies only while spotted) go through the same orientation
    # fix as the player's own route, keyed by accountId.
    ally101 = rec["stream"]["allyRoutes"]["101"][0]
    check("results: ally route captured and oriented", ally101 == [5.0, 90.0, 170.0], ally101)
    enemy200 = rec["stream"]["enemySpots"]["200"][0]
    check("results: enemy spot captured and oriented", enemy200 == [18.0, 48.0, 58.0], enemy200)

    # base/capture-point positions (ArenaType.teamBasePositions/controlPoints,
    # confirmed from a current decompiled client source - a genuinely
    # different attribute from teamSpawnPoints despite the similar name) get
    # the same orientation fix as everything else in the stream.
    bases = rec["stream"]["bases"]
    check("results: team bases captured, oriented, and tagged by team",
          bases == [{"team": 1, "id": 0, "pos": [50.0, 400.0]},
                    {"team": 2, "id": 0, "pos": [-50.0, -400.0]}], bases)
    neutral = rec["stream"]["neutralPoints"]
    check("results: neutral control point captured and oriented",
          neutral == [[0.0, 50.0]], neutral)

    # bonusType 43/gameplay="comp7" showed up in real data (2026-09) completely
    # unmapped, falling back to raw "comp7" / "Бой #43" labels. User calls
    # this mode "Натиск" in their client, same label as bonusType 41.
    check("results: Comp7 battleType mapped", results_mod._BONUS_TYPE_RU.get(43) == u"Натиск")
    check("results: Comp7 gameplay mapped", results_mod._GAMEPLAY_RU.get("comp7") == u"Натиск")
    check("results: bonusType 50 mapped to Полигон", results_mod._BONUS_TYPE_RU.get(50) == u"Полигон")

    # bug report (2026-10-01, "в Натиске не показываются очки"): Натиск
    # rating points were never captured at all - only the ordinary damage/
    # frags/xp fields every mode shares. Field names taken from a real,
    # working open-source mod (github.com/wotstat/wotstat-analytics) since
    # this project's own real payload dumps happen to all be from ordinary
    # random battles, not a real Натиск one yet - see _comp7_block()'s
    # docstring for the diagnostic dump that verifies this on the next
    # real occurrence.
    check("results: an ordinary battle (no comp7 fields in avatar) has no comp7 block",
          rec["personal"]["comp7"] is None, rec["personal"]["comp7"])
    comp7_block = results_mod._comp7_block({"comp7RatingDelta": 34, "comp7Rating": 5200,
                                            "comp7QualBattleIndex": 2, "comp7QualActive": True})
    check("results: _comp7_block computes rating as pre-battle rating + delta",
          comp7_block == {"ratingDelta": 34, "rating": 5234, "qualBattleIndex": 2, "qualActive": True},
          comp7_block)
    check("results: _comp7_block is None when comp7RatingDelta is absent (not a Натиск battle)",
          results_mod._comp7_block({"someOtherField": 1}) is None)
    check("results: _comp7_block is None for an empty/missing avatar",
          results_mod._comp7_block({}) is None and results_mod._comp7_block(None) is None)

    # bonusType 21/52 showed up in real data (2026-09, 5 and 52 battles
    # respectively) falling back to the raw "Бой #21"/"Бой #52" labels -
    # confirmed in game real names.
    check("results: bonusType 21 mapped to Наступление (no '(клан)')",
          results_mod._BONUS_TYPE_RU.get(21) == u"Наступление")
    check("results: bonusType 52 mapped to Ваффентрагер (shortened)",
          results_mod._BONUS_TYPE_RU.get(52) == u"Ваффентрагер")
    check("results: bonusType 29 / 100 mapped to Стальной охотник / Сценарии",
          results_mod._BONUS_TYPE_RU.get(29) == u"Стальной охотник" and results_mod._BONUS_TYPE_RU.get(100) == u"Сценарии")
    check("results: bonusType 53 mapped to Алаид Б",
          results_mod._BONUS_TYPE_RU.get(53) == u"Алаид Б")

    # a per-map override fully replaces the default rather than adding to it.
    results_mod._MAP_ORIENTATION["_selftest_rotated"] = {"swapXZ": True, "flipZ": True}
    try:
        rec_rot = results_mod.parse(dict(payload), seed,
                                    capture=dict(capture, geometry="_selftest_rotated"),
                                    my_account_id=100)
    finally:
        del results_mod._MAP_ORIENTATION["_selftest_rotated"]
    b = rec_rot["stream"]["mapBounds"]
    check("results: oriented bounds swap+flip", b == [[-500.0, -500.0], [500.0, 500.0]], b)
    r0 = rec_rot["stream"]["route"][0]
    check("results: oriented route point", r0[1] == -230.1 and r0[2] == -120.5, r0)
    k0 = rec_rot["stream"]["kills"][0]
    check("results: oriented kill position", k0["victimPos"] == [-60.0, -50.0], k0["victimPos"])

    # ---- battle_capture: mapBounds extraction -----------------------------
    from statcollector import battle_capture as bc

    class _Vec2(object):
        def __init__(self, x, z):
            self._v = (x, z)
        def __len__(self):
            return 2
        def __getitem__(self, i):
            return self._v[i]

    class _Vec3(object):
        # BigWorld-style (x, y, z) vector, as seen on hillier maps
        def __init__(self, x, y, z):
            self._v = (x, y, z)
        def __len__(self):
            return 3
        def __getitem__(self, i):
            return self._v[i]

    class _ArenaType(object):
        def __init__(self, bb):
            self.boundingBox = bb

    xz = bc._xz(_Vec3(100.0, 9.0, -200.0))
    check("battle_capture: _xz drops y from Vector3", xz == (100.0, -200.0), xz)
    xz2 = bc._xz(_Vec2(50.0, -50.0))
    check("battle_capture: _xz reads Vector2 as (x,z)", xz2 == (50.0, -50.0), xz2)

    bb3 = bc._bounding_box(_ArenaType((_Vec3(-500.0, 0.0, -500.0), _Vec3(500.0, 40.0, 500.0))))
    check("battle_capture: bounding box from Vector3 pair (regression)",
          bb3 == [[-500.0, -500.0], [500.0, 500.0]], bb3)
    bb_none = bc._bounding_box(_ArenaType(None))
    check("battle_capture: bounding box None when attr missing", bb_none is None)

    # ArenaType.teamBasePositions (tuple-by-team of {baseId: Vector2}) and
    # .controlPoints (flat list of Vector2, for an unteamed/neutral point) -
    # confirmed real attributes from a current decompiled client source,
    # genuinely distinct from teamSpawnPoints despite the similar name.
    # One base id per team here so dict iteration order can't make this test
    # flaky on Python 2.7 (plain dicts there aren't insertion-ordered).
    class _FakeArenaTypeWithBases(object):
        teamBasePositions = ({0: _Vec2(10.0, -20.0)}, {0: _Vec2(-10.0, 20.0)})
        controlPoints = [_Vec2(0.0, 0.0)]

    base_positions = bc._read_base_positions(_FakeArenaTypeWithBases())
    check("battle_capture: _read_base_positions reads per-team bases and the neutral point",
          base_positions == {"bases": [{"team": 1, "id": 0, "pos": [10.0, -20.0]},
                                        {"team": 2, "id": 0, "pos": [-10.0, 20.0]}],
                              "neutral": [[0.0, 0.0]]},
          base_positions)
    empty_bases = bc._read_base_positions(_ArenaType(None))
    check("battle_capture: _read_base_positions degrades gracefully without those attrs",
          empty_bases == {"bases": [], "neutral": []}, empty_bases)

    class _Player(object):
        def __init__(self, groups):
            class _AT(object):
                pass
            at = _AT()
            at.teamSpawnPoints = groups
            class _Arena(object):
                pass
            arena = _Arena()
            arena.arenaType = at
            self.arena = arena

    groups = [
        [(-100.0, 0.0, -100.0), (-90.0, 0.0, -80.0), (-80.0, 0.0, -60.0)],
        [(100.0, 0.0, 100.0), (90.0, 0.0, 80.0)],
    ]
    p = bc._spawn_point_number(_Player(groups), (-89.0, 0.0, -79.0), 0)
    check("battle_capture: spawn point is index within own team, not team number",
          p == 2, p)
    p2 = bc._spawn_point_number(_Player(groups), (91.0, 0.0, 79.0), 1)
    check("battle_capture: spawn point resets index per team", p2 == 2, p2)

    # kill-feed position falls back to the last-sampled position when the
    # entity is already gone (BigWorld.entity() unavailable outside the
    # client, so _entity_xz_live is always None here - exactly the failure
    # mode a just-destroyed vehicle hits in a real battle)
    cap_kf = {"lastPos": {"700": [12.3, -45.6]}}
    xz_live_missing = bc._entity_xz(cap_kf, 700)
    check("battle_capture: kill position falls back to lastPos cache",
          xz_live_missing == [12.3, -45.6], xz_live_missing)
    xz_uncached = bc._entity_xz(cap_kf, 999)
    check("battle_capture: kill position is None when neither source has it",
          xz_uncached is None, xz_uncached)

    # _capture_spawn() is called from a one-shot 3s timer *and* from every
    # onArenaPeriodChange (there are several per battle: WAITING->BATTLE,
    # BATTLE->AFTERBATTLE, ...) - without a first-write-wins guard, the final
    # period change at the end of the match overwrites spawnPos with the
    # player's death/end-of-battle position. Confirmed from a real Fjords
    # battle dump: spawn.pos matched the *last* route point instead of the
    # first. The guard short-circuits before touching BigWorld, so it's
    # testable without a live client.
    spawn_uid = 424242
    bc._captures[spawn_uid] = {"spawnPos": [1.0, 2.0, 3.0], "spawnPoint": 1, "team": 1}
    bc._current_uid = spawn_uid
    bc._capture_spawn()
    check("battle_capture: spawn capture does not overwrite on a later period change",
          bc._captures[spawn_uid]["spawnPos"] == [1.0, 2.0, 3.0], bc._captures[spawn_uid]["spawnPos"])
    del bc._captures[spawn_uid]
    bc._current_uid = None

    # BigWorld.player() in-battle turned out unreliable for resolving "my
    # account id" - a real battle logged playerVehicleID=u'0' for the whole
    # match because of it. main._my_account_id is resolved the same way but
    # while in the garage (confirmed reliable there - results.parse() relies
    # on it to find "me" in the post-battle payload), so it must win here.
    main_mod_for_acc = __import__("statcollector.main", fromlist=["_my_account_id"])
    main_mod_for_acc._my_account_id = 999999
    try:
        check("battle_capture: _my_account_id prefers the garage-resolved value",
              bc._my_account_id(None) == 999999)
    finally:
        main_mod_for_acc._my_account_id = None

    # an even earlier onArenaPeriodChange can read the vehicle's position
    # before it's actually placed, getting a (0,0,0) placeholder instead of
    # None - confirmed from a real v0.2.7 battle where spawn.pos was exactly
    # [0,0,0]. _is_origin() is what lets _capture_spawn() reject that instead
    # of locking it in as the "first" write.
    check("battle_capture: _is_origin flags an exact-zero position",
          bc._is_origin([0.0, 12.3, 0.0]) is True)
    check("battle_capture: _is_origin ignores y (only x/z matter for spawn)",
          bc._is_origin([0.001, 999.0, -0.001]) is True)
    check("battle_capture: _is_origin does not flag a real position",
          bc._is_origin([22.3, 0.0, 343.1]) is False)
    # real data (2026-09) showed ~22% of standard battles still ending up
    # with spawn.pos=[0,0,0] despite the guard above - a pos like (0.02, y,
    # -0.03) used to pass the old 0.01 threshold as "not origin" but then
    # round(pos, 1) collapses it to exactly 0.0 anyway. Threshold widened to
    # 0.05 to match the 1-decimal rounding step used when writing spawnPos.
    check("battle_capture: _is_origin catches a position that would round to zero",
          bc._is_origin([0.02, 5.0, -0.03]) is True)

    # real data (2026-09) showed enemySpots heat-maps came back completely
    # empty on every 7v7 battle (Comp7, Вылазка) while allyRoutes populated
    # fine, whereas standard 15v15 battles worked - arena.vehicles apparently
    # doesn't list the full enemy roster right away in every mode. Fixed by
    # re-reading arena.vehicles every tick instead of once at onAvatarReady,
    # so an enemy vehicle id that only shows up in a later snapshot (first
    # time it's actually spotted) still gets added to vehicleIdToAccount/Team.
    class _FakeArena(object):
        pass
    class _FakePlayer(object):
        def __init__(self, vehicles):
            a = _FakeArena()
            a.vehicles = vehicles
            self.arena = a
    cap_roster = bc._new_capture()
    p1 = _FakePlayer({100: {"accountDBID": 1, "team": "1"}})
    bc._refresh_roster(cap_roster, p1)
    check("battle_capture: _refresh_roster picks up the initial roster",
          cap_roster["vehicleIdToTeam"].get("100") == "1", cap_roster["vehicleIdToTeam"])
    p2 = _FakePlayer({100: {"accountDBID": 1, "team": "1"},
                       200: {"accountDBID": 2, "team": "2"}})
    bc._refresh_roster(cap_roster, p2)
    check("battle_capture: _refresh_roster picks up an enemy revealed on a later tick",
          cap_roster["vehicleIdToTeam"].get("200") == "2", cap_roster["vehicleIdToTeam"])

    # real data (2026-09) showed arena.vehicles can contain an entry with
    # accountDBID literally 0 (mostly seen in Comp7/Натиск battles) - the
    # old `is None` check let it straight through into vehicleIdToAccount,
    # where it then polluted allyRoutes/enemySpots under a fake "player 0"
    # for the whole match. Real accountDBIDs are always positive, so this
    # must be filtered like a missing account, not treated as a real one.
    cap_zero = bc._new_capture()
    p3 = _FakePlayer({100: {"accountDBID": 1, "team": "1"},
                       300: {"accountDBID": 0, "team": "2", "vehicleType": None}})
    bc._refresh_roster(cap_zero, p3)
    check("battle_capture: _refresh_roster drops a vehicle with accountDBID=0",
          "300" not in cap_zero["vehicleIdToAccount"], cap_zero["vehicleIdToAccount"])
    check("battle_capture: _refresh_roster still keeps a real account alongside it",
          cap_zero["vehicleIdToAccount"].get("100") == "1", cap_zero["vehicleIdToAccount"])

    # "mark ordinary shots on the route map" (task #18 re-scope, 2026-10):
    # g_playerEvents.onShowShooterTracer(shooter, gunIndex) fires from a real,
    # documented client method (Avatar.showTracer, confirmed against
    # wotstat/wot-src's mt-ru branch) every time a shell tracer starts -
    # scoped here to the controlling player's own vehicle only (see
    # _on_show_shooter_tracer's own comment for why "every player's shots"
    # isn't attempted yet). shooter is a live entity object (has .id/.position
    # directly), so this handler needs no BigWorld import and is directly
    # testable with a plain fake object, same style as _refresh_roster's fake
    # player above.
    class _FakeShooter(object):
        def __init__(self, vid, pos):
            self.id = vid
            self.position = pos

    shot_uid = 777777
    bc._captures[shot_uid] = bc._new_capture()
    bc._captures[shot_uid]["playerVehicleID"] = 100
    bc._current_uid = shot_uid
    bc._battle_start_mono = time.time() - 12.3

    bc._on_show_shooter_tracer(_FakeShooter(100, (10.0, 5.0, -20.0)), 0)
    shots = bc._captures[shot_uid]["shots"]
    check("battle_capture: own shot recorded with position",
          len(shots) == 1 and shots[0][1:] == [10.0, -20.0], shots)
    check("battle_capture: own shot timestamp is seconds since battle start",
          shots and 12.0 < shots[0][0] < 12.6, shots)

    bc._on_show_shooter_tracer(_FakeShooter(200, (1.0, 1.0, 1.0)), 0)
    check("battle_capture: another vehicle's shot is not captured (v1 is own-shots-only)",
          len(bc._captures[shot_uid]["shots"]) == 1, bc._captures[shot_uid]["shots"])

    bc._on_show_shooter_tracer(_FakeShooter(100, (0.0, 0.0, 0.0)), 0)
    check("battle_capture: a second own shot (even at the origin) is still captured",
          len(bc._captures[shot_uid]["shots"]) == 2, bc._captures[shot_uid]["shots"])

    class _NoIdShooter(object):
        position = (0.0, 0.0, 0.0)
    bc._on_show_shooter_tracer(_NoIdShooter(), 0)
    check("battle_capture: a shooter missing .id entirely does not raise or get captured",
          len(bc._captures[shot_uid]["shots"]) == 2, bc._captures[shot_uid]["shots"])

    # storage-size guard: a shot happens far more often than a kill (hundreds
    # per battle across all players, dozens even for just one vehicle) - the
    # cap must actually stop growth, not just slow it.
    bc._captures[shot_uid]["shots"] = [[0.0, 0.0, 0.0]] * bc._cap_setting("shots_max_points", 200, bc._SHOTS_FLOOR)
    bc._on_show_shooter_tracer(_FakeShooter(100, (5.0, 0.0, 5.0)), 0)
    check("battle_capture: own-shot capture stops at the configured max (shots_max_points)",
          len(bc._captures[shot_uid]["shots"]) == bc._cap_setting("shots_max_points", 200, bc._SHOTS_FLOOR), len(bc._captures[shot_uid]["shots"]))

    del bc._captures[shot_uid]
    bc._current_uid = None

    bc._on_show_shooter_tracer(_FakeShooter(100, (1.0, 1.0, 1.0)), 0)  # no active capture - must not raise

    # a battle whose results haven't arrived yet (e.g. left before the arena
    # actually finished) must NOT have its capture forgotten - other mods
    # show a "previous battle finished" toast even after queueing into a new
    # one, so WoT does deliver these deferred results eventually, and
    # _handle() needs battle_capture.get(uid) to still find this capture to
    # enrich the record whenever that happens. _check_abandoned_battle() is
    # diagnostic-only: note it once, don't touch the capture, don't repeat.
    from statcollector import main as main_mod
    abandoned_uid = 555555
    bc._captures[abandoned_uid] = {"arenaUniqueID": abandoned_uid, "geometry": "05_prohorovka"}
    bc._current_uid = abandoned_uid
    main_mod._check_abandoned_battle()
    check("main: abandoned battle capture is NOT forgotten (deferred results may still enrich it)",
          bc.latest() is not None and bc.latest()["arenaUniqueID"] == abandoned_uid, bc.latest())
    check("main: abandoned battle gets warned about once",
          abandoned_uid in main_mod._warned_arenas)
    main_mod._check_abandoned_battle()  # must not error / re-warn on a second garage visit
    check("main: abandoned battle capture still intact after a second check",
          bc.latest() is not None, bc.latest())
    bc._current_uid = None
    del bc._captures[abandoned_uid]

    # real bug (2026-09, "опять не показываются бои из которых вышел до конца
    # боя"): _check_abandoned_battle() used to only ever inspect
    # battle_capture.latest() (== _captures[_current_uid]). Leaving battle A
    # early, then playing battle B to completion, moves _current_uid to B -
    # A is still sitting in _captures unresolved but latest() can never see
    # it again, so it silently stopped being retried forever. Fixed by
    # walking every battle_capture.pending() uid instead of just the current
    # one, and by retrying the pull every garage visit (not just once).
    pull_calls = []
    orig_pull = main_mod._try_pull_battle_results
    main_mod._try_pull_battle_results = lambda uid: pull_calls.append(uid)
    try:
        uid_a, uid_b = 111111, 222222
        bc._captures[uid_a] = {"arenaUniqueID": uid_a, "geometry": "05_prohorovka"}
        bc._captures[uid_b] = {"arenaUniqueID": uid_b, "geometry": "28_desert"}
        bc._current_uid = uid_b  # simulates: left A early, then played B to completion
        main_mod._check_abandoned_battle()
        check("main: _check_abandoned_battle pulls an older abandoned arena, "
              "not just the current one", uid_a in pull_calls, pull_calls)
        check("main: _check_abandoned_battle also pulls the current one if still unresolved",
              uid_b in pull_calls, pull_calls)
        pull_calls[:] = []
        main_mod._check_abandoned_battle()
        check("main: a still-unresolved arena keeps getting retried on later garage visits "
              "(not just warned once and dropped)", uid_a in pull_calls, pull_calls)
    finally:
        main_mod._try_pull_battle_results = orig_pull
        bc._captures.pop(uid_a, None)
        bc._captures.pop(uid_b, None)
        bc._current_uid = None
        main_mod._warned_arenas.discard(uid_a)
        main_mod._warned_arenas.discard(uid_b)

    # the "mod loaded" greeting must fire again for a *different* account
    # (switching server without exiting the client re-fires onAccountShowGUI
    # for a new account id), not just once per process - a plain one-shot
    # boolean flag never re-greets after the first garage visit ever
    # (confirmed report: no toast after a mid-session server switch).
    main_mod._greeted_account_id = None
    greet_calls = []
    orig_greet, orig_resolve = main_mod._greet, main_mod._resolve_account_id
    main_mod._greet = lambda: greet_calls.append(main_mod._my_account_id)
    try:
        main_mod._resolve_account_id = lambda: 111
        main_mod._on_account_show_gui()
        check("main: greets on the first garage visit for an account",
              greet_calls == [111], greet_calls)
        main_mod._on_account_show_gui()
        check("main: does not re-greet the same account",
              greet_calls == [111], greet_calls)
        main_mod._resolve_account_id = lambda: 222
        main_mod._on_account_show_gui()
        check("main: greets again after switching to a different account (server switch)",
              greet_calls == [111, 222], greet_calls)
    finally:
        main_mod._greet, main_mod._resolve_account_id = orig_greet, orig_resolve
        main_mod._greeted_account_id = None
        main_mod._my_account_id = None
        from statcollector import accounts as _acc_reset
        _acc_reset.reset_for_tests()   # the two fake logins above must not leak into the storage checks below

    # modsListApi (a real third-party mod some users have installed) is an
    # optional integration - gui.modsListApi doesn't exist outside a real
    # client, so this must degrade to a silent no-op, not an exception.
    try:
        main_mod._register_mods_list_button()
        ok = True
    except Exception:
        ok = False
    check("main: modsListApi registration is a silent no-op without that mod installed", ok)

    # watching a replay in the client fires the same onResultPosted/
    # onBattleResultsReceived events as a live battle - real bug (2026-09):
    # a saved battle's personal.accountId didn't match the account behind any
    # of the user's other battles, traced to a replay being watched mid-
    # session. BattleReplay doesn't exist outside a real client, so the guard
    # must degrade to "not a replay" there rather than ever blocking a real
    # save.
    check("main: _is_replay_playback is False outside a real client",
          main_mod._is_replay_playback() is False)

    from statcollector import storage

    class _FakeReplayCtrl(object):
        isPlaying = True

    class _FakeBattleReplayModule(object):
        g_replayCtrl = _FakeReplayCtrl()

    sys.modules["BattleReplay"] = _FakeBattleReplayModule()
    try:
        check("main: _is_replay_playback is True while BattleReplay.g_replayCtrl.isPlaying",
              main_mod._is_replay_playback() is True)
        handled = []
        orig_save_battle = storage.save_battle
        storage.save_battle = lambda r: handled.append(r) or True
        try:
            main_mod._handle(dict(payload))
            check("main: _handle skips saving a battle result fired during replay playback",
                  handled == [], handled)
        finally:
            storage.save_battle = orig_save_battle
    finally:
        del sys.modules["BattleReplay"]

    # real bug (2026-09, confirmed via real decompiled client source):
    # IBattleResultsService.onResultPosted fires with wrapper objects
    # (reusableInfo, statsCtrl, resultsWindow), not a dict - normalize_payload
    # can never parse them, so _on_result_posted calling _handle() produced a
    # spurious "бой НЕ записан" toast on *every* battle, right alongside the
    # real, correct one from onBattleResultsReceived. _on_result_posted must
    # stay diagnostic-only (dump_raw for later parser work) and never call
    # _handle().
    handle_calls = []
    orig_handle = main_mod._handle
    main_mod._handle = lambda p: handle_calls.append(p)
    try:
        main_mod._on_result_posted(object(), object(), object())
        check("main: onResultPosted no longer triggers _handle (was a spurious 'not recorded' toast)",
              handle_calls == [], handle_calls)
    finally:
        main_mod._handle = orig_handle
    check("main: _is_replay_playback is False again once the replay module is gone",
          main_mod._is_replay_playback() is False)

    # real finding (2026-09-30, real python.log from a session with 18
    # battles / 6 left early): the service-channel battleResults message
    # fired for 18/18 battles, including every one of the 6 early-exits
    # whose battleResultsCache.get() pull never resolved (stuck at
    # errorCode=-5 across 8+ retries until the client closed) - a real,
    # reliable alternative source worth building a proper parser for.
    # dump_dict_once() (not the key-filtered dump_raw()) captures the full
    # payload, once, so that parser can be built from real field values
    # instead of guessing from key *names* alone.
    class _FakeSysMessageType(object):
        class battleResults(object):
            @staticmethod
            def index():
                return 42
    sys.modules["chat_shared"] = type(sys)("chat_shared")
    sys.modules["chat_shared"].SYS_MESSAGE_TYPE = _FakeSysMessageType
    try:
        class _FakeMessage(object):
            type = 42
            data = {"arenaUniqueID": 999555, "isWinner": True, "isPrematureLeave": True,
                     "playerVehicles": {"1": {"vehTypeCompDescr": 123}}}
        main_mod._on_service_channel_message(1, _FakeMessage())
        from statcollector import paths as paths_for_dump
        dump_path = os.path.join(paths_for_dump.debug_dir(), "event_serviceChannelBattleResults.json")
        check("main: service-channel message triggers a one-time full dict dump",
              os.path.isfile(dump_path), dump_path)
        with io.open(dump_path, "r", encoding="utf-8") as fh:
            dumped = json.loads(fh.read())
        check("debug: dump_dict_once captures every key's real value, not just names",
              dumped.get("data", {}).get("isPrematureLeave") is True
              and dumped.get("data", {}).get("arenaUniqueID") == 999555, dumped)
        # second delivery must not re-dump (dump_dict_once shares dump_raw's
        # once-per-tag dedup) - just confirm no exception, content already
        # checked above
        main_mod._on_service_channel_message(1, _FakeMessage())
    finally:
        del sys.modules["chat_shared"]

    # ---- storage ------------------------------------------------------
    path = storage.save_battle(rec)
    check("storage: battle file written", path and os.path.isfile(path))
    idx = storage.read_index()
    check("storage: index has one entry", len(idx) == 1 and idx[0]["result"] == "win")
    check("storage: index entry carries wn8", idx[0]["wn8"] is not None)
    check("storage: index entry carries nation (for the dashboard's nation filter)",
          idx[0]["nation"] == "ussr", idx[0]["nation"])
    check("storage: index entry carries marksOnGun (dashboard derives its own delta from this)",
          idx[0]["marksOnGun"] == 2, idx[0]["marksOnGun"])
    # bare spawn-point numbers don't say which physical side of the map they
    # are - _spawn_side turns (spawn.pos, mapBounds) into a "право"/"лево"/
    # "верх"/"низ" label using the same (u,v) normalization as the heat-map
    # grid, so it lines up with what the route map actually shows.
    side_right = storage._spawn_side({"spawn": {"pos": [400.0, 0.0, 0.0]},
                                       "stream": {"mapBounds": [[-500.0, -500.0], [500.0, 500.0]]}})
    check("storage: _spawn_side picks the dominant horizontal axis", side_right == u"право", side_right)
    side_top = storage._spawn_side({"spawn": {"pos": [0.0, 0.0, -450.0]},
                                     "stream": {"mapBounds": [[-500.0, -500.0], [500.0, 500.0]]}})
    check("storage: _spawn_side picks the dominant vertical axis", side_top == u"верх", side_top)
    check("storage: _spawn_side is None without mapBounds",
          storage._spawn_side({"spawn": {"pos": [1.0, 0.0, 1.0]}, "stream": {}}) is None)
    uv = storage._spawn_uv({"spawn": {"pos": [400.0, 0.0, -450.0]},
                            "stream": {"mapBounds": [[-500.0, -500.0], [500.0, 500.0]]}})
    check("storage: _spawn_uv is the normalized (u, v) of the spawn", uv == [0.9, 0.05], uv)
    check("storage: _spawn_uv is None without mapBounds",
          storage._spawn_uv({"spawn": {"pos": [1.0, 0.0, 1.0]}, "stream": {}}) is None)
    # index.json robustness (real log 2026-09-30: a sharing violation lost 5 of 239 index entries)
    idx_before = storage.read_index()
    lost_id = str(idx_before[0]["id"])
    storage._write_json(storage.paths.index_file(), [e for e in idx_before if str(e["id"]) != lost_id])
    check("storage: reindex_missing puts a battle file that index.json lost back", storage.reindex_missing() == 1
          and lost_id in [str(e["id"]) for e in storage.read_index()])
    check("storage: reindex_missing is a no-op when nothing is missing", storage.reindex_missing() == 0)
    # ---- deleting a battle: the file moves to data/deleted, the index entry goes, the totals lose its share ----
    import copy as _cp
    r_del = _cp.deepcopy(rec); r_del["id"] = "9990777"; r_del["startedAt"] = (rec.get("startedAt") or 1700000000) + 5000
    storage.save_battle(r_del)
    from statcollector import accounts as _acc_mod
    acc_d = _acc_mod.record_owner(r_del) or _acc_mod.UNKNOWN
    agg0 = storage.read_aggregate(acc_d)
    seen0 = storage.read_players_seen(acc_d)
    idx_n = len(storage.read_index())
    # the Recycle Bin is replaced by a fake one (a folder) so that the test does not fill the real bin
    fake_bin = os.path.join(work, "fake_recycle_bin")
    os.makedirs(fake_bin)
    trashed = []

    def _fake_trash(p):
        trashed.append(p)
        shutil.move(p, os.path.join(fake_bin, os.path.basename(p)))
        return True
    real_trash = storage._trash
    storage._trash = _fake_trash
    try:
        res = storage.delete_battles(["9990777", "123", "abc"])
    finally:
        storage._trash = real_trash
    agg1 = storage.read_aggregate(acc_d)
    check("delete: one battle deleted, the unknown id is counted, a non-numeric id is ignored, it went to the Recycle Bin",
          res == {"deleted": 1, "unapplied": 1, "unknown": 1, "recycled": 1}, res)
    check("delete: the index lost the entry, the file is in the (fake) Recycle Bin and no copy stays in data/deleted",
          len(storage.read_index()) == idx_n - 1 and "9990777" not in [str(e["id"]) for e in storage.read_index()]
          and os.path.isfile(os.path.join(fake_bin, "9990777.json.gz")) and len(trashed) == 1
          and not os.path.isfile(os.path.join(storage.deleted_dir(), "battles", os.path.basename(os.path.dirname(path)), "9990777.json.gz"))
          and any(n.startswith("index_before_") for n in os.listdir(storage.deleted_dir())))
    # restoring from the bin: the file comes back, the next start re-indexes it (and rebuilds the totals)
    shutil.move(os.path.join(fake_bin, "9990777.json.gz"), path.replace(os.path.basename(path), "9990777.json.gz"))
    check("delete: a file restored from the Recycle Bin is re-indexed at the next start",
          storage.reindex_missing() == 1 and "9990777" in [str(e["id"]) for e in storage.read_index()])
    storage.rebuild_all()                           # what main.start() does after a re-index: the totals see it again
    # when the bin cannot take the file (no bin on that drive ...), the file is kept in data/deleted/ instead of being lost
    storage._trash = lambda p: False
    try:
        res2 = storage.delete_battles(["9990777"])
    finally:
        storage._trash = real_trash
    kept = os.path.join(storage.deleted_dir(), "battles", os.path.basename(os.path.dirname(path)), "9990777.json.gz")
    check("delete: when the Recycle Bin does not take the file, it stays in data/deleted and the original is gone",
          res2["deleted"] == 1 and res2["recycled"] == 0 and os.path.isfile(kept)
          and not os.path.exists(path.replace(os.path.basename(path), "9990777.json.gz")), res2)

    check("delete: the aggregate lost the battle (battles / damage), never below zero",
          agg1["battles"] == agg0["battles"] - 1 and agg1["damageSum"] == agg0["damageSum"] - (r_del["personal"].get("damage") or 0)
          and agg1["damageSum"] >= 0, (agg0["battles"], agg1["battles"]))
    seen1 = storage.read_players_seen(acc_d)
    check("delete: players_seen counters went back down (a player met only there is gone)",
          sum(e.get("met", 0) for e in seen1.values()) < sum(e.get("met", 0) for e in seen0.values()) or not seen0)
    check("delete: deleting nothing / the same id again is harmless",
          storage.delete_battles([]) == {"deleted": 0, "unapplied": 0, "unknown": 0, "recycled": 0}
          and storage.delete_battles(["9990777"])["deleted"] == 0)
    # ---- Натиск (comp7) rating points in the index: pts / rating (task N1) ----
    import copy
    from statcollector import report_export as _rx
    nat = u"Натиск"
    r_pts = copy.deepcopy(rec); r_pts["id"] = "9990001"
    r_pts["map"]["modeName"] = nat; r_pts["personal"]["comp7"] = {"ratingDelta": -26, "rating": 2225, "qualBattleIndex": 0, "qualActive": False}
    r_old = copy.deepcopy(rec); r_old["id"] = "9990002"
    r_old["map"]["modeName"] = nat; r_old["personal"]["comp7"] = None      # a Натиск battle saved before the block existed
    e_pts, e_old, e_rnd = storage._index_entry(r_pts, "x/a"), storage._index_entry(r_old, "x/b"), storage._index_entry(rec, "x/c")
    check("pts: a Натиск battle's index entry carries the points and the rating after it",
          e_pts.get("pts") == -26 and e_pts.get("rating") == 2225, (e_pts.get("pts"), e_pts.get("rating")))
    check("pts: a Натиск battle without the block gets pts None (checked, nothing there), no rating",
          "pts" in e_old and e_old["pts"] is None and "rating" not in e_old)
    check("pts: an ordinary battle's entry has neither key", "pts" not in e_rnd and "rating" not in e_rnd)
    # backfill: an old index (no pts key) + the battle files -> only pts / rating are added
    month_dir = storage.paths.battles_dir("2026-09")
    p1 = os.path.join(month_dir, "9990001.json.gz"); p2 = os.path.join(month_dir, "9990002.json.gz")
    storage._write_battle_file(p1, r_pts); storage._write_battle_file(p2, r_old)
    old_entries = []
    for r_, rel_ in ((r_pts, "2026-09/9990001.json.gz"), (r_old, "2026-09/9990002.json.gz")):
        e_ = storage._index_entry(r_, rel_)
        e_.pop("pts", None); e_.pop("rating", None)       # how an index written before this field looks
        old_entries.append(e_)
    idx_now = storage.read_index()
    storage._write_json(storage.paths.index_file(), idx_now + old_entries)
    got = storage.backfill_points()
    idx_after = dict((str(e["id"]), e) for e in storage.read_index())
    check("pts: backfill_points fills pts / rating from the battle file, touching nothing else",
          got == 1 and idx_after["9990001"].get("pts") == -26 and idx_after["9990001"].get("rating") == 2225
          and idx_after["9990001"]["dmg"] == old_entries[0]["dmg"], got)
    check("pts: backfill marks a Натиск battle without the block as checked (pts None), no rating",
          "pts" in idx_after["9990002"] and idx_after["9990002"]["pts"] is None and "rating" not in idx_after["9990002"])
    check("pts: backfill leaves the other battles' entries as they were",
          all("pts" not in e for i_, e in idx_after.items() if i_ not in ("9990001", "9990002")))
    check("pts: a second backfill has nothing to do", storage.backfill_points() == 0)
    # relabel_types: the raw "Бой #N" label and the labels of earlier versions get the current name, nothing else changes
    e_raw = storage._index_entry(copy.deepcopy(rec), "x/r1"); e_raw["id"] = "9990011"; e_raw["battleType"] = u"Бой #100"
    e_old1 = storage._index_entry(copy.deepcopy(rec), "x/r2"); e_old1["id"] = "9990012"; e_old1["battleType"] = u"Ваффентрагер. Резонанс"
    e_old2 = storage._index_entry(copy.deepcopy(rec), "x/r3"); e_old2["id"] = "9990013"; e_old2["battleType"] = u"Наступление (клан)"
    e_unk = storage._index_entry(copy.deepcopy(rec), "x/r4"); e_unk["id"] = "9990014"; e_unk["battleType"] = u"Бой #77777"
    storage._write_json(storage.paths.index_file(), storage.read_index() + [e_raw, e_old1, e_old2, e_unk])
    n_rel = storage.relabel_types()
    bt_after = dict((str(e["id"]), e.get("battleType")) for e in storage.read_index())
    check("storage: relabel_types renames the raw and the old labels, leaves an unknown raw one and the others alone",
          n_rel == 3 and bt_after["9990011"] == u"Сценарии" and bt_after["9990012"] == u"Ваффентрагер"
          and bt_after["9990013"] == u"Наступление" and bt_after["9990014"] == u"Бой #77777"
          and bt_after[str(rec["id"])] == rec.get("battleType"), (n_rel, bt_after))
    check("storage: a second relabel_types has nothing to do", storage.relabel_types() == 0)
    storage._write_json(storage.paths.index_file(), [e for e in storage.read_index() if str(e["id"]) not in ("9990011", "9990012", "9990013", "9990014")])
    rows = dict((str(e["id"]), e) for e in _rx._make_plan()["index"])
    check("pts: report rows keep pts / rating only where there are points",
          rows["9990001"].get("pts") == -26 and rows["9990001"].get("rating") == 2225
          and "pts" not in rows["9990002"] and "rating" not in rows["9990002"] and "pts" not in rows[str(rec["id"])])
    from statcollector import snapshot as _sn
    w_all = _sn._own_totals_since(0)
    check("pts: snapshot window sums the points of its battles (the key is absent without points)",
          w_all.get("pts") == -26 and w_all.get("ptsBattles") == 1 and _sn._window_block(w_all).get("pts") == -26)
    check("pts: a window without points has no pts keys", "pts" not in _sn._window_block(
          {"battles": 2, "wins": 1, "damage_dealt": 10, "wn8": None}))
    storage._write_json(storage.paths.index_file(), idx_now)   # back to the state the following checks expect
    os.remove(p1); os.remove(p2)
    with open(storage.paths.index_file(), "wb") as fh:
        fh.write(b"{not json")
    ok, val = storage._read_json_retry(storage.paths.index_file())
    check("storage: a damaged index reads as empty (copy kept) instead of failing", ok and val is None
          and any(n.startswith("index.json.corrupt-") for n in os.listdir(os.path.dirname(storage.paths.index_file()))))
    check("storage: the entries of a damaged index come back from the battle files",
          storage.reindex_missing() >= 1 and lost_id in [str(e["id"]) for e in storage.read_index()])
    real_remove, calls = os.remove, []
    def _flaky_remove(p):
        calls.append(p)
        if len(calls) < 3:
            raise OSError(32, "sharing violation")
        return real_remove(p)
    os.remove = _flaky_remove
    try:
        ok_w = storage._write_json(storage.paths.index_file(), storage.read_index())
    finally:
        os.remove = real_remove
    check("storage: a busy index.json is retried, not given up on", ok_w and len(calls) >= 3, calls)
    # game_icons: copies the game's own stat icons out of the player's client
    # (never bundled); with no client around it must simply return nothing
    from statcollector import game_icons
    import zipfile
    icon_tmp = tempfile.mkdtemp()
    try:
        none_found = game_icons.ensure_icons(os.path.join(icon_tmp, "a"), [os.path.join(icon_tmp, "nogame")])
        check("game_icons: no client -> no icons and no crash", none_found == [], none_found)
        fake_game = os.path.join(icon_tmp, "game", "res", "packages")
        os.makedirs(fake_game)
        zf = zipfile.ZipFile(os.path.join(fake_game, "gui-part1.pkg"), "w")
        zf.writestr(game_icons.ICONS["damage"], b"PNGDATA")
        zf.close()
        got = game_icons.ensure_icons(os.path.join(icon_tmp, "b"), [os.path.join(icon_tmp, "game")])
        check("game_icons: copies an icon found in gui-part*.pkg", got == ["damage"], got)
        check("game_icons: copied file has the packaged bytes",
              open(os.path.join(icon_tmp, "b", "damage.png"), "rb").read() == b"PNGDATA")
    finally:
        shutil.rmtree(icon_tmp, ignore_errors=True)
    agg = storage.read_aggregate()
    check("storage: aggregate battles", agg["battles"] == 1 and agg["wins"] == 1)
    check("storage: aggregate mark of mastery", agg["marksOfMastery"]["4"] == 1)
    check("storage: aggregate iKilled", agg["iKilled"].get("Vrag1") == 1)

    # medalIcons rides along with medals so the Сводка "Награды за всё время"
    # card can show the same real medal images as the battle-detail one
    # (medalHtml()), instead of the old text-only tiles it used to duplicate.
    icon_totals = storage._blank_totals()
    storage._apply_to_totals(icon_totals, {
        "result": "win", "map": {}, "battleType": "?",
        "personal": {"achievements": [{"id": 521, "name": "Огонь на поражение", "icon": "shootToKill"}]},
    })
    check("storage: aggregate records the medal icon alongside its count",
          icon_totals["medals"].get("521") == 1 and icon_totals["medalIcons"].get("521") == "shootToKill",
          icon_totals)
    check("storage: aggregate byMap", "30" in agg["byMap"] or len(agg["byMap"]) == 1)
    check("storage: players seen", storage.read_players_seen().get("200", {}).get("enemy") == 1)
    seen200 = storage.read_players_seen().get("200", {})
    check("storage: players seen tracks their tank (for favorite-tank lookup)",
          seen200.get("tanks", {}).get("Tiger") == 1, seen200.get("tanks"))
    check("storage: players seen tracks maps crossed together",
          sum(seen200.get("maps", {}).values()) == 1, seen200.get("maps"))
    check("storage: players seen tracks nation/class of tanks seen on them",
          seen200.get("nations", {}).get("germany") == 1 and seen200.get("classes", {}).get("heavyTank") == 1,
          seen200)
    # bug report (2026-09, real dashboard): enemies showed the exact same win
    # rate as allies. account 200 (Vrag1) is on the *enemy* team and I won
    # this battle, so *their* team lost - an ally met in the same win should
    # get a win, but this enemy must get a loss, not a copy of my result.
    seen101 = storage.read_players_seen().get("101", {})
    check("storage: ally's win/loss mirrors my own result",
          seen101.get("wins") == 1 and seen101.get("losses") == 0, seen101)
    check("storage: enemy's win/loss is inverted from mine (I won -> they lost)",
          seen200.get("losses") == 1 and seen200.get("wins") == 0, seen200)
    check("storage: players seen tracks clan tag",
          seen200.get("clan") == "XYZ", seen200)

    # real bug (2026-09, "фильтр по типу боя в игроках применяется немного не
    # так"): players_seen's "types" bucket used the bare battleType, with no
    # gameplay-submode suffix - so the Игроки tab's "Тип боя" chips (built
    # from this bucket) couldn't distinguish "Случайный бой (Штурм)" from a
    # plain standard battle or an Encounter, unlike the identical-looking
    # filter on Бои/Сводка (dashboard.html's combinedType()). Confirm the
    # Python helper matches that JS logic exactly.
    check("storage: _combined_battle_type leaves a plain battle type alone",
          storage._combined_battle_type({"battleType": u"Случайный бой", "map": {"mode": "ctf"}})
          == u"Случайный бой")
    check("storage: _combined_battle_type appends the Штурм/Encounter submode",
          storage._combined_battle_type({"battleType": u"Случайный бой",
                                          "map": {"mode": "assault", "modeName": u"Штурм"}})
          == u"Случайный бой (Штурм)")
    seen_before_assault_test = storage.read_players_seen()
    assault_rec = {
        "personal": {"accountId": 100}, "myTeam": "1", "result": "win",
        "startedAt": 1725800000, "battleType": u"Случайный бой",
        "map": {"mode": "assault", "modeName": u"Штурм", "name": u"Прохоровка"},
        "teams": {"1": {"players": [{"accountId": 100}]},
                  "2": {"players": [{"accountId": 999, "name": "Enemy999", "clan": ""}]}},
    }
    storage._update_players_seen(assault_rec)
    seen999 = storage.read_players_seen().get("999", {})
    check("storage: players_seen 'types' bucket uses the combined label, "
          "matching the Бои/Сводка filter's own granularity",
          seen999.get("types", {}).get(u"Случайный бой (Штурм)") == 1, seen999.get("types"))
    storage._write_json(storage._players_seen_file("100"), seen_before_assault_test)  # restore
    check("results: stream merged", rec["stream"]["deathAt"] == 26.0 and len(rec["stream"]["route"]) == 5)
    hm = storage.read_heatmaps()
    check("storage: heatmap accumulated", "29_el_hallouf" in hm and len(hm) == 1)
    geo = "29_el_hallouf"
    check("storage: heatmap has route counts", sum(hm[geo]["route"]) == 5)
    check("storage: heatmap death spot recorded", len(hm[geo]["deathSpots"]) == 1 and len(hm[geo]["killSpots"]) == 1)
    check("storage: heatmap death attributed", hm[geo]["deathSpots"][0][2] == "Vrag2")
    check("storage: heatmap ally density accumulated", sum(hm[geo]["ally"]) == 1, sum(hm[geo]["ally"]))
    check("storage: heatmap enemy-spotted density accumulated", sum(hm[geo]["enemySpot"]) == 1, sum(hm[geo]["enemySpot"]))
    # per-mode heat-map split (Карты tab mode picker) - blending e.g. Comp7
    # (7v7) with random 15v15 battles on the same map mixes routes from very
    # different team sizes, so byType keeps the same grids split per
    # battleType alongside the blended top-level ones used by default.
    btype_key = rec["battleType"]
    check("storage: heatmap byType bucket exists for this battle's type",
          btype_key in hm[geo]["byType"], hm[geo]["byType"].keys())
    check("storage: heatmap byType bucket matches top-level for a single battle",
          sum(hm[geo]["byType"][btype_key]["ally"]) == 1 and
          hm[geo]["byType"][btype_key]["battles"] == 1)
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

    # ---- snapshot: baseline + own-data-since, no ongoing API needed -------
    # redesigned 2026-10-01 (user's own idea): one real external pull, ever
    # (kttc_api.fetch_baseline, simulated here since selftest can't hit the
    # real network), then everything since that point is summed from our
    # own captured battles (storage.read_index()) - no daily API snapshot,
    # no per-tank WN8 recompute, no globalRating tracking (see snapshot.py's
    # own docstring on why that one specifically can't be done this way).
    from statcollector import snapshot
    from statcollector import kttc_api
    own_dmg_total = rec["personal"]["damage"] + rec2["personal"]["damage"]

    totals = snapshot._own_totals_since(0)
    check("snapshot: _own_totals_since sums both captured battles from the start of time",
          totals["battles"] == 2 and totals["wins"] == 1, totals)
    check("snapshot: _own_totals_since damage is a plain sum across both battles",
          totals["damage_dealt"] == own_dmg_total, totals)

    totals_after_first = snapshot._own_totals_since(rec2["startedAt"])
    check("snapshot: _own_totals_since only counts battles at/after the given ts",
          totals_after_first["battles"] == 1 and totals_after_first["wins"] == 0, totals_after_first)

    totals_none = snapshot._own_totals_since(rec2["startedAt"] + 1)
    check("snapshot: _own_totals_since is zeroed out, not crashed, when nothing qualifies in the window",
          totals_none == {"battles": 0, "wins": 0, "damage_dealt": 0, "wn8": None}, totals_none)

    smy0 = snapshot.summary("100")
    check("snapshot: without a baseline summary() is the captured battles alone and says so",
          smy0["overall"]["battles"] == 2 and smy0["overall"]["source"] == "captures", smy0.get("overall"))
    check("snapshot: summary() of an account with neither baseline nor battles is empty",
          snapshot.summary("424242") == {})

    baseline_calls = []
    orig_fetch_baseline = kttc_api.fetch_baseline
    kttc_api.fetch_baseline = lambda aid: baseline_calls.append(aid) or {
        "battles": 1000, "wins": 520, "damageDealt": 1500000, "wn8": 1500}
    try:
        snapshot.ensure_baseline(100)
        check("snapshot: ensure_baseline fetches and saves on first call",
              baseline_calls == ["100"], baseline_calls)
        snapshot.ensure_baseline(100)
        check("snapshot: ensure_baseline is a no-op once a baseline already exists on disk",
              baseline_calls == ["100"], baseline_calls)
    finally:
        kttc_api.fetch_baseline = orig_fetch_baseline
    # ensure_baseline() stamps real "now" as the baseline's ts - force it
    # back before both sample battles so they count as "since baseline"
    # (the sample battles carry fixed historical timestamps, real "now" in
    # this test run is long after them).
    saved_baseline = snapshot._load("_baseline_100.json")
    check("snapshot: the baseline is saved per account (_baseline_<id>.json) with the account id",
          saved_baseline and saved_baseline.get("account_id") == 100 and saved_baseline.get("battles") == 1000,
          saved_baseline)
    saved_baseline["ts"] = rec["startedAt"] - 100
    snapshot._save("_baseline_100.json", saved_baseline)

    smy = snapshot.summary()
    check("snapshot: summary() overall = baseline + everything captured since baseline.ts",
          smy["overall"]["battles"] == 1002 and smy["overall"]["winRate"] is not None, smy.get("overall"))
    check("snapshot: summary() overall WN8 still comes from the baseline - fewer than 10 "
          "own battles captured so far to average instead",
          smy["overall"]["wn8"] == 1500, smy["overall"])
    check("snapshot: summary() has no globalRating at all (see snapshot.py's own "
          "docstring on why that one can't be tracked this way)",
          "globalRating" not in smy["overall"], smy["overall"])

    # ---- dashboard render -----------------------------------------------
    from statcollector import report_export
    from statcollector import cache as cache_mod
    from statcollector import config as config_mod
    # confirmed root cause of a real multi-second F9 delay at 68 battles:
    # cache.overall() (a per-account disk read) used to be called once per
    # (battle, player) pair *and* again per unique account across two more
    # passes - thousands of redundant reads that could only ever return None
    # for users without application_id set (the common case here). Now
    # skipped entirely when *neither* stats source is configured - kttc_api
    # (2026-10-01) made kttc_enabled default True specifically so this path
    # runs for exactly the "no application_id" case, so that invariant is
    # now tested with both sources explicitly off.
    # no stats source configured -> the player-cache directory is never read
    # at all (every read would come back empty anyway)
    pc_calls = []
    orig_bpc = report_export._build_player_cache
    report_export._build_player_cache = lambda throttle: pc_calls.append(1) or orig_bpc(throttle)
    try:
        config_mod._cfg["kttc_enabled"] = False
        plan0 = report_export._make_plan()
        check("report_export: plan knows the stats sources are off", plan0["players"]["100"]["stats_on"] is False)
        report_export._build_players(plan0["players"]["100"], 0, False)
        check("report_export: player cache never read when neither stats source is configured",
              pc_calls == [], pc_calls)
    finally:
        report_export._build_player_cache = orig_bpc
        config_mod._cfg["kttc_enabled"] = True

    out = report_export.write_report(background=False)
    check("report: index.html written", out and os.path.isfile(out))
    # the report file must be current for a browser opened outside the game: refreshed after a battle (delayed, collapsed)
    # and flushed synchronously at game exit
    m0 = os.path.getmtime(out)
    time.sleep(0.05)
    report_export.write_report_delayed(0.05)
    report_export.write_report_delayed(0.05)   # the second call replaces the first one
    time.sleep(1.5)
    check("report: a delayed refresh rewrites index.html", os.path.getmtime(out) > m0)
    m1 = os.path.getmtime(out)
    time.sleep(0.05)
    check("report: flush_report writes it synchronously", report_export.flush_report() == out and os.path.getmtime(out) > m1)
    check("report: the post-battle refresh is on by default", config_mod.get("report_after_battle", None) is True)
    html = io.open(out, "r", encoding="utf-8").read()
    check("report: data injected", "window.__DATA__=" in html)
    check("report: placeholder consumed", "/*__STATCOLLECTOR_DATA__*/" not in html)
    check("report: dashboard code intact", "renderSummary" in html and "renderBattles" in html)
    data_start = html.index("window.__DATA__=") + len("window.__DATA__=")
    data_end = html.index(";</script>", data_start)
    check("report: heavy data is NOT embedded in index.html (lazy files instead)",
          not any(m in html[data_start:data_end] for m in ('"mapBounds"', '"route"', '"teams"', '"stream"')))
    blob = json.loads(html[data_start:data_end])
    check("report: index length 2", len(blob["index"]) == 2)
    check("report: no battles/playersSeen/playerCache/heatmaps blocks in index.html",
          not any(k in blob for k in ("battles", "playersSeen", "playerCache", "heatmaps")), sorted(blob))
    check("report: per-account aggregate present (no top-level aggregate / summary any more)",
          blob["byAccount"]["100"]["aggregate"]["battles"] == 2 and "aggregate" not in blob and "summary" not in blob,
          sorted(blob))
    check("report: accounts / currentAccount / defaultAccount",
          [(a["id"], a["battles"], a["hidden"]) for a in blob["accounts"]] == [("100", 2, False)]
          and blob["defaultAccount"] == "100" and blob["currentAccount"] is None
          and all(e["acc"] == "100" and "accName" not in e for e in blob["index"]), blob["accounts"])
    check("report: moeSnapshots present as a list (empty outside a real client)",
          isinstance(blob.get("moeSnapshots"), list), blob.get("moeSnapshots"))

    # ---- lazy files: manifest, formats, incremental generation ---------------
    ldir = report_export.lazy_dir()
    lz = blob["lazy"]
    check("lazy: every index entry carries the day key of its local start time",
          all(e.get("day") == time.strftime("%Y-%m-%d", time.localtime(e["ts"])) for e in blob["index"]),
          [e.get("day") for e in blob["index"]])
    day1 = [e for e in blob["index"] if str(e["id"]) == "999001"][0]["day"]
    check("lazy: manifest lists that day with a signature and the battle count",
          day1 in lz["days"] and lz["days"][day1]["sig"] and lz["days"][day1]["n"] >= 1, lz["days"])
    day_args = read_lazy_js(os.path.join(ldir, day1 + ".js"))
    check("lazy: day file = (day key, signature, generated-at, {id: full record})",
          day_args[0] == day1 and day_args[1] == lz["days"][day1]["sig"] and isinstance(day_args[2], int)
          and "999001" in day_args[3], [type(a).__name__ for a in day_args])
    check("lazy: day file holds the full record (roster + stream), roster stats not baked in",
          day_args[3]["999001"]["teams"]["1"]["players"][0].get("stats") is None
          and "stream" in day_args[3]["999001"])
    man = json.load(io.open(os.path.join(ldir, ".manifest.json"), "r", encoding="utf-8"))
    check("lazy: .manifest.json records the signature of every generated file",
          man["days"][day1]["sig"] == lz["days"][day1]["sig"] and man["fmt"] == report_export.LAZY_FORMAT
          and all(a + "/" + g in man["heat"] for a, gs in lz["heat"].items() for g in gs)
          and man["players"]["100"]["sig"] == lz["players"]["100"]["sig"],
          sorted(man))
    geo = "29_el_hallouf"
    check("lazy: heat map of an (account, map) has its own file + manifest entry", geo in lz["heat"]["100"]
          and os.path.isfile(os.path.join(ldir, lz["heat"]["100"][geo]["f"])), lz["heat"])
    heat_args = read_lazy_js(os.path.join(ldir, lz["heat"]["100"][geo]["f"]))
    check("lazy: heat file = (geometry, signature, generated-at, heat map, account)",
          heat_args[0] == geo and heat_args[1] == lz["heat"]["100"][geo]["sig"] and heat_args[3].get("geometry") == geo
          and len(heat_args[3]["route"]) == 64 * 64 and heat_args[4] == "100", heat_args[:2])
    pl_args = read_lazy_js(os.path.join(ldir, "players-100.js"))
    check("lazy: players file = (signature, generated-at, {seen, cache, clans, sprint}, account)",
          pl_args[0] == lz["players"]["100"]["sig"] and set(pl_args[2]) == set(["seen", "cache", "clans", "sprint"])
          and len(pl_args[2]["seen"]) == len(storage.read_players_seen("100")) > 0 and pl_args[3] == "100",
          [type(a).__name__ for a in pl_args])

    LAZY_ARGS.update(rec=rec, ldir=ldir, lz=lz, day1=day1, geo=geo)

    # background mode: write_report() returns at once, the worker finishes later
    t_bg = time.time()
    out_bg = report_export.write_report()
    check("report: background write_report returns the index path", out_bg == out and os.path.isfile(out_bg))
    check("report: background generator becomes idle", report_export.wait_lazy(60))
    check("report: index.html is small (the F9 path no longer carries the battles)",
          os.path.getsize(out_bg) < 1600000, os.path.getsize(out_bg))

    # the day key is computed once, in Python, in local time (storage uses
    # local time for the month folder too) - the page only reads it
    check("lazy: day keys are local-time YYYY-MM-DD",
          all(len(k) == 10 and k[4] == "-" and k[7] == "-" for k in lz["days"]), sorted(lz["days"]))

    # ---- kttc_api -----------------------------------------------------------
    # free, no-application_id fallback for roster/Игроки stats (2026-10-01) -
    # see kttc_api.py's own docstring for the live-confirmed endpoint this
    # wraps. Only _extract() (pure) and the gating logic are unit-testable
    # here; the real HTTP call is exercised live by the user, same as
    # lesta_api's own network layer.
    from statcollector import kttc_api

    real_bucket_1000 = {  # shape confirmed live 2026-09-30 against a real account
        "ID": "49950506", "BW": 614, "BL": 408, "BD": 15, "WN8": 3200.44,
        "WN8TOTAL": 1609, "XVM": 96.78, "WG": 7409, "BT": 1037, "PW": 59.21,
        "DMG": 2170.77, "KDES": 2.08,
    }
    doc = {"success": True, "data": {"1000": real_bucket_1000}}
    extracted = kttc_api._extract(doc)
    check("kttc_api: _extract reads WN8/winRate/avgDamage from the 1000-battle window",
          extracted == {"wn8": 3200.44, "winRate": 59.21, "avgDamage": 2170.77,
                        "battles": 1037, "globalRating": None, "source": "kttc"},
          extracted)
    check("kttc_api: _extract keeps the number of battles of the window (BT) - only to leave out the players with fewer than 50 battles "
          "from the average WN8 of a Вылазка side (it is not shown as a number)",
          extracted["battles"] == 1037)
    check("kttc_api: _extract deliberately does not surface globalRating from "
          "the 'WG' field - looks like it matches WG Personal Rating by name, "
          "but that's unconfirmed against a real known-correct value",
          extracted["globalRating"] is None)

    check("kttc_api: _extract returns None for BT=0 (TheRecentStatOfYou's own "
          "validity guard, carried over - BT=0 means no real recent data)",
          kttc_api._extract({"success": True, "data": {"1000": {"BT": 0, "WN8": 1}}}) is None)
    check("kttc_api: _extract returns None when the 1000 bucket is missing entirely",
          kttc_api._extract({"success": True, "data": {}}) is None)
    check("kttc_api: _extract returns None on success:false",
          kttc_api._extract({"success": False}) is None)
    check("kttc_api: _extract returns None for a falsy/absent doc (network failure)",
          kttc_api._extract(None) is None)

    kttc_api.enrich_accounts([12345])
    check("kttc_api: enrich_accounts queues a batch",
          kttc_api._q.qsize() == 1)
    kttc_api._q.get_nowait()  # drain, don't actually start the worker in selftest
    kttc_api._pending.discard(12345)  # worker never ran, so release manually

    # 2026-10-01: enrich_accounts() is called twice per battle (battle start
    # and battle end, see main.py) for almost the same roster. Found while
    # investigating persistently-missing WN8/winrate for "far from everyone"
    # in the roster tab: cache.stale_accounts() (the only de-dup
    # _process_batch had) only knows about ids already written to disk, so
    # the second call used to re-queue every id the first call hadn't
    # fetched yet, doubling the sequential 10s-paced fetch slots needed to
    # ever clear one battle's roster. enrich_accounts() now also tracks
    # in-flight ids itself (_pending) so a repeat call for the same
    # not-yet-fetched id is a no-op instead of a duplicate queue entry.
    assert kttc_api._q.qsize() == 0 and not kttc_api._pending
    kttc_api.enrich_accounts([111, 222])
    kttc_api.enrich_accounts([222, 333])  # 222 overlaps with the first call
    check("kttc_api: enrich_accounts skips ids already pending from an "
          "earlier call (battle-start/battle-end double-queue bug)",
          kttc_api._q.qsize() == 2
          and sorted(kttc_api._q.get_nowait()) == [111, 222]
          and sorted(kttc_api._q.get_nowait()) == [333],
          kttc_api._pending)
    check("kttc_api: enrich_accounts tracks both batches' ids as pending",
          kttc_api._pending == set([111, 222, 333]), kttc_api._pending)

    kttc_api._pending.clear()  # both batches drained above without running _process_batch

    # _process_batch itself must release ids from _pending as it resolves
    # them (fresh-cached ids immediately, fetched ids after each request),
    # and must release any left unprocessed (e.g. a mid-batch exception) so
    # a later enrich_accounts() call for the same id isn't a silent no-op
    # forever.
    orig_http_json = kttc_api._http_json
    orig_sleep = time.sleep
    fetched = []
    try:
        kttc_api._http_json = lambda url: fetched.append(url) or None  # no live HTTP in selftest
        time.sleep = lambda s: None  # don't actually wait 10s per id in a test
        cache_mod.write(444, {"account_id": 444, "kttcFetchedAt": int(time.time())})  # already fresh
        kttc_api._pending.update([444, 555])
        kttc_api._process_batch([444, 555])
        check("kttc_api: _process_batch releases an already-fresh id from "
              "_pending without fetching it", len(fetched) == 1 and "/555/" in fetched[0],
              (fetched, kttc_api._pending))
        check("kttc_api: _process_batch releases a fetched id from _pending too",
              not kttc_api._pending, kttc_api._pending)
    finally:
        kttc_api._http_json = orig_http_json
        time.sleep = orig_sleep
        kttc_api._pending.clear()

    cache_mod.write(555555, {"account_id": 555555, "kttcOverall":
                             {"wn8": 1500, "winRate": 50.0, "avgDamage": 1800,
                              "battles": None, "globalRating": None, "source": "kttc"}})
    overall = report_export._account_overall(555555)
    check("report_export: _account_overall falls back to kttcOverall when "
          "Lesta's own cache.overall() has nothing for that account",
          overall and overall.get("source") == "kttc" and overall.get("wn8") == 1500, overall)

    cache_mod.write(555555, {"account_id": 555555,
                             "overall": {"wn8": 2000, "winRate": 55.0, "battles": 9000,
                                        "globalRating": 7000},
                             "kttcOverall": {"wn8": 1500, "winRate": 50.0, "source": "kttc"}})
    overall2 = report_export._account_overall(555555)
    check("report_export: _account_overall prefers the cached lifetime total "
          "over the KTTC windowed fallback when both are present",
          overall2 and overall2.get("source") == "cache" and overall2.get("wn8") == 2000,
          overall2)

    # user's explicit call (2026-10-01): start KTTC roster lookups at battle
    # *start* (roster known from battle_capture, trickled across the whole
    # battle) rather than only at battle end - short battles still get a
    # head start, and the existing post-battle enrich_accounts call (in
    # _handle()) naturally mops up anything that didn't finish in time.
    while kttc_api._q.qsize():
        kttc_api._q.get_nowait()
    bc._current_uid = "selftest-kttc-roster"
    bc._captures[bc._current_uid] = {"vehicleIdToAccount": {"1": "111", "2": "222", "3": "111"}}
    try:
        main_mod._on_avatar_ready_for_kttc()
        check("main: _on_avatar_ready_for_kttc queues the roster's distinct account ids for KTTC",
              kttc_api._q.qsize() == 1 and sorted(kttc_api._q.get_nowait()) == [111, 222],
              "ok")
    finally:
        bc._captures.pop(bc._current_uid, None)
        bc._current_uid = None
    check("main: _on_avatar_ready_for_kttc is a no-op when there's no active capture",
          main_mod._on_avatar_ready_for_kttc() is None and kttc_api._q.qsize() == 0)

    # ---- moe_snapshot ------------------------------------------------------
    from statcollector import moe_snapshot
    check("moe_snapshot: read_snapshots is empty before anything is captured",
          moe_snapshot.read_snapshots() == [])
    moe_snapshot._append("germany:G100_Tiger_I", 82.5, 2450.0)
    moe_snapshot._append("ussr:R226_Object_757A", 40.0, 3100.0)
    snaps = moe_snapshot.read_snapshots()
    check("moe_snapshot: _append persists a snapshot per tank", len(snaps) == 2, snaps)
    check("moe_snapshot: snapshot carries the real damageRating/movingAvgDamage",
          snaps[0]["tank"] == "germany:G100_Tiger_I" and snaps[0]["damageRating"] == 82.5
          and snaps[0]["movingAvgDamage"] == 2450.0, snaps[0])

    # real bug (2026-09, "отметка отображается не в процентах"): confirmed
    # from a real moe_snapshots.json that only had 3 entries total across
    # 124 real saved battles - capture_current(), called once immediately
    # from onAccountShowGUI, almost always found g_currentVehicle.item still
    # unpopulated (the dossier sync hadn't caught up yet) and silently gave
    # up for good, so the dashboard's "было X% -> стало Y%" real-percentage
    # display basically never had a fresh "after" snapshot to show. Fixed
    # the same way battle_capture._capture_spawn() handles the identical
    # "too early" problem: try immediately, then retry via BigWorld.callback
    # a couple more times. BigWorld is unavailable outside a real client, so
    # the scheduling itself just needs to not blow up - the immediate call
    # is what's actually being verified here.
    soon_calls = []
    orig_capture_current = moe_snapshot.capture_current
    moe_snapshot.capture_current = lambda: soon_calls.append(1)
    try:
        moe_snapshot.capture_current_soon()
        check("moe_snapshot: capture_current_soon calls capture_current immediately",
              soon_calls == [1], soon_calls)
    finally:
        moe_snapshot.capture_current = orig_capture_current

    # real bug under investigation (2026-09, "мы процент отметки так и не
    # сделали ... там отображаются кол-во звезд"): confirmed from real data
    # that every battle on a special/event-queue vehicle (Ваффентрагер.
    # Резонанс/Алаид Б) has zero moe_snapshots ever recorded, despite the
    # capture mechanism now working reliably for normal tech-tree tanks.
    # _capture()'s "no movingAvgDamage" bail was completely silent, so there
    # was no way to tell from a real python.log whether that's because these
    # vehicles' dossiers genuinely carry no such record, or because
    # something about that mode's vehicle-selection screen means
    # g_currentVehicle never resolves to them. Added a one-log-per-tank
    # diagnostic note so the next real battle in one of these modes will
    # actually say which.
    class _FakeAchievementsModule(object):
        class ACHIEVEMENT_BLOCK(object):
            TOTAL = "achievements"

    class _FakeDossierNoAvg(object):
        def getRecordValue(self, block, key):
            return None

    class _FakeItem(object):
        name = "germany:G999_Special_Event_Tank"

    class _FakeVehicleNoAvg(object):
        item = _FakeItem()
        def getDossier(self):
            return _FakeDossierNoAvg()

    sys.modules["dossiers2"] = type(sys)("dossiers2")
    sys.modules["dossiers2.ui"] = type(sys)("dossiers2.ui")
    sys.modules["dossiers2.ui.achievements"] = _FakeAchievementsModule
    from statcollector import logs as logs_mod
    logged = []
    orig_note = logs_mod.note
    logs_mod.note = lambda *a, **kw: logged.append(a[0] if a else "")
    try:
        moe_snapshot._capture(_FakeVehicleNoAvg())
        check("moe_snapshot: a vehicle with no movingAvgDamage now logs a diagnostic note "
              "instead of silently doing nothing",
              any("no marks-of-excellence data" in str(l) for l in logged), logged)
        logged[:] = []
        moe_snapshot._capture(_FakeVehicleNoAvg())
        check("moe_snapshot: the same tank doesn't get logged again on a second attempt",
              logged == [], logged)
    finally:
        logs_mod.note = orig_note
        for m in ("dossiers2", "dossiers2.ui", "dossiers2.ui.achievements"):
            sys.modules.pop(m, None)

    # capture_tank_soon(tcd) / _capture_tank(tcd) (2026-09-30): the real fix
    # for "moe_snapshot rarely captures" surviving the v0.3.48 retry-timing
    # change - capture_current_soon() alone only ever looks at whatever tank
    # is *currently selected*, so a battle played in tank A while tank B
    # stays selected (the common case) never got a fresh capture for A.
    # itemsCache.items.getVehicleDossier(tcd) is the exact call
    # CurrentVehicle.getDossier() makes internally (see module docstring),
    # just parameterized by an arbitrary tcd instead of the selected
    # vehicle - found while reviewing github.com/wotstat/wotstat-analytics's
    # moeLogger.py. Mock helpers.dependency + skeletons.gui.shared.
    # IItemsCache the same way IBattleResultsService is looked up in main.py.
    class _FakeDossierWithAvg(object):
        def getRecordValue(self, block, key):
            return {"damageRating": 7250, "movingAvgDamage": 1840}.get(key)

    class _FakeItemsCacheItems(object):
        def getVehicleDossier(self, tcd):
            return _FakeDossierWithAvg() if tcd == 81 else None

    class _FakeItemsCache(object):
        items = _FakeItemsCacheItems()

    class _FakeIItemsCache(object):
        pass

    class _FakeDependencyModule(object):
        @staticmethod
        def instance(iface):
            return _FakeItemsCache()

    sys.modules["dossiers2"] = type(sys)("dossiers2")
    sys.modules["dossiers2.ui"] = type(sys)("dossiers2.ui")
    sys.modules["dossiers2.ui.achievements"] = _FakeAchievementsModule
    sys.modules["helpers"] = type(sys)("helpers")
    sys.modules["helpers"].dependency = _FakeDependencyModule
    sys.modules["skeletons"] = type(sys)("skeletons")
    sys.modules["skeletons.gui"] = type(sys)("skeletons.gui")
    sys.modules["skeletons.gui.shared"] = type(sys)("skeletons.gui.shared")
    sys.modules["skeletons.gui.shared"].IItemsCache = _FakeIItemsCache
    try:
        moe_snapshot._last_values.clear()
        moe_snapshot._capture_tank(81)
        snaps_after = moe_snapshot.read_snapshots()
        check("moe_snapshot: _capture_tank reads a specific tank's dossier by "
              "typeCompDescr, independent of garage selection",
              snaps_after[-1]["damageRating"] == 72.5
              and snaps_after[-1]["movingAvgDamage"] == 1840, snaps_after[-1])
        count_after_first = len(snaps_after)
        moe_snapshot._capture_tank(81)
        check("moe_snapshot: _capture_tank dedupes an unchanged reading, same as _capture",
              len(moe_snapshot.read_snapshots()) == count_after_first)
        check("moe_snapshot: _capture_tank with an unknown tcd finds no dossier and "
              "doesn't blow up", moe_snapshot._capture_tank(999999) is None)

        soon_calls = []
        orig_capture_tank = moe_snapshot._capture_tank
        moe_snapshot._capture_tank = lambda tcd: soon_calls.append(tcd)
        try:
            moe_snapshot.capture_tank_soon(81)
            check("moe_snapshot: capture_tank_soon calls _capture_tank immediately",
                  soon_calls == [81], soon_calls)
            soon_calls[:] = []
            moe_snapshot.capture_tank_soon(None)
            check("moe_snapshot: capture_tank_soon is a no-op for a falsy tcd",
                  soon_calls == [], soon_calls)
        finally:
            moe_snapshot._capture_tank = orig_capture_tank
    finally:
        for m in ("dossiers2", "dossiers2.ui", "dossiers2.ui.achievements",
                  "helpers", "skeletons.gui.shared", "skeletons.gui", "skeletons"):
            sys.modules.pop(m, None)

    # ---- replay_finder: the game's own replays are found by the arenaUniqueID in their header, nothing is copied ----
    from statcollector import replay_finder
    from statcollector import paths as paths_mod
    src_dir = os.path.join(paths_mod.game_dir(), "replays")
    if not os.path.isdir(src_dir):
        os.makedirs(src_dir)
    for fn in os.listdir(src_dir):
        os.remove(os.path.join(src_dir, fn))
    with open(os.path.join(src_dir, "replay_last_battle.mtreplay"), "wb") as fh:
        fh.write(_fake_replay(555001))
    with open(os.path.join(src_dir, u"20261006_0100_ussr-R1_T34_01_karelia.mtreplay"), "wb") as fh:
        fh.write(_fake_replay(555001))
    with open(os.path.join(src_dir, u"мой реплей.mtreplay"), "wb") as fh:
        fh.write(_fake_replay(555002))
    with open(os.path.join(src_dir, "broken.mtreplay"), "wb") as fh:
        fh.write(b"not a replay")
    found = replay_finder.scan()
    check("replay_finder: replays are matched to battles by the header id", set(found) == {"555001", "555002"}, found)
    check("replay_finder: a named file wins over the overwritable last-battle slot",
          found["555001"] == "20261006_0100_ussr-R1_T34_01_karelia.mtreplay", found)
    check("replay_finder: hand-named (cyrillic) files are found too", found["555002"].endswith(".mtreplay")
          and found["555002"] != "replay_last_battle.mtreplay")
    check("replay_finder: path_for gives the real file, None for an unknown battle",
          os.path.isfile(replay_finder.path_for(555002)) and replay_finder.path_for(999) is None)
    check("replay_finder: the header cache is written", os.path.isfile(os.path.join(paths_mod.data_dir(), "replay_index.json")))
    check("replay_finder: a second scan (served from the cache) gives the same answer", replay_finder.scan() == found)
    os.remove(os.path.join(src_dir, u"20261006_0100_ussr-R1_T34_01_karelia.mtreplay"))
    check("replay_finder: a deleted file drops out, the slot takes over", replay_finder.scan().get("555001") == "replay_last_battle.mtreplay")
    for fn in os.listdir(src_dir):  # leave the fake game folder empty for the checks that scan it later
        os.remove(os.path.join(src_dir, fn))

    # real fix (2026-09-30): capture_current_soon() alone only ever looks at
    # whatever tank is *currently selected* in the garage, so a battle
    # played in tank A while tank B stays selected (the common case - no
    # tech-tree click happened) never got a fresh marks-of-excellence
    # capture for A at all. Fixed by remembering the just-played tank's
    # typeCompDescr in _handle() and targeting it directly via
    # moe_snapshot.capture_tank_soon() on the next garage visit - same
    # pending-until-next-garage-visit shape as the replay fix just above.
    main_mod._pending_moe_tcd = None
    main_mod._remember_moe_tank({"personal": {"vehicle": {"typeCompDescr": 81}}})
    check("main: _remember_moe_tank records the just-played tank's typeCompDescr",
          main_mod._pending_moe_tcd == 81, main_mod._pending_moe_tcd)
    main_mod._remember_moe_tank({"personal": {"vehicle": {}}})
    check("main: _remember_moe_tank leaves the pending tcd alone when the record has none",
          main_mod._pending_moe_tcd == 81, main_mod._pending_moe_tcd)

    moe_calls = []
    orig_capture_tank_soon = moe_snapshot.capture_tank_soon
    moe_snapshot.capture_tank_soon = lambda tcd: moe_calls.append(tcd)
    try:
        main_mod._on_account_show_gui()
        check("main: _on_account_show_gui fires capture_tank_soon for the pending tank",
              moe_calls == [81], moe_calls)
        check("main: _on_account_show_gui clears the pending tank after consuming it",
              main_mod._pending_moe_tcd is None)
        main_mod._on_account_show_gui()
        check("main: a garage visit with nothing pending does not call capture_tank_soon again",
              moe_calls == [81], moe_calls)
    finally:
        moe_snapshot.capture_tank_soon = orig_capture_tank_soon
        main_mod._pending_moe_tcd = None

    # battleType must not get blended in the Сводка tab's stats - a bad Onslaught
    # battle shouldn't drag down (or inflate) the random-battles win rate, etc.
    rec3 = json.loads(json.dumps(rec))
    rec3["id"] = 999003
    rec3["result"] = "lose"
    rec3["battleType"] = u"Натиск"
    rec3["startedAt"] = rec["startedAt"] + 7200
    rec3["personal"]["damage"] = 100
    rec3["personal"]["markOfMastery"] = 0
    rec3["personal"]["achievements"] = []
    storage.save_battle(rec3)
    agg3 = storage.read_aggregate()
    check("storage: byType has separate buckets", set(agg3["byType"].keys()) == {u"Случайный бой", u"Натиск"},
          list(agg3["byType"].keys()))
    check("storage: byType random-battle totals unaffected by onslaught loss",
          agg3["byType"][u"Случайный бой"]["battles"] == 2 and agg3["byType"][u"Случайный бой"]["wins"] == 1,
          agg3["byType"][u"Случайный бой"])
    check("storage: byType onslaught bucket isolated",
          agg3["byType"][u"Натиск"]["battles"] == 1 and agg3["byType"][u"Натиск"]["damageSum"] == 100,
          agg3["byType"][u"Натиск"])
    check("storage: top-level totals still blend everything",
          agg3["battles"] == 3 and agg3["damageSum"] == 2400 + 800 + 100, agg3["battles"])

    # ---- aggregate.json schema-upgrade regression -------------------------
    # real bug (2026-09, confirmed via a real python.log): an aggregate.json
    # written before "bondsSum" existed threw KeyError uncaught inside
    # save_battle(), which silently skipped the players_seen/heatmap updates
    # that come *after* it too - not just the aggregate - for every battle
    # since v0.3.23 added bonds tracking.
    stale_agg = storage._blank_totals()
    del stale_agg["bondsSum"]
    stale_agg["byType"] = {}
    storage._write_json(storage.paths.aggregate_file("100"), stale_agg)
    rec4 = json.loads(json.dumps(rec))
    rec4["id"] = 999004
    rec4["startedAt"] = rec["startedAt"] + 10800
    rec4["personal"]["achievements"] = []
    storage.save_battle(rec4)
    agg4 = storage.read_aggregate()
    check("storage: aggregate survives an old-schema file missing bondsSum",
          agg4["battles"] == 1 and agg4.get("schemaVersion") == storage.AGGREGATE_SCHEMA_VERSION,
          agg4)
    check("storage: players_seen still updates even though aggregate.json needed an upgrade",
          "101" in storage.read_players_seen(), list(storage.read_players_seen().keys()))

    # ---- maybe_rebuild() recovery -------------------------------------------
    # simulates the *aftermath* of that bug: aggregate.json/players_seen.json
    # stuck stale while index.json (and the individual battle files) kept
    # growing normally - maybe_rebuild() should replay everything and catch
    # the derived stores back up to the full index.
    storage._write_json(storage.paths.aggregate_file("100"), stale_agg)
    storage._write_json(storage._players_seen_file("100"), {})
    idx_len = len(storage.read_index())
    storage.maybe_rebuild()
    agg5 = storage.read_aggregate()
    check("storage: maybe_rebuild recovers every battle still in the index",
          agg5["battles"] == idx_len and agg5.get("schemaVersion") == storage.AGGREGATE_SCHEMA_VERSION,
          (agg5["battles"], idx_len))
    before_rebuild = storage.read_aggregate()
    storage.maybe_rebuild()
    check("storage: maybe_rebuild is a no-op once schemaVersion already matches",
          storage.read_aggregate() == before_rebuild)

    # ---- backup -----------------------------------------------------------
    from statcollector import backup
    from statcollector import paths
    import zipfile
    backup_path = backup.create_backup()
    check("backup: create_backup wrote a zip", bool(backup_path) and os.path.isfile(backup_path))
    zf = zipfile.ZipFile(backup_path, "r")
    try:
        names = zf.namelist()
    finally:
        zf.close()
    check("backup: zip contains index.json", "index.json" in names, names)
    data_dir_before = paths.data_dir()
    ok = backup.restore_backup(backup_path)
    check("backup: restore_backup succeeded", ok)
    check("backup: restored index.json readable",
          os.path.isfile(os.path.join(paths.data_dir(), "index.json")))
    parent, base = os.path.dirname(data_dir_before), os.path.basename(data_dir_before)
    old_dirs = [d for d in os.listdir(parent) if d.startswith(base + "_old_")]
    check("backup: previous data preserved alongside, not deleted", len(old_dirs) == 1, old_dirs)
    marker = os.path.join(backup._backups_dir(), ".last_backup")
    with open(marker, "wb") as fh:
        fh.write(time.strftime("%Y-%m-%d").encode("utf-8"))
    before = set(os.listdir(backup._backups_dir()))
    backup.maybe_backup()
    after = set(os.listdir(backup._backups_dir()))
    check("backup: maybe_backup is a no-op the same calendar day", before == after, (before, after))

    # ---- gameface_widget ----------------------------------------------
    # real crash (2026-09-30, confirmed from a real python.log): pressing
    # F10 while the client is already loading into a battle fired this
    # widget's lobby-scoped view-load event against a UI container the
    # engine was mid-teardown on - "container 6 is still not exist!"
    # followed immediately by an unhandled TypeError reading its width/
    # height, with the log ending right there (a real crash, no clean
    # "Stat Collector stopped"). Fixed by tracking the current GUI space
    # (ServicesLocator.appLoader.onGUISpaceEntered, the same event
    # wotstat-analytics's moeLogger.py uses for the same "only in the
    # garage" gating) and refusing to open outside GuiGlobalSpaceID.LOBBY.
    from statcollector import gameface_widget

    class _FakeGuiGlobalSpaceID(object):
        LOBBY = 1
        BATTLE = 2

    sys.modules["skeletons"] = type(sys)("skeletons")
    sys.modules["skeletons.gui"] = type(sys)("skeletons.gui")
    sys.modules["skeletons.gui.app_loader"] = type(sys)("skeletons.gui.app_loader")
    sys.modules["skeletons.gui.app_loader"].GuiGlobalSpaceID = _FakeGuiGlobalSpaceID
    try:
        gameface_widget._in_lobby = True
        gameface_widget._on_gui_space_entered(_FakeGuiGlobalSpaceID.BATTLE)
        check("gameface_widget: onGUISpaceEntered(BATTLE) clears _in_lobby",
              gameface_widget._in_lobby is False)
        gameface_widget._on_gui_space_entered(_FakeGuiGlobalSpaceID.LOBBY)
        check("gameface_widget: onGUISpaceEntered(LOBBY) sets _in_lobby back",
              gameface_widget._in_lobby is True)
    finally:
        for m in ("skeletons.gui.app_loader", "skeletons.gui", "skeletons"):
            sys.modules.pop(m, None)

    gameface_widget._accessor = lambda: 12345  # valid layoutID - would proceed if allowed
    gameface_widget._is_open = False
    gameface_widget._in_lobby = False
    logged = []
    orig_note = logs_mod.note
    logs_mod.note = lambda *a, **kw: logged.append(a[0] if a else "")
    try:
        gameface_widget.open_widget()
        check("gameface_widget: open_widget refuses to open outside the garage "
              "(the actual crash fix - not just a wasted no-op)",
              gameface_widget._is_open is False
              and any("not in the garage" in str(l) for l in logged), logged)

        logged[:] = []
        gameface_widget._in_lobby = True
        gameface_widget.open_widget()
        check("gameface_widget: open_widget does NOT block on the lobby gate "
              "once actually in the garage (may still no-op further down "
              "outside a real client, but not for this reason)",
              not any("not in the garage" in str(l) for l in logged), logged)
    finally:
        logs_mod.note = orig_note
        gameface_widget._accessor = None
        gameface_widget._is_open = False
        gameface_widget._in_lobby = True

    # ---- ingame_dashboard (F10: the full dashboard inside the game, via the Gameface view) ----
    from statcollector import ingame_dashboard
    check("ingame_dashboard: on by default on F10",
          ingame_dashboard.enabled() and ingame_dashboard.hotkey_name() == "KEY_F10")
    check("gameface_widget: off by default (needs a res_map entry / one restart)",
          config.get("enable_gameface_widget") is False)
    check("gameface_widget: the full dashboard inside Gameface is OFF by default "
          "(v0.3.78 mounted it unconditionally and crashed the client)",
          config.get("gameface_full_dashboard") is False)
    gameface_widget._dash_url = "http://x/"
    gameface_widget._prepare_dashboard()
    check("gameface_widget: without the switch the page gets no dashboard address (quick-stats panel only)",
          gameface_widget._dash_url is None)
    check("gameface_widget: mini panel yields F10 to the full dashboard",
          gameface_widget._key_taken_by_dashboard() is True)
    check("gameface_widget: not available outside a client", gameface_widget.available() is False)
    fake_owg = type(sys)("openwg_gameface")
    had_owg = sys.modules.get("openwg_gameface")
    sys.modules["openwg_gameface"] = fake_owg
    try:
        check("gameface_widget: uses the installed net.openwg.gameface module when there is one",
              gameface_widget._openwg() is fake_owg)
    finally:
        if had_owg is None:
            sys.modules.pop("openwg_gameface", None)
        else:
            sys.modules["openwg_gameface"] = had_owg
    u = ingame_dashboard._file_url(u"D:\\Games\\Мир танков\\mods\\configs\\report\\index.html")
    check("ingame_dashboard: file URL is percent-encoded with forward slashes",
          u.startswith("file:///D:/Games/") and "\\" not in u and " " not in u
          and "%D0%9C" in u and u.endswith("/index.html"), u)
    check("ingame_dashboard: file URL keeps a plain path readable",
          ingame_dashboard._file_url("C:\\a b\\index.html") == "file:///C:/a%20b/index.html")
    geo = ingame_dashboard._window_geometry()
    check("ingame_dashboard: window geometry is a centred window inside the screen",
          geo[0] > 800 and geo[1] > 500 and geo[2] >= 0 and geo[3] >= 0, geo)
    cmd = ingame_dashboard._app_command("C:\\x\\msedge.exe", "file:///C:/r/index.html", (1600, 900, 160, 90))
    check("ingame_dashboard: frameless app-window command line",
          cmd == ["C:\\x\\msedge.exe", "--app=file:///C:/r/index.html", "--window-size=1600,900",
                  "--window-position=160,90"], cmd)
    config.get  # (config module already imported above)
    orig_cfg = config._cfg.get("ingame_dashboard_browser")
    config._cfg["ingame_dashboard_browser"] = sys.executable
    check("ingame_dashboard: a configured browser path wins", ingame_dashboard._browser_exe() == sys.executable)
    config._cfg["ingame_dashboard_browser"] = orig_cfg
    check("ingame_dashboard: F10 mode defaults to a frameless app window",
          config.get("ingame_dashboard_mode") == "app_window")
    calls = []
    orig_avail, orig_toggle = gameface_widget.available, gameface_widget.toggle_widget
    orig_pc, orig_app = ingame_dashboard._open_in_pc_browser, ingame_dashboard._open_app_window_async
    gameface_widget.toggle_widget = lambda: calls.append("gameface")
    ingame_dashboard._open_in_pc_browser = lambda: calls.append("pc")
    ingame_dashboard._open_app_window_async = lambda: calls.append("app")
    orig_mode = config._cfg.get("ingame_dashboard_mode")
    try:
        ingame_dashboard._last_trigger = 0.0
        ingame_dashboard.trigger()
        ingame_dashboard.trigger()  # the second key hook for the same press: debounced
        check("ingame_dashboard: F10 opens the app window (once per press)", calls == ["app"], calls)
        calls[:] = []
        config._cfg["ingame_dashboard_mode"] = "gameface"
        gameface_widget.available = lambda: True
        ingame_dashboard._last_trigger = 0.0
        ingame_dashboard.trigger()
        check("ingame_dashboard: mode gameface toggles the Gameface view", calls == ["gameface"], calls)
        calls[:] = []
        gameface_widget.available = lambda: False
        ingame_dashboard._last_trigger = 0.0
        ingame_dashboard.trigger()
        check("ingame_dashboard: gameface mode without Gameface falls back to the PC browser", calls == ["pc"], calls)
    finally:
        config._cfg["ingame_dashboard_mode"] = orig_mode
        gameface_widget.available, gameface_widget.toggle_widget = orig_avail, orig_toggle
        ingame_dashboard._open_in_pc_browser = orig_pc
        ingame_dashboard._open_app_window_async = orig_app
        ingame_dashboard._last_trigger = 0.0
    url_base = None

    # the client's browser rejects every non-Lesta address (HTTP 418) - the Gameface page reads the report over 127.0.0.1
    try:
        from urllib.request import urlopen
        from urllib.error import HTTPError
    except ImportError:
        from urllib2 import urlopen, HTTPError
    rdir = paths.report_dir()
    with open(os.path.join(rdir, "index.html"), "wb") as fh:
        fh.write(b"<html>dash</html>")
    try:
        url = ingame_dashboard.local_url("index.html")
        check("ingame_dashboard: local URL is loopback with a secret path",
              url.startswith("http://127.0.0.1:") and url.count("/") == 4
              and url == ingame_dashboard.local_url_base() + "index.html", url)
        r = urlopen(url, timeout=5)
        check("ingame_dashboard: local server serves the report page",
              r.getcode() == 200 and r.read() == b"<html>dash</html>"
              and "text/html" in r.headers.get("Content-Type", ""))
        check("ingame_dashboard: the Gameface page (origin coui://) may read it",
              r.headers.get("Access-Control-Allow-Origin") == "*")
        base = url.rsplit("/", 1)[0]
        for bad, why in ((base.rsplit("/", 1)[0] + "/wrongtoken/index.html", "wrong token"),
                         (base + "/../../etc/passwd", "path traversal"),
                         (base + "/%2e%2e/%2e%2e/secret", "encoded traversal")):
            try:
                code = urlopen(bad, timeout=5).getcode()
            except HTTPError as he:
                code = he.code
            check("ingame_dashboard: local server refuses " + why, code == 404, code)
        # one stalled connection (a half-open request) must not hold up the others: the server is threaded
        import socket as _sock
        stuck = _sock.create_connection(("127.0.0.1", int(url.split(":")[2].split("/")[0])), timeout=5)
        try:
            stuck.sendall(b"GET /")  # never finished
            t0 = time.time()
            check("ingame_dashboard: a stalled connection does not block other requests",
                  urlopen(url, timeout=5).getcode() == 200 and time.time() - t0 < 3)
        finally:
            stuck.close()
        # the opt-in symbol font (gf_font.js): bundled subset served as font/ttf, a user's symbols.ttf wins, a font file in the
        # report folder gets a font mime type (py2.7's table has none)
        fr = urlopen(base + "/font/symbols.ttf", timeout=5)
        fbody = fr.read()
        check("ingame_dashboard: GET font/symbols.ttf serves the bundled subset font (TrueType header, a few KB, font/ttf)",
              fr.getcode() == 200 and fr.headers.get("Content-Type") == "font/ttf" and fbody[:4] == b"\x00\x01\x00\x00"
              and 1000 < len(fbody) < 100 * 1024 and fr.headers.get("Access-Control-Allow-Origin") == "*", len(fbody))
        user_font = os.path.join(paths.config_dir(), "symbols.ttf")
        try:
            with open(user_font, "wb") as fh:
                fh.write(b"\x00\x01\x00\x00USERFONT")
            check("ingame_dashboard: a symbols.ttf in the config folder wins over the bundled font",
                  urlopen(base + "/font/symbols.ttf", timeout=5).read() == b"\x00\x01\x00\x00USERFONT")
            with open(user_font, "wb") as fh:
                fh.write(b"")
            check("ingame_dashboard: an empty user font file is ignored (the bundled one is served)",
                  urlopen(base + "/font/symbols.ttf", timeout=5).read() == fbody)
        finally:
            try:
                os.remove(user_font)
            except OSError:
                pass
        with open(os.path.join(rdir, "t.woff2"), "wb") as fh:
            fh.write(b"wOF2")
        try:
            check("ingame_dashboard: static font files get a font content type",
                  urlopen(base + "/t.woff2", timeout=5).headers.get("Content-Type") == "font/woff2")
        finally:
            os.remove(os.path.join(rdir, "t.woff2"))
        try:
            code = urlopen(base.rsplit("/", 1)[0] + "/wrongtoken/font/symbols.ttf", timeout=5).getcode()
        except HTTPError as he:
            code = he.code
        check("ingame_dashboard: the font needs the secret path too", code == 404, code)
        # reveal: only <digits>.mtreplay inside the replays folder can be named
        check("ingame_dashboard: reveal refuses a non-numeric / traversal id",
              not ingame_dashboard.reveal_replay("..\\..\\config") and not ingame_dashboard.reveal_replay("12a")
              and not ingame_dashboard.reveal_replay("") and not ingame_dashboard.reveal_replay(None))
        check("ingame_dashboard: reveal of a replay that does not exist is a no-op",
              not ingame_dashboard.reveal_replay("987654321"))
        try:
            code = urlopen(base + "/reveal?f=987654321", timeout=5).getcode()
        except HTTPError as he:
            code = he.code
        check("ingame_dashboard: GET /reveal for a missing replay is 404", code == 404, code)
        # open: the dashboard's link buttons (KTTC / tanki.su) -> the PC browser, https + allowlisted hosts only
        _ok = ingame_dashboard.open_url_allowed
        check("ingame_dashboard: open accepts the dashboard's own links",
              _ok("https://kttc.ru/wot/ru/user/Max_Name/") == "https://kttc.ru/wot/ru/user/Max_Name/"
              and _ok("https://tanki.su/ru/community/accounts/12002063-Max_Name/")
              and _ok("https://www.kttc.ru/x") and _ok("https://api.tanki.su/y?a=1&b=2#f")
              and _ok("https://kttc.ru/wot/ru/user/%D0%B0%D0%B1/"))
        _bad = (("http://kttc.ru/x", "plain http"), ("HTTPS://kttc.ru/x", "upper-case scheme"),
                ("https://evil.example/x", "other host"), ("https://kttc.ru.evil.example/x", "allowed name as a prefix"),
                ("https://evilkttc.ru/x", "allowed name as a suffix of a longer label"),
                ("https://kttc.ru@evil.example/x", "user info trick"), ("https://evil.example@kttc.ru/x", "user info (host after @)"),
                ("https://kttc.ru:8443/x", "port"), ("https://kttc.ru%2f@evil.example/", "encoded slash"),
                ("https://kttc.ru\\evil.example/", "backslash"), ("https://kttc.ru./x", "trailing dot"),
                ("https://.kttc.ru/x", "leading dot"), ("https://-a.kttc.ru/x", "label with a hyphen edge"),
                ("https://KTTC.ru/x", "upper-case host"), ("https://[::1]/", "IPv6"), ("https://127.0.0.1/", "IP"),
                ("javascript:alert(1)", "javascript:"), ("file:///C:/Windows/System32/calc.exe", "file:"),
                ("https:kttc.ru/x", "no slashes"), ("//kttc.ru/x", "scheme-relative"), ("https://", "empty host"),
                ("https:///x", "empty host 2"), ("ftp://kttc.ru/x", "ftp"), ("data:text/html,x", "data:"),
                ("https://kttc.ru/x y", "space"), ("https://kttc.ru/x\r\nHost:e", "control chars"),
                ('https://kttc.ru/"onmouseover', "quote"), ("https://kttc.ru/<x>", "angle brackets"),
                (u"https://kttc.ru/\u043f", "non-ASCII"), (u"https://\u043a\u0442\u0442\u0446.ru/", "IDN host"),
                ("https://kttc.ru/" + "a" * 700, "over-long"), ("", "empty"), (None, "None"), (5, "a number"),
                (["https://kttc.ru/"], "a list"), (b"https://kttc.ru/x\x00", "NUL"))
        for u_, why in _bad:
            check("ingame_dashboard: open refuses " + why, _ok(u_) is None, repr(u_)[:60])
        check("ingame_dashboard: the support sites (github / boosty / patreon / telegram / vk) are on the open allowlist",
              all(_ok(x) for x in ("https://github.com/Maxastish/mt-stat-collector", "https://boosty.to/statcollector", "https://www.patreon.com/c/StatCollector",
                                    "https://t.me/StatCollector", "https://vk.com/x", "https://vk.ru/wotstatcollector")))
        # the user's background pictures: listing, hex names (a non-ASCII URL kills the game client), no path tricks
        import binascii as _bx
        _bgd = ingame_dashboard.bg_dir()
        _nm = u"\u0422\u0435\u0441\u0442 \u0444\u043e\u043d.jpg"
        with open(os.path.join(_bgd, _nm), "wb") as _fh:
            _fh.write(b"\xff\xd8\xff\xd9")
        with open(os.path.join(_bgd, "notes.txt"), "wb") as _fh:
            _fh.write(b"x")
        _lst = ingame_dashboard.bg_list()
        check("ingame_dashboard: the backgrounds folder lists only picture files, names as text", [e["name"] for e in _lst] == [_nm], _lst)
        _hx = _bx.hexlify(_nm.encode("utf-8")).decode("ascii")
        check("ingame_dashboard: a picture is found by the hex of its UTF-8 name", ingame_dashboard.bg_find(_hx) == os.path.join(_bgd, _nm))
        check("ingame_dashboard: bg_find refuses a path, another extension and a missing file",
              ingame_dashboard.bg_find(_bx.hexlify(b"../x.jpg").decode("ascii")) is None
              and ingame_dashboard.bg_find(_bx.hexlify(b"notes.txt").decode("ascii")) is None
              and ingame_dashboard.bg_find(_bx.hexlify(b"missing.jpg").decode("ascii")) is None and ingame_dashboard.bg_find("zz") is None)
        os.remove(os.path.join(_bgd, _nm)); os.remove(os.path.join(_bgd, "notes.txt"))
        _started = []
        _orig_launch = ingame_dashboard._launch_url
        ingame_dashboard._launch_url = lambda u_: _started.append(u_) or True
        try:
            check("ingame_dashboard: open_external starts an allowed URL and nothing else",
                  ingame_dashboard.open_external("https://kttc.ru/wot/ru/user/A/") is True
                  and not ingame_dashboard.open_external("http://kttc.ru/") and not ingame_dashboard.open_external("https://evil.example/")
                  and _started == ["https://kttc.ru/wot/ru/user/A/"], _started)
            try:
                from urllib.parse import quote as _q
            except ImportError:
                from urllib import quote as _q
            del _started[:]
            code = urlopen(base + "/open?u=" + _q("https://kttc.ru/wot/ru/user/%D0%B0/", safe=""), timeout=5).getcode()
            check("ingame_dashboard: GET /open starts an allowed link (url-encoded once)",
                  code == 200 and _started == ["https://kttc.ru/wot/ru/user/%D0%B0/"], (code, _started))
            for bad_q in ("u=" + _q("https://evil.example/", safe=""), "u=" + _q("file:///C:/x", safe=""), "u=", "x=1", ""):
                try:
                    code = urlopen(base + "/open?" + bad_q, timeout=5).getcode()
                except HTTPError as he:
                    code = he.code
                check("ingame_dashboard: GET /open?" + bad_q[:30] + " is refused (403)", code == 403, code)
            try:
                code = urlopen(base.rsplit("/", 1)[0] + "/wrongtoken/open?u=" + _q("https://kttc.ru/", safe=""), timeout=5).getcode()
            except HTTPError as he:
                code = he.code
            check("ingame_dashboard: GET /open needs the secret path too", code == 404 and len(_started) == 1, (code, _started))
        finally:
            ingame_dashboard._launch_url = _orig_launch
        # the page's settings survive a game restart: GET /kv + POST /kv (ui_prefs.py, a file next to config.json)
        from statcollector import ui_prefs
        ui_prefs.reset_cache_for_tests()
        try:
            from urllib.request import Request
        except ImportError:
            from urllib2 import Request
        def _post(path, obj):
            rq = Request(base + path, data=json.dumps(obj).encode("utf-8"), headers={"Content-Type": "application/json"})
            try:
                return urlopen(rq, timeout=5).getcode()
            except HTTPError as he:
                return he.code
        check("ui_prefs: POST /kv stores a setting", _post("/kv", {"k": "sc_player_notes", "v": u'{"1":"тест"}'}) == 200)
        got = json.loads(urlopen(base + "/kv", timeout=5).read().decode("utf-8"))
        check("ui_prefs: GET /kv returns it (unicode intact)", got.get("sc_player_notes") == u'{"1":"тест"}', got)
        check("ui_prefs: the store is a file in the config folder, not in data/",
              os.path.isfile(os.path.join(paths.config_dir(), "ui_prefs.json")))
        ui_prefs.reset_cache_for_tests()
        check("ui_prefs: it is read back from the file after a restart",
              json.loads(ui_prefs.dump()).get("sc_player_notes") == u'{"1":"тест"}')
        check("ui_prefs: GET kvset (fallback) stores a small value",
              urlopen(base + "/kvset?k=sc_x&v=%D0%B0%D0%B1", timeout=5).getcode() == 200
              and json.loads(ui_prefs.dump()).get("sc_x") == u"аб")
        check("ui_prefs: GET kvset with vh= (hex of the UTF-8 bytes, ASCII-only URL) stores a Cyrillic value",
              urlopen(base + "/kvset?k=sc_hx&vh=" + u"Ваффентрагер ✓".encode("utf-8").hex() if hasattr(bytes, "hex") else base + "/kvset?k=sc_hx&vh=" + u"Ваффентрагер ✓".encode("utf-8").encode("hex"), timeout=5).getcode() == 200
              and json.loads(urlopen(base + "/kv", timeout=5).read().decode("utf-8")).get("sc_hx") == u"Ваффентрагер ✓")
        check("ui_prefs: delete via kvset d=1", urlopen(base + "/kvset?k=sc_x&d=1", timeout=5).getcode() == 200
              and "sc_x" not in json.loads(ui_prefs.dump()))
        check("ui_prefs: a bad key / a non-text value is refused",
              _post("/kv", {"k": "../x", "v": "a"}) == 400 and _post("/kv", {"k": "k", "v": 5}) == 400
              and not ui_prefs.set_value("a b", u"x"))
        ui_prefs.set_value("sc_player_notes", None)
    finally:
        ingame_dashboard.shutdown()

    # ---- gameface_widget: the full dashboard inside the game (gf_compat.js) ----
    orig_mode = config._cfg.get("ingame_dashboard_mode")
    gameface_widget._dash_url = "stale"
    config._cfg["ingame_dashboard_mode"] = "gameface"
    try:
        gameface_widget._prepare_dashboard()
        check("gameface_widget: ingame_dashboard_mode=gameface serves the dashboard to the page",
              str(gameface_widget._dash_url).startswith("http://127.0.0.1:"), gameface_widget._dash_url)
    finally:
        config._cfg["ingame_dashboard_mode"] = orig_mode
        ingame_dashboard.shutdown()
        gameface_widget._dash_url = None
    import shutil as _sh
    node = _sh.which("node") if hasattr(_sh, "which") else None
    if node:
        proc = subprocess.Popen([node, os.path.join(HERE, "page", "gf_compat_test.js")],
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        out_text = proc.communicate()[0].decode("utf-8", "replace")
        check("gf_compat.js: every crash/layout rule found in the live client holds against the real dashboard",
              proc.returncode == 0, out_text.strip()[:600])
        proc = subprocess.Popen([node, os.path.join(HERE, "page", "gf_scroll_test.js")],
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        out_text = proc.communicate()[0].decode("utf-8", "replace")
        check("gf_scroll.js: in-game scrollbars (thumb geometry, drag, re-sync, scrollLeft fallback) with fake elements",
              proc.returncode == 0, out_text.strip()[:600])
        proc = subprocess.Popen([node, os.path.join(HERE, "page", "gf_wheel_test.js")],
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        out_text = proc.communicate()[0].decode("utf-8", "replace")
        check("gf_compat.js: the in-game wheel learns its direction at the edges too and restores it from the store",
              proc.returncode == 0, out_text.strip()[:600])
        proc = subprocess.Popen([node, os.path.join(HERE, "page", "view_partial_test.js")],
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        out_text = proc.communicate()[0].decode("utf-8", "replace")
        check("dashboard.html: partial re-render (stable shell + parts) - the mounted-shell rules, signatures, tile tooltip",
              proc.returncode == 0, out_text.strip()[:600])
    else:
        print("  [skip] gf_compat.js checks need node on PATH")

    # ---- icon pack cut out of the client for the in-game page (game_icons.read_icon + loopback route gi/) ----
    import zipfile as _zip
    fake_game = os.path.join(work, "fake_game")
    pkgdir = os.path.join(fake_game, "res", "packages")
    os.makedirs(pkgdir)
    png = b"\x89PNG\r\n\x1a\nfake"
    with _zip.ZipFile(os.path.join(pkgdir, "gui-part1.pkg"), "w") as zf:
        zf.writestr("gui/maps/icons/filters/nations/ussr.png", png + b"-flag")
        zf.writestr("gui/maps/icons/vehicleTypes/24x24/heavyTank.png", png + b"-class")
        zf.writestr("gui/maps/icons/achievement/big/fighter.png", png + b"-ach-big")
        zf.writestr("gui/maps/icons/achievement/fighter.png", png + b"-ach")
    with _zip.ZipFile(os.path.join(pkgdir, "gui-part2.pkg"), "w") as zf:
        zf.writestr("gui/maps/icons/map/01_karelia.png", png + b"-map")
    from statcollector import game_icons as gi_mod
    cache_root = os.path.join(work, "gi_cache")
    check("icon pack: nation stripe request returns the client's bright flag",
          gi_mod.read_icon("nation", "ussr_131x31.png", cache_root, [fake_game]) == png + b"-flag")
    check("icon pack: class icon", gi_mod.read_icon("class", "heavyTank.png", cache_root, [fake_game]) == png + b"-class")
    check("icon pack: big achievement is preferred for big/<name>", gi_mod.read_icon("ach", "big/fighter.png", cache_root, [fake_game]) == png + b"-ach-big")
    check("icon pack: plain achievement name prefers the plain file", gi_mod.read_icon("ach", "fighter.png", cache_root, [fake_game]) == png + b"-ach")
    check("icon pack: found in a second package", gi_mod.read_icon("map", "01_karelia.png", cache_root, [fake_game]) == png + b"-map")
    check("icon pack: unknown icon / unknown kind -> None",
          gi_mod.read_icon("nation", "nowhere.png", cache_root, [fake_game]) is None and gi_mod.read_icon("zzz", "a.png", cache_root, [fake_game]) is None)
    check("icon pack: path traversal / odd names refused",
          gi_mod.candidates("map", "../../etc/passwd") == [] and gi_mod.candidates("map", "a b.png") == [] and gi_mod.candidates("map", "") == [])
    os.remove(os.path.join(pkgdir, "gui-part1.pkg"))
    check("icon pack: served from the cache once cut out (client files no longer needed)",
          gi_mod.read_icon("nation", "ussr_131x31.png", cache_root, [fake_game]) == png + b"-flag")
    # the loopback route
    os.environ["STATCOLLECTOR_GAME_DIR"] = fake_game
    gi_mod._index.clear()
    try:
        from urllib.request import urlopen as _uo
        from urllib.error import HTTPError as _he
    except ImportError:
        from urllib2 import urlopen as _uo, HTTPError as _he
    try:
        base_url = ingame_dashboard.local_url_base()
        r = _uo(base_url + "gi/map/01_karelia.png", timeout=5)
        check("icon pack: loopback route gi/<kind>/<name> serves image/png",
              r.getcode() == 200 and r.read() == png + b"-map" and "image/png" in r.headers.get("Content-Type", ""))
        try:
            code = _uo(base_url + "gi/map/none.png", timeout=5).getcode()
        except _he as he:
            code = he.code
        check("icon pack: unknown icon over the route -> 404", code == 404, code)
    finally:
        os.environ.pop("STATCOLLECTOR_GAME_DIR", None)
        ingame_dashboard.shutdown()

    # ---- early exit: battle saved from the service-channel summary ---------
    # real case (2026-10-03 python.log): two battles left early; the full results
    # never came, only the service-channel summary (xp/credits/isWinner/...) minutes
    # later - the mod used to just log it and the battle never reached the dashboard.
    svc = {"arenaUniqueID": 4242, "arenaTypeID": 16, "arenaCreateTime": 1790890735.9,
           "bonusType": 1, "guiType": 1, "team": 1, "isWinner": -1, "isPrematureLeave": False,
           "xp": 1500, "freeXP": 40, "credits": 30000, "crystal": 0,
           "playerVehicles": {"1": {"vehTypeCompDescr": 1, "xp": 1500, "credits": 31000,
                                    "markOfMastery": 2, "marksOnGun": 1,
                                    "popUpRecords": [[526, 5307]]}}}
    svc_cap = json.loads(json.dumps(capture))
    svc_cap["kills"] = [{"t": 30.0, "victimVid": "7", "attackerVid": str(svc_cap.get("playerVehicleID")),
                         "mine": True, "iDied": False},
                        {"t": 90.0, "victimVid": str(svc_cap.get("playerVehicleID")), "attackerVid": "8",
                         "mine": False, "iDied": True}]
    prec = results_mod.parse_service_channel(svc, seed, capture=svc_cap, my_account_id=100)
    check("early exit: record built from the summary", prec is not None)
    if prec:
        pp = prec["personal"]
        check("early exit: flagged partial", prec.get("partial") is True)
        check("early exit: loss detected from isWinner=-1 + team", prec["result"] == "lose", prec["result"])
        check("early exit: xp/credits/mark kept", pp["xp"] == 1500 and pp["credits"] == 31000
              and pp["markOfMastery"] == 2 and pp["freeXP"] == 40, pp)
        check("early exit: damage and WN8 are unknown (None), not a fake 0",
              pp["damage"] is None and pp["wn8"] is None and pp["blocked"] is None, pp)
        check("early exit: frags counted from the live capture", pp["frags"] == 1, pp["frags"])
        check("early exit: death taken from the capture", pp["survived"] is False)
        check("early exit: other players' damage is unknown too",
              all(pl["damage"] is None for t in prec["teams"].values() for pl in t["players"]))
        prec_b = results_mod.parse_service_channel(svc, seed, capture=dict(svc_cap, accountId="100"), my_account_id=555)
        check("early exit: an early-exit battle of account 100 pulled after logging into 555 stays account 100's "
              "(cap['accountId'] wins over the current login)",
              prec_b and prec_b["acc"] == "100" and prec_b["personal"]["accountId"] == 100,
              prec_b and (prec_b.get("acc"), prec_b["personal"]["accountId"]))
        prec_c = results_mod.parse_service_channel(svc, seed, capture=dict(svc_cap, accountId=None), my_account_id=555)
        check("early exit: without a captured owner the logged-in account is used (as before)",
              prec_c and prec_c["acc"] == "555", prec_c and prec_c.get("acc"))
        ent = storage._index_entry(prec, "2026-10/4242.json.gz")
        check("early exit: index entry carries partial + empty dmg",
              ent.get("partial") is True and ent["dmg"] is None and ent["xp"] == 1500, ent)
    # the live capture (or its last checkpoint on disk) fills in what the summary lacks (2026-10-26: "practically nothing was saved")
    live_cap = dict(svc_cap, route=[[1.0, 1.0, 2.0, 1.0], [140.0, 3.0, 4.0, 0.9]], deathAt=None,
                    extras={"feat": {"dmg": 1}, "dmg": [[10.0, "d", 7, 400], [50.0, "d", 9, 250], [60.0, "b", 8, 120], [70.0, "h", 7, "pen"]],
                            "shotShells": [[5.0, 1], [20.0, 1]]})
    plive = results_mod.parse_service_channel(svc, seed, capture=live_cap, my_account_id=100)
    check("early exit with a live record: damage, blocked, shots, hits and duration come from it",
          plive and plive["personal"]["damage"] == 650 and plive["personal"]["blocked"] == 120 and plive["personal"]["shots"] == 2
          and plive["personal"]["hits"] == 1 and plive["duration"] == 140 and plive.get("partial") is True and plive.get("partialLive") is True,
          plive and (plive["personal"].get("damage"), plive.get("duration")))
    check("early exit with a live record: WN8 stays unknown, the index entry says partialLive with the damage",
          plive and plive["personal"]["wn8"] is None and
          storage._index_entry(plive, "2026-10/4243.json.gz").get("partialLive") is True and
          storage._index_entry(plive, "2026-10/4243.json.gz")["dmg"] == 650)
    # statistics by patch: the game's version goes into the record and the index entry (the capture's own value wins over the client's)
    pver = results_mod.parse_service_channel(svc, seed, capture=dict(svc_cap, gameVersion="1.46.0.0"), my_account_id=100)
    check("game version: in the record and in the index entry", pver and pver.get("gameVersion") == "1.46.0.0" and
          storage._index_entry(pver, "2026-10/4244.json.gz").get("ver") == "1.46.0.0", pver and pver.get("gameVersion"))
    nocap = results_mod.parse_service_channel(svc, seed, capture=None, my_account_id=100)
    check("early exit: still saved when the capture is gone (client restarted)",
          nocap is not None and nocap["personal"]["xp"] == 1500 and nocap.get("partial") is True)
    check("early exit: frags unknown (None) without a capture",
          nocap is not None and nocap["personal"]["frags"] is None)

    saved, pulled, handled_full = [], [], []
    orig_save, orig_lobby = main_mod.storage.save_battle, ingame_dashboard._in_lobby
    orig_pull_fn, orig_handle = main_mod._try_pull_battle_results, main_mod._handle
    main_mod.storage.save_battle = lambda r: saved.append(r) or True
    main_mod._try_pull_battle_results = lambda uid: pulled.append(uid)
    main_mod._handle = lambda payload: handled_full.append(payload)
    orig_seen = set(main_mod._seen_arenas)
    try:
        main_mod._service_pending.clear()
        main_mod._service_pending[4242] = svc
        ingame_dashboard._in_lobby = lambda: False
        main_mod._flush_service_pending()
        check("early exit: no request and nothing written while a battle is running",
              not saved and not pulled and 4242 in main_mod._service_pending)
        ingame_dashboard._in_lobby = lambda: True
        main_mod._seen_arenas.add(4242)
        main_mod._flush_service_pending()
        check("early exit: dropped when the full results already arrived",
              not saved and not pulled and 4242 not in main_mod._service_pending)
        main_mod._seen_arenas.discard(4242)
        main_mod._service_pending[4242] = svc
        main_mod._flush_service_pending()
        check("early exit: in the garage the FULL results are requested first (not the summary)",
              pulled == [4242] and not saved)
        # full results arrive on the pull -> normal pipeline, no summary-only record
        main_mod._pull_done(4242, 0, {"common": {}, "personal": {}, "vehicles": {}})
        check("early exit: a successful pull goes through the normal results pipeline",
              len(handled_full) == 1 and not saved)
        main_mod._seen_arenas.add(4242)  # (_handle would have marked it)
        main_mod._pull_done(4242, 0, None)
        check("early exit: nothing left pending once the battle is saved",
              4242 not in main_mod._service_pending and not saved)
        main_mod._seen_arenas.discard(4242)
        # the full results never come: a few tries, then the summary is kept
        main_mod._service_pending[4242] = svc
        main_mod._pull_queue[:] = []
        for n in range(main_mod._PULL_MAX_TRIES - 1):
            main_mod._pull_done(4242, -5 if n % 2 else -10, None)
        check("early exit: still waiting for the full results after a few failed tries",
              not saved and 4242 in main_mod._service_pending and main_mod._pull_queue == [4242])
        main_mod._pull_done(4242, -10, None)
        check("early exit: after the last failed try the summary-only record is saved",
              len(saved) == 1 and saved[0].get("partial") is True and 4242 in main_mod._seen_arenas
              and 4242 not in main_mod._service_pending)
    finally:
        main_mod.storage.save_battle = orig_save
        ingame_dashboard._in_lobby = orig_lobby
        main_mod._try_pull_battle_results = orig_pull_fn
        main_mod._handle = orig_handle
        main_mod._service_pending.clear()
        main_mod._pull_queue[:] = []
        main_mod._pull_tries.clear()
        main_mod._seen_arenas.clear()
        main_mod._seen_arenas.update(orig_seen)

    # pulls go ONE AT A TIME (two back-to-back requests: the 2nd is answered RES_COOLDOWN (-5))
    requests = []

    class _FakeCache(object):
        def get(self, uid, cb):
            requests.append((uid, cb))

    class _FakePlayer(object):
        battleResultsCache = _FakeCache()

    fake_bw = type(sys)("BigWorld")
    fake_bw.player = lambda: _FakePlayer()
    fake_bw.callback = lambda *a, **kw: None
    had_bw = sys.modules.get("BigWorld")
    sys.modules["BigWorld"] = fake_bw
    orig_handle = main_mod._handle
    main_mod._handle = lambda payload: None
    try:
        main_mod._pull_queue[:] = []
        main_mod._pull_busy = False
        main_mod._try_pull_battle_results(111)
        main_mod._try_pull_battle_results(222)
        check("pull: the second request waits for the first (no back-to-back requests)",
              [r[0] for r in requests] == [111] and main_mod._pull_queue == [222], requests)
        requests[0][1](-10, None)
        main_mod._pull_pump()
        check("pull: the next one goes out after the first one answered",
              [r[0] for r in requests] == [111, 222], [r[0] for r in requests])
        main_mod._service_pending[333] = svc
        main_mod._try_pull_battle_results(333)
        check("pull: a finished battle (summary received) jumps the queue",
              main_mod._pull_queue[0] == 333, main_mod._pull_queue)
    finally:
        main_mod._handle = orig_handle
        main_mod._service_pending.clear()
        main_mod._pull_queue[:] = []
        main_mod._pull_busy = False
        main_mod._pull_token += 1
        if had_bw is None:
            sys.modules.pop("BigWorld", None)
        else:
            sys.modules["BigWorld"] = had_bw

    # ---- #13 / #15: style gun-mark art (game_icons insignia) + markBefore at battle start -----------------------
    import struct as _st
    import zlib as _zl
    import copy as _copy

    def _mk_dds(w, h, fourcc, blocks):
        hdr = bytearray(128)
        hdr[0:4] = b"DDS "
        _st.pack_into("<I", hdr, 4, 124)
        _st.pack_into("<I", hdr, 12, h)
        _st.pack_into("<I", hdr, 16, w)
        _st.pack_into("<I", hdr, 76, 32)
        _st.pack_into("<I", hdr, 80, 4)
        hdr[84:88] = fourcc
        return bytes(hdr) + b"".join(blocks)

    def _dxt5_block(a0, a1, abits, c0, c1, cbits):
        return _st.pack("<BBHI", a0, a1, abits & 0xffff, abits >> 16) + _st.pack("<HHI", c0, c1, cbits)

    # red, opaque everywhere (alpha idx 0 = a0=255, color idx 0 = c0 = 0xF800); and a block whose pixel 0 uses
    # alpha index 1 (= a1 = 0) and colour index 1 (= c1 = black), pixel 1 colour index 2 (2/3 c0 + 1/3 c1)
    blk_red = _dxt5_block(255, 0, 0, 0xF800, 0x0000, 0)
    blk_mix = _dxt5_block(255, 0, 1, 0xF800, 0x0000, 1 | (2 << 2))
    w, h, rgba = game_icons.decode_dds(_mk_dds(8, 4, b"DXT5", [blk_red, blk_mix]))
    rgba = bytearray(rgba)
    check("insignia: DXT5 decode size", (w, h, len(rgba)) == (8, 4, 8 * 4 * 4), (w, h, len(rgba)))
    check("insignia: DXT5 solid block decodes to opaque red", tuple(rgba[0:4]) == (255, 0, 0, 255), tuple(rgba[0:4]))
    check("insignia: DXT5 alpha + colour index 1 -> transparent black", tuple(rgba[16:20]) == (0, 0, 0, 0), tuple(rgba[16:20]))
    check("insignia: DXT5 colour index 2 is the 2/3 - 1/3 mix",
          tuple(rgba[20:24]) == ((2 * 255 + 0) // 3, 0, 0, 255), tuple(rgba[20:24]))
    # DXT1 with c0 <= c1: index 3 is transparent black; c0 > c1: index 3 is the 1/3 - 2/3 mix
    w1, h1, px1 = game_icons.decode_dds(_mk_dds(4, 4, b"DXT1", [_st.pack("<HHI", 0x001F, 0xF800, 3)]))
    check("insignia: DXT1 3-colour mode index 3 is transparent", tuple(bytearray(px1)[0:4]) == (0, 0, 0, 0))
    bad = False
    for broken in (b"", b"DDS " + b"\0" * 20, _mk_dds(4, 4, b"ATI2", [b"\0" * 16]), _mk_dds(8, 8, b"DXT5", [blk_red])):
        try:
            game_icons.decode_dds(broken)
        except ValueError:
            continue
        bad = True
    check("insignia: unsupported / truncated dds raises ValueError only", not bad)

    def _png_pixels(png):
        assert png[:8] == b"\x89PNG\r\n\x1a\n"
        pos, idat, ihdr = 8, b"", None
        while pos < len(png):
            ln, tag = _st.unpack(">I4s", png[pos:pos + 8])
            body = png[pos + 8:pos + 8 + ln]
            crc = _st.unpack(">I", png[pos + 8 + ln:pos + 12 + ln])[0]
            assert crc == (_zl.crc32(tag + body) & 0xffffffff), "bad crc"
            if tag == b"IHDR":
                ihdr = _st.unpack(">IIBBBBB", body)
            elif tag == b"IDAT":
                idat += body
            pos += 12 + ln
        raw = _zl.decompress(idat)
        wd, ht = ihdr[0], ihdr[1]
        rows = [raw[y * (wd * 4 + 1) + 1:(y + 1) * (wd * 4 + 1)] for y in range(ht)]
        return wd, ht, ihdr[2:], b"".join(rows)

    pw, ph, pmeta, pbytes = _png_pixels(game_icons.encode_png(w, h, bytes(rgba)))
    check("insignia: encode_png round-trips (RGBA8, valid crc)",
          (pw, ph, pmeta[:2]) == (8, 4, (8, 6)) and pbytes == bytes(rgba), (pw, ph, pmeta))
    one = bytearray(4 * 4 * 4)
    one[(2 * 4 + 1) * 4 + 3] = 200           # a single visible pixel at x=1, y=2
    cw, ch, cpx = game_icons.crop_alpha(4, 4, bytes(one), pad=1)
    check("insignia: crop_alpha cuts to the visible box + 1px", (cw, ch) == (3, 3) and len(cpx) == 3 * 3 * 4, (cw, ch))
    check("insignia: crop_alpha of an empty picture keeps it", game_icons.crop_alpha(4, 4, bytes(bytearray(4 * 4 * 4)))[:2] == (4, 4))

    # packed xml (BigWorld "EN\xa1b"): a tiny writer here, parsed back by the client-free reader
    def _pk(root):
        names = []

        def nid(n):
            if n not in names:
                names.append(n)
            return names.index(n)

        def enc(node):
            val, kids = node
            selfb = b""
            kid_meta, kid_data = [], b""
            end = 0
            for name, child in kids:
                if isinstance(child, tuple):
                    t, data = 0, enc(child)
                elif isinstance(child, int):
                    t, data = 2, _st.pack("<i", child)
                else:
                    t, data = 1, child.encode("utf-8")
                end += len(data)
                kid_meta.append(_st.pack("<HI", nid(name), end | (t << 28)))
                kid_data += data
            return _st.pack("<HI", len(kids), len(selfb) | 0) + b"".join(kid_meta) + selfb + kid_data
        body = enc(root)
        table = b"".join(n.encode("utf-8") + b"\0" for n in names) + b"\0"
        return b"EN\xa1b\0" + table + body

    px_tree = (None, [("itemGroup", (None, [("tags", "lockedOnVehicle x"), ("style", (None, [("id", 77)]))]))])
    parsed = game_icons.parse_packed_xml(_pk(px_tree))
    grp = game_icons._kids(parsed, "itemGroup")[0]
    check("insignia: packed xml reader gets strings, ints and nesting",
          game_icons._kid_value(grp, "tags") == "lockedOnVehicle x"
          and game_icons._kid_value(game_icons._kids(grp, "style")[0], "id") == 77)
    try:
        game_icons.parse_packed_xml(b"<xml/>")
        check("insignia: non-packed xml is rejected", False)
    except ValueError:
        check("insignia: non-packed xml is rejected", True)

    # a fake client: scripts.pkg (insignia list + one style locked to a tank + one without insignias) and
    # gui-part1.pkg with the _1/_2/_3 textures of that insignia
    ins_tmp = tempfile.mkdtemp()
    try:
        pk_dir = os.path.join(ins_tmp, "game", "res", "packages")
        os.makedirs(pk_dir)
        tex = "gui/maps/vehicles/decals/insignia/custom/Fake_Insignia_9_%d.dds"
        ins_xml = (None, [("itemGroup", (None, [("insignia", (None, [("id", 5), ("texture", tex % 3)]))]))])
        style_xml = (None, [("itemGroup", (None, [
            ("tags", "progression_required lockedOnVehicle"),
            ("vehicleFilter", (None, [("include", (None, [("vehicles", "france:F68_Fake_Tank")]))])),
            ("style", (None, [("id", 77), ("outfits", (None, [("outfit", (None, [
                ("insignias", (None, [("item", (None, [("id", 5)]))]))]))]))]))]))])
        plain_xml = (None, [("itemGroup", (None, [("style", (None, [("id", 78)]))]))])
        zf = zipfile.ZipFile(os.path.join(pk_dir, "scripts.pkg"), "w")
        zf.writestr("scripts/item_defs/customization/insignias/custom_insignias.xml", _pk(ins_xml))
        zf.writestr("scripts/item_defs/customization/styles/unified/Fake_Style_9_name.xml", _pk(style_xml))
        zf.writestr("scripts/item_defs/customization/styles/unified/Plain_name.xml", _pk(plain_xml))
        zf.close()
        zf = zipfile.ZipFile(os.path.join(pk_dir, "gui-part1.pkg"), "w")
        for n_ in (1, 2, 3):
            # an 8x8 picture: opaque red only in the top-left 4x4 block (n marks -> alpha index n-1... just distinct)
            blocks = [_dxt5_block(255, 0, 0, 0xF800 if n_ == 1 else 0x07E0 if n_ == 2 else 0x001F, 0, 0),
                      _dxt5_block(0, 0, 0, 0, 0, 0), _dxt5_block(0, 0, 0, 0, 0, 0), _dxt5_block(0, 0, 0, 0, 0, 0)]
            zf.writestr(tex % n_, _mk_dds(8, 8, b"DXT5", blocks))
        zf.close()
        fake_dirs = [os.path.join(ins_tmp, "game")]
        table = game_icons.build_insignia_table(fake_dirs)
        check("insignia: style table has the style that carries insignias, not the plain one",
              list(table["styles"].keys()) == ["77"] and table["styles"]["77"]["tex"] == tex % 3, table)
        check("insignia: a style locked to exactly one tank is found by that tank",
              table["byTank"] == {"F68_Fake_Tank": "77"}, table["byTank"])
        check("insignia: candidates for a style id name (n picks the _1/_2/_3 sibling)",
              game_icons.candidates("insignia", "s77_2.png", table) == [tex % 2])
        check("insignia: candidates for a tank name", game_icons.candidates("insignia", "t_F68_Fake_Tank_1", table) == [tex % 1])
        check("insignia: unknown style / tank / path tricks resolve to nothing",
              game_icons.candidates("insignia", "s5_1", table) == [] and game_icons.candidates("insignia", "t_Nope_1", table) == []
              and game_icons.candidates("insignia", "../x", table) == [] and game_icons.candidates("insignia", "a/b", table) == []
              and game_icons.candidates("insignia", "s77_4", table)[0].endswith("s77_4.dds"))
        cache_root = os.path.join(ins_tmp, "gi")
        png = game_icons.read_icon("insignia", "s77_2.png", cache_root, fake_dirs)
        ok_png = bool(png) and png[:4] == b"\x89PNG"
        if ok_png:
            iw, ih, _, ipx = _png_pixels(png)
            # cropped to the art (the 4x4 red/green/blue block + 1px that stays inside the 8x8 picture)
            ok_png = (iw, ih) == (5, 5)
        check("insignia: read_icon cuts the dds out of gui-part*.pkg, decodes + crops it to a PNG", ok_png, (png or b"")[:8])
        check("insignia: the decoded PNG is cached under <cache>/insignia/",
              os.path.isfile(os.path.join(cache_root, "insignia", "s77_2.png")))
        check("insignia: the style table is cached on disk too", os.path.isfile(os.path.join(cache_root, "insignia", "_styles.json")))
        check("insignia: tank form and texture-name form decode as well",
              bool(game_icons.read_icon("insignia", "t_F68_Fake_Tank_3", cache_root, fake_dirs))
              and bool(game_icons.read_icon("insignia", "Fake_Insignia_9_1", cache_root, fake_dirs)))
        check("insignia: unknown names give None (-> 404)",
              game_icons.read_icon("insignia", "s999_1", cache_root, fake_dirs) is None
              and game_icons.read_icon("insignia", "s77_1/../x", cache_root, fake_dirs) is None)
        check("insignia: no client at all gives None and no crash",
              game_icons.read_icon("insignia", "s77_1", os.path.join(ins_tmp, "gi2"), [os.path.join(ins_tmp, "nogame")]) is None)
        names = game_icons.insignia_names_in_use(fake_dirs, [
            {"tank": "france:F68_Fake_Tank", "markBefore": {"style": 77}},
            {"tank": "ussr:R1_Other", "markBefore": {"style": 999}}, {"tank": "ussr:R1_Other"}])
        check("insignia: names in use = recorded styles + tanks with a locked style",
              sorted(names) == sorted(["s77_1", "s77_2", "s77_3", "t_F68_Fake_Tank_1", "t_F68_Fake_Tank_2", "t_F68_Fake_Tank_3"]), names)
        wrote = game_icons.ensure_insignia(os.path.join(ins_tmp, "report_icons"), names, fake_dirs)
        check("insignia: ensure_insignia writes insignia_<name>.png beside the report",
              sorted(wrote) == sorted(names)
              and os.path.getsize(os.path.join(ins_tmp, "report_icons", "insignia_s77_3.png")) > 0, wrote)
    finally:
        shutil.rmtree(ins_tmp, ignore_errors=True)

    # ---- minimap art ("minimap" kind): team-base plates cut out of the battle atlas ---------------------------------
    blk_green = _dxt5_block(255, 0, 0, 0x07E0, 0x0000, 0)
    blk_blue = _dxt5_block(255, 0, 0, 0x001F, 0x0000, 0)
    atlas_dds = _mk_dds(8, 8, b"DXT5", [blk_red, blk_green, blk_blue, blk_mix])
    fw, fh, fpx = game_icons.decode_dds(atlas_dds)
    rw2, rh2, rpx2 = game_icons.decode_dds(atlas_dds, (2, 3, 4, 3))
    want = b"".join([fpx[((3 + yy) * 8 + 2) * 4:((3 + yy) * 8 + 6) * 4] for yy in range(3)])
    check("minimap: decode_dds(rect) equals the crop of the full decode, across block borders",
          (rw2, rh2) == (4, 3) and rpx2 == want, (rw2, rh2))
    rect_bad = False
    for r_ in [(6, 6, 4, 4), (-1, 0, 2, 2), (0, 0, 0, 2)]:
        try:
            game_icons.decode_dds(atlas_dds, r_)
        except ValueError:
            continue
        rect_bad = True
    check("minimap: decode_dds(rect) outside of the texture raises ValueError only", not rect_bad)
    atlas_xml = u"<root>" + u" ".join([u"<SubTexture><name> Other </name><x> 0 </x><y> 0 </y><width> 1 </width><height> 1 </height></SubTexture>", u"<SubTexture><name> AllyTeamBaseEntry_green_0 </name><x> 2 </x><y> 3 </y><width> 4 </width><height> 3 </height></SubTexture>"]) + u"</root>"
    check("minimap: atlas table lookup gives (x, y, w, h); unknown entry gives None",
          game_icons.parse_atlas_rect(atlas_xml, "AllyTeamBaseEntry_green_0") == (2, 3, 4, 3)
          and game_icons.parse_atlas_rect(atlas_xml, "Nope") is None)
    mm_tmp = tempfile.mkdtemp()
    try:
        mm_dirs = [os.path.join(mm_tmp, "game")]
        os.makedirs(os.path.join(mm_dirs[0], "res", "packages"))
        zf = zipfile.ZipFile(os.path.join(mm_dirs[0], "res", "packages", "gui-part1.pkg"), "w")
        zf.writestr("gui/flash/atlases/battleAtlas.xml", atlas_xml.encode("utf-8"))
        zf.writestr("gui/flash/atlases/battleAtlas.dds", atlas_dds)
        zf.close()
        mm_cache = os.path.join(mm_tmp, "gi")
        png = game_icons.read_icon("minimap", "ally_0.png", mm_cache, mm_dirs)
        ok_mm = bool(png) and png[1:4] == b"PNG"
        if ok_mm:
            mw, mh, _, mpx = _png_pixels(png)
            ok_mm = (mw, mh) == (4, 3) and bytes(bytearray(mpx)) == want
        check("minimap: read_icon cuts the entry's rectangle out of the atlas and decodes it to a PNG", ok_mm)
        check("minimap: the PNG is cached under <cache>/minimap/",
              os.path.isfile(os.path.join(mm_cache, "minimap", "ally_0.png")))
        check("minimap: unknown / unlisted / path-trick names give None",
              game_icons.read_icon("minimap", "ally_9", mm_cache, mm_dirs) is None
              and game_icons.read_icon("minimap", "enemy_0", mm_cache, mm_dirs) is None      # not in the fake atlas
              and game_icons.read_icon("minimap", "../ally_0", mm_cache, mm_dirs) is None
              and game_icons.read_icon("minimap", "a/ally_0", mm_cache, mm_dirs) is None)
        check("minimap: no client at all gives None and no crash",
              game_icons.read_icon("minimap", "ally_0", os.path.join(mm_tmp, "gi2"), [os.path.join(mm_tmp, "nogame")]) is None)
        wrote = game_icons.ensure_minimap(os.path.join(mm_tmp, "report_icons"), mm_dirs)
        check("minimap: ensure_minimap writes minimap_<name>.png beside the report (only what the client has)",
              wrote == ["ally_0"] and os.path.getsize(os.path.join(mm_tmp, "report_icons", "minimap_ally_0.png")) > 0, wrote)
    finally:
        shutil.rmtree(mm_tmp, ignore_errors=True)
    real_game_mm = os.environ.get("STATCOLLECTOR_GAME_DIR") or r"D:\Games\Tanki"
    if os.path.isfile(os.path.join(real_game_mm, "res", "packages", "gui-part1.pkg")):
        cut = game_icons.cut_minimap(["ally_0", "enemy_0"], [real_game_mm])
        ok_real = sorted(cut) == ["ally_0", "enemy_0"]
        if ok_real:
            gw, gh, _, gpx = _png_pixels(cut["ally_0"])
            rw_, rh_, _, rpx_ = _png_pixels(cut["enemy_0"])
            gp = bytearray(gpx)
            rp = bytearray(rpx_)
            # a 64x64 plate: transparent corner, a green (ally) / red (enemy) body, a whitish flag in the middle
            cc = (32 * 64 + 32) * 4
            ok_real = ((gw, gh) == (64, 64) and (rw_, rh_) == (64, 64) and gp[3] == 0 and rp[3] == 0
                       and gp[(32 * 64 + 8) * 4 + 1] > gp[(32 * 64 + 8) * 4] and rp[(32 * 64 + 8) * 4] > rp[(32 * 64 + 8) * 4 + 1])
        check("minimap: real client: ally_0 / enemy_0 are 64x64 plates (green / red) with transparent corners", ok_real)

    # real client files (skipped where there is no installed game): pixel-exact against Pillow when it is around
    real_game = os.environ.get("STATCOLLECTOR_GAME_DIR") or r"D:\Games\Tanki"
    real_pkg = os.path.join(real_game, "res", "packages", "gui-part2.pkg")
    if os.path.isfile(real_pkg):
        zf = zipfile.ZipFile(real_pkg)
        try:
            raw = zf.read("gui/maps/vehicles/decals/insignia/custom/ClanSeason_Insignia_140_3.dds")
        except KeyError:
            raw = None
        zf.close()
        if raw:
            rw, rh, rpx = game_icons.decode_dds(raw)
            try:
                from PIL import Image
                import io as _io
                ref = Image.open(_io.BytesIO(raw)).convert("RGBA")
                check("insignia: real ClanSeason_Insignia_140_3.dds is pixel-exact vs Pillow",
                      ref.size == (rw, rh) and ref.tobytes() == rpx)
            except ImportError:
                check("insignia: real ClanSeason_Insignia_140_3.dds decodes (no Pillow to compare)", (rw, rh) == (128, 128))
            real_table = game_icons.build_insignia_table([real_game])
            check("insignia: real client: R. Mortelle's style 31479 -> ClanSeason_Insignia_140",
                  real_table["styles"].get("31479", {}).get("tex", "").endswith("ClanSeason_Insignia_140_3.dds")
                  and real_table["byTank"].get("F68_AMX_Chasseur_de_char_46_02") == "31479")

    # --- mark_state: the tank's gun-mark state read at battle start (all client objects faked) ---
    from statcollector import mark_state

    class _FakeDossier(object):
        def __init__(self, rec):
            self.rec = rec

        def getRecordValue(self, block, key):
            if block != "achievements":
                raise KeyError(block)
            return self.rec[key]

    class _FakeOutfitComp(object):
        def __init__(self, sid):
            self.styleId = sid

    class _FakeVeh(object):
        def __init__(self, styles):
            self.styles = styles

        def getOutfitComponent(self, season):
            return _FakeOutfitComp(self.styles[season])

    class _FakeItems(object):
        def __init__(self, dossiers, vehicles):
            self.dossiers, self.vehicles = dossiers, vehicles

        def getVehicleDossier(self, tcd):
            return self.dossiers.get(tcd)

        def getItemByCD(self, tcd):
            if tcd not in self.vehicles:
                raise KeyError(tcd)
            return self.vehicles[tcd]

    class _FakeCache(object):
        def __init__(self, items):
            self.items = items

    saved_mods = dict((k, sys.modules.get(k)) for k in ("dossiers2", "dossiers2.ui", "dossiers2.ui.achievements"))
    fake_ach = type("M", (), {})()
    fake_ach.ACHIEVEMENT_BLOCK = type("B", (), {"TOTAL": "achievements"})
    sys.modules["dossiers2"] = type("M", (), {})()
    sys.modules["dossiers2.ui"] = type("M", (), {})()
    sys.modules["dossiers2.ui.achievements"] = fake_ach
    try:
        cache = _FakeCache(_FakeItems(
            {1001: _FakeDossier({"marksOnGun": 2, "damageRating": 8745, "movingAvgDamage": 2400.5}),
             1002: _FakeDossier({"marksOnGun": 0, "damageRating": 0, "movingAvgDamage": 0}),
             1003: _FakeDossier({"marksOnGun": 1, "damageRating": 6500, "movingAvgDamage": 1000})},
            {1001: _FakeVeh({1: 0, 2: 31479, 4: 0}), 1002: _FakeVeh({1: 0, 2: 0, 4: 0}), 1003: _FakeVeh({1: 5, 2: 5, 4: 5})}))
        mb = mark_state.read_before(1001, items_cache=cache)
        check("mark_state: marks, percent (hundredths -> %), moving average and the installed style",
              mb and mb["marks"] == 2 and mb["pct"] == 87.45 and mb["avg"] == 2400.5 and mb["style"] == 31479
              and mb["src"] == "dossier" and mb["at"] > 0, mb)
        mb = mark_state.read_before(1002, items_cache=cache)
        check("mark_state: no movingAvgDamage -> no percent (WG computes it for random battles only); style 0 = none",
              mb and mb["marks"] == 0 and mb["pct"] is None and mb["style"] == 0, mb)
        mb = mark_state.read_before(1003, items_cache=cache)
        check("mark_state: a style found on any season wins", mb and mb["style"] == 5 and mb["pct"] == 65.0, mb)
        mb = mark_state.read_before(4004, items_cache=cache)
        check("mark_state: tank unknown to the client -> None, no exception", mb is None, mb)
        moe_snapshot._last_values["fake:Tank_Snap"] = (55.5, 1800.0)
        mb = mark_state.read_before(4004, tank_name="fake:Tank_Snap", items_cache=cache)
        check("mark_state: no dossier percent -> the garage snapshot of this session fills it (src=snapshot)",
              mb and mb["pct"] == 55.5 and mb["src"] == "snapshot" and mb["marks"] is None and mb["style"] is None, mb)
        moe_snapshot._last_values.pop("fake:Tank_Snap", None)

        class _Boom(object):
            @property
            def items(self):
                raise RuntimeError("client not ready")
        check("mark_state: a client that raises everywhere gives None, never an exception",
              mark_state.read_before(1001, items_cache=_Boom()) is None)
        check("mark_state: no tank id -> None", mark_state.read_before(None, items_cache=cache) is None)
    finally:
        for k, v in saved_mods.items():
            if v is None:
                sys.modules.pop(k, None)
            else:
                sys.modules[k] = v

    # --- battle_capture: markBefore taken at battle start, one retry, never raises ---
    from statcollector import battle_capture as bc2
    had_bw2 = sys.modules.get("BigWorld")
    cbs = []
    fake_bw = type("BW", (), {})()
    fake_bw.callback = lambda delay, fn: cbs.append((delay, fn))
    fake_bw.player = lambda: None
    sys.modules["BigWorld"] = fake_bw
    orig_read = mark_state.read_before
    old_cur, old_caps = bc2._current_uid, dict(bc2._captures)
    try:
        class _VT(object):
            class type(object):
                compactDescr = 1234
        calls = []
        answers = [None, {"marks": 1, "pct": 70.0, "avg": 1500.0, "style": 0, "src": "dossier", "at": 1}]

        def fake_read(tcd, tank_name=None, items_cache=None):
            calls.append(tcd)
            return answers.pop(0) if answers else None
        mark_state.read_before = fake_read
        cap = bc2._new_capture()
        cap["playerVehicleID"] = 5
        bc2._captures[9001] = cap
        bc2._current_uid = 9001
        bc2._capture_mark_before(cap, {5: {"vehicleType": _VT()}}, 0)
        check("battle_capture: markBefore reads the tank I am playing (roster entry of my vehicle)", calls == [1234], calls)
        check("battle_capture: nothing read yet -> a single retry is scheduled, markBefore stays empty",
              cap["markBefore"] is None and len(cbs) == 1 and cbs[0][0] >= 3, (cap["markBefore"], len(cbs)))
        cbs[0][1]()      # the retry: BigWorld.player() is None here -> still reads (tcd from the capture's own roster)
        check("battle_capture: the retry never raises and gives up after one try",
              len(cbs) <= 2 and (cap["markBefore"] is None or cap["markBefore"].get("marks") == 1), (cap["markBefore"], len(cbs)))
        cbs[:] = []
        cap2 = bc2._new_capture()
        cap2["playerVehicleID"] = "7"
        answers[:] = [{"marks": 3, "pct": 96.5, "avg": 3000.0, "style": 31479, "src": "dossier", "at": 2}]
        bc2._capture_mark_before(cap2, {7: {"vehicleType": _VT()}}, 0)        # key type differs from the stored id
        check("battle_capture: vehicle id compared as text (roster keys vs playerVehicleID)",
              cap2["markBefore"] and cap2["markBefore"]["style"] == 31479 and not cbs, cap2["markBefore"])
        bc2._capture_mark_before(cap2, {7: {"vehicleType": _VT()}}, 0)
        check("battle_capture: a usable markBefore is read once, not overwritten", len(calls) >= 2 and cap2["markBefore"]["marks"] == 3)
        cap3 = bc2._new_capture()
        cap3["playerVehicleID"] = 1
        cap3["accountToTcd"] = {"100": 555}
        main_mod_ = sys.modules.get("statcollector.main")
        old_acc = getattr(main_mod_, "_my_account_id", None) if main_mod_ else None
        if main_mod_:
            main_mod_._my_account_id = 100
        try:
            check("battle_capture: my tank falls back to the account -> tcd map", bc2._my_tcd(cap3, {}) == 555, bc2._my_tcd(cap3, {}))
        finally:
            if main_mod_:
                main_mod_._my_account_id = old_acc

        def boom(*a, **k):
            raise RuntimeError("client internals changed")
        mark_state.read_before = boom
        cap4 = bc2._new_capture()
        cap4["playerVehicleID"] = 5
        try:
            bc2._capture_mark_before(cap4, {5: {"vehicleType": _VT()}}, 0)
            check("battle_capture: a failing read never reaches the battle start", cap4["markBefore"] is None)
        except Exception as e:
            check("battle_capture: a failing read never reaches the battle start", False, e)
        cbs[:] = []
        stale = bc2._new_capture()
        retry = bc2._make_mark_retry(stale)
        retry()
        check("battle_capture: the retry of an older battle does nothing (another one is current)", not cbs and stale["markBefore"] is None)
    finally:
        mark_state.read_before = orig_read
        bc2._current_uid = old_cur
        bc2._captures.clear()
        bc2._captures.update(old_caps)
        if had_bw2 is None:
            sys.modules.pop("BigWorld", None)
        else:
            sys.modules["BigWorld"] = had_bw2

    # --- the record + the index carry it ---
    mb_val = {"marks": 2, "pct": 88.1, "avg": 2500.0, "style": 31479, "src": "dossier", "at": 3}
    rec_mb = results_mod.parse(_copy.deepcopy(payload), seed, capture=dict(capture, markBefore=mb_val), my_account_id=100)
    check("results: markBefore from the capture lands in the record", rec_mb.get("markBefore") == mb_val, rec_mb.get("markBefore"))
    rec_nomb = results_mod.parse(_copy.deepcopy(payload), seed, capture=dict(capture, markBefore=None), my_account_id=100)
    check("results: no markBefore in the capture -> no key", "markBefore" not in rec_nomb)
    ent = storage._index_entry(rec_mb, "x.json")
    check("storage: the index entry keeps marks / pct / style of markBefore",
          ent.get("markBefore") == {"marks": 2, "pct": 88.1, "style": 31479}, ent.get("markBefore"))
    check("storage: no markBefore -> not in the index entry", "markBefore" not in storage._index_entry(rec_nomb, "x.json"))
    prec_mb = results_mod.parse_service_channel(svc, seed, capture=dict(svc_cap, markBefore=mb_val), my_account_id=100)
    check("results: an early exit (service-channel summary) keeps markBefore too",
          prec_mb and prec_mb.get("partial") and prec_mb.get("markBefore") == mb_val)
    missing_checks(work)
    accounts_checks(work, rec)

    # heat map layers of the damage: received = HP drops along the route, dealt = the battle's damage spread over its shots
    z = storage._GRID * storage._GRID
    bk = storage._blank_bucket()
    bounds = [[-100.0, -100.0], [100.0, 100.0]]
    st = {"route": [[0, 0, 0, 1.0], [1, 0, 0, 0.9], [2, 50, 50, 0.6], [3, 50, 50, 0.6], [4, 50, 50, None]],
          "shots": [[5, -50, -50], [6, -50, -50], [7, 50, -50], [8, 50, -50]]}
    storage._accumulate_bucket(bk, bounds, st, {"personal": {"damage": 1000}})
    i1 = storage._cell(bounds, 0, 0)[0]
    i2 = storage._cell(bounds, 50, 50)[0]
    i3 = storage._cell(bounds, -50, -50)[0]
    check("heatmap: damage received = the HP drops (percent) at the later route sample",
          len(bk["dmgIn"]) == z and bk["dmgIn"][i1] == 10 and bk["dmgIn"][i2] == 30 and sum(bk["dmgIn"]) == 40, [bk["dmgIn"][i1], bk["dmgIn"][i2]])
    check("heatmap: damage dealt = the battle's damage spread evenly over its shots, at the shot positions",
          bk["dmgOut"][i3] == 500 and sum(bk["dmgOut"]) == 1000, [bk["dmgOut"][i3], sum(bk["dmgOut"])])
    check("heatmap: a battle without shots / HP leaves both layers empty",
          (lambda b2: (storage._accumulate_bucket(b2, bounds, {"route": [[0, 1, 1]]}, {}), sum(b2["dmgIn"]) + sum(b2["dmgOut"]))[1] == 0)(storage._blank_bucket()))

    lazy_incremental_checks(**LAZY_ARGS)

    # browser (F9) loopback HTTP URL + POST /kv round-trip
    from statcollector import hotkey as _hotkey
    from statcollector import ingame_dashboard as _ig
    from statcollector import ui_prefs as _ui_prefs
    try:
        from urllib2 import Request, urlopen  # Python 2
    except ImportError:
        from urllib.request import Request, urlopen  # Python 3
    _ui_prefs.reset_cache_for_tests()
    f9_url = _hotkey._local_dashboard_url(u"12345")
    check("hotkey: _local_dashboard_url uses loopback HTTP and appends ?acc=",
          bool(f9_url) and f9_url.startswith("http://127.0.0.1:") and f9_url.endswith("/index.html?acc=12345"),
          f9_url)
    kv_base = f9_url.rsplit("index.html", 1)[0]
    kv_payload = json.dumps({"k": "sc_sync_test", "v": "ok_browser"}).encode("utf-8")
    req = Request(kv_base + "kv", data=kv_payload, headers={"Content-Type": "application/json"})
    resp_post = urlopen(req, timeout=5)
    check("hotkey: POST /kv stores browser setting", resp_post.read().strip() == b"ok")
    resp_get = json.loads(urlopen(kv_base + "kv", timeout=5).read().decode("utf-8"))
    check("hotkey: GET /kv returns stored browser setting", resp_get.get("sc_sync_test") == u"ok_browser", resp_get)
    _ui_prefs.set_value("sc_sync_test", None)
    _ig.shutdown()

    print("")
    if FAIL:
        print("FAILED ({0}): {1}".format(len(FAIL), ", ".join(FAIL)))
    else:
        print("ALL CHECKS PASSED")
    shutil.rmtree(work, ignore_errors=True)
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
