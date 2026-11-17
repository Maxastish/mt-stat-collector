# -*- coding: utf-8 -*-
"""Has the data for the all-tanks record of Линия фронта arrived?

Python 3. Looks in the game's data folder for
  - data/debug/epic_results_<id>.json  (the raw results of a Frontline battle, saved by debug.dump_epic_results since 0.3.133),
  - index entries of the mode `epic` with the field `tanks` (a battle with several tanks, written since the same version).
Run it at the start of a session; when it says DATA IS HERE, the function can be finished: check the raw
file for the keys of `personal` and `vehicles`, fix `results._my_vehicles` if the format differs, then count the tanks per tank on the
«Танки» tab and show «мои танки в этом бою» on the battle page.
"""
import glob
import io
import json
import os
import sys

DATA = os.environ.get("SC_DATA", r"D:\games\Tanki\mods\configs\statcollector\data")


def main():
    raw = sorted(glob.glob(os.path.join(DATA, "debug", "epic_results_*.json")))
    idx = json.load(io.open(os.path.join(DATA, "index.json"), encoding="utf-8"))
    epic = [e for e in idx if e.get("mode") == "epic"]
    multi = [e for e in epic if e.get("tanks")]
    print("raw results of Frontline battles: %d" % len(raw))
    print("Frontline battles in the index: %d, with the list of tanks: %d" % (len(epic), len(multi)))
    if raw or multi:
        print("DATA IS HERE: the all-tanks function can be finished")
        for p in raw[:3]:
            print("  ", p)
        return 0
    print("no new Frontline data yet (play one battle of the mode with the build 0.3.133 or newer)")
    return 1


if __name__ == "__main__":
    sys.exit(main())
