# -*- coding: utf-8 -*-
"""After a play session: did the mod stall the game inside a battle?  (python 3)

    python tools/check_battle_hitches.py [--game D:/games/Tanki] [--log path/to/python.log]

Reads the mod's own lines of the game's python.log (a battle starts at "battle_capture: new arena", a report rebuild is "report_export: wrote ..."
followed by "N lazy file(s) written in X s") and the per-second FPS of the saved battles (``stream.extras.fps1``), and prints for every battle:
how many report rebuilds ran INSIDE the fight, how many seconds of the fight were under 120 FPS and the worst second.

Why: on 2026-11-27 every rebuild inside a battle froze the game for ~0.7 s (the FPS of that second was 51-54) and cost three more seconds of
140-170 FPS; outside the rebuilds the same battles ran at 198.5 FPS with not one second under 120. Since 0.3.133 (battle_gate.py) no rebuild may
start while a battle is on: the answer here must be "0 rebuilds inside battles". Exit code 1 when one ran.

The game trims python.log at its start (the tail is kept), so run this soon after the session.
"""
import argparse
import datetime
import glob
import gzip
import json
import os
import re
import sys
import time

LOW_FPS = 120
WRITE_LEAD_S = 1.2        # the first-screen part of a rebuild runs this long before its "wrote" line
LAZY_AFTER_WRITE_S = 20   # a "lazy file(s) written" line within this many seconds belongs to that "wrote"

RX_LINE = re.compile(r"^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}): .*?\[StatCollector\] (.*)$")
RX_ARENA = re.compile(r"battle_capture: new arena (\d+) ")
RX_LAZY = re.compile(r"report_export: (\d+) lazy file\(s\) written in ([\d.]+)s")


def epoch(stamp):
    return time.mktime(datetime.datetime.strptime(stamp[:19], "%Y-%m-%d %H:%M:%S").timetuple()) + int(stamp[20:23]) / 1000.0


def parse_log(path):
    arenas, wrote, lazy, held, released = [], [], [], [], []
    with open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            m = RX_LINE.match(line.rstrip("\n"))
            if not m:
                continue
            t, msg = epoch(m.group(1)), m.group(2)
            a = RX_ARENA.search(msg)
            if a:
                arenas.append((t, a.group(1)))
            elif "report_export: wrote " in msg:
                wrote.append(t)
            else:
                z = RX_LAZY.search(msg)
                if z:
                    lazy.append((t, float(z.group(2))))
                elif "a battle is on, the report rebuild waits" in msg:
                    held.append(t)
                elif "the held-back report rebuild starts" in msg:
                    released.append(t)
    return arenas, wrote, lazy, held, released


def rebuild_windows(wrote, lazy):
    """[(start, end)] of every rebuild: the first-screen part up to the "wrote" line and the lazy part after it."""
    out = []
    for w in wrote:
        end = next((le for le, _ in lazy if 0 <= le - w <= LAZY_AFTER_WRITE_S), w + 3.0)
        out.append((w - WRITE_LEAD_S, end))
    return out


def load_record(game, uid):
    hits = glob.glob(os.path.join(game, "mods", "configs", "statcollector", "data", "battles", "*", uid + ".json.gz"))
    if not hits:
        return None
    try:
        with gzip.open(hits[0]) as fh:
            return json.loads(fh.read().decode("utf-8"))
    except Exception:
        return None


def analyse(game, log_path):
    arenas, wrote, lazy, held, released = parse_log(log_path)
    windows = rebuild_windows(wrote, lazy)
    rows = []
    for base, uid in arenas:
        rec = load_record(game, uid)
        if rec is None:
            rows.append({"uid": uid, "base": base, "note": "no saved record (a replay, or the results never came)"})
            continue
        ex = ((rec.get("stream") or {}).get("extras")) or {}
        f1 = ex.get("fps1")
        if not f1 or not f1[1] or f1[0] is None:
            rows.append({"uid": uid, "base": base, "note": "the record has no per-second FPS"})
            continue
        t0, fps, start_at = f1[0], f1[1], ex.get("startAt")
        first = int(round(start_at - t0)) if start_at is not None else 0
        end_abs = base + t0 + len(fps)
        fight_from = base + (start_at if start_at is not None else t0)
        inside = [w for w in windows if w[1] >= base and w[0] <= end_abs]          # a rebuild during the loading or the fight
        in_fight = [w for w in inside if w[1] >= fight_from]
        secs = [(i, v) for i, v in enumerate(fps) if v is not None and i >= first]
        low = [(i, v) for i, v in secs if v < LOW_FPS]
        rows.append({"uid": uid, "base": base, "map": (rec.get("map") or {}).get("name") if isinstance(rec.get("map"), dict) else None,
                     "fight_s": len(secs), "low": len(low), "worst": min((v for _, v in secs), default=None),
                     "mean": (sum(v for _, v in secs) / float(len(secs))) if secs else None,
                     "rebuilds_in_battle": len(inside), "rebuilds_in_fight": len(in_fight)})
    return rows, len(windows), len(held), len(released)


def main(argv):
    ap = argparse.ArgumentParser()
    ap.add_argument("--game", default=os.environ.get("SC_GAME_DIR") or "D:/games/Tanki")
    ap.add_argument("--log", default=None)
    a = ap.parse_args(argv)
    log_path = a.log or os.path.join(a.game, "python.log")
    if not os.path.isfile(log_path):
        sys.exit("no python.log: " + log_path)
    rows, n_rebuilds, n_held, n_released = analyse(a.game, log_path)
    print("log: %s" % log_path)
    print("report rebuilds in the log: %d; held back by a battle: %d; released after a battle: %d" % (n_rebuilds, n_held, n_released))
    print()
    bad = 0
    shown = 0
    for r in rows:
        stamp = time.strftime("%m-%d %H:%M:%S", time.localtime(r["base"]))
        if "note" in r:
            print("%s  %s  %s" % (stamp, r["uid"], r["note"]))
            continue
        shown += 1
        flag = "  <-- a rebuild ran inside this battle" if r["rebuilds_in_battle"] else ""
        bad += r["rebuilds_in_battle"]
        print("%s  %s  fight %4d s  mean FPS %5.1f  worst %3s  under %d FPS: %3d s  rebuilds inside the battle: %d%s" % (
            stamp, r["uid"], r["fight_s"], r["mean"] or 0, r["worst"], LOW_FPS, r["low"], r["rebuilds_in_battle"], flag))
    print()
    print("battles with FPS data: %d; report rebuilds inside battles: %d" % (shown, bad))
    if bad:
        print("PROBLEM: the report was rebuilt during a battle (it freezes the game for ~0.7 s)")
        return 1
    print("OK: nothing of the mod's report work ran during a battle")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
