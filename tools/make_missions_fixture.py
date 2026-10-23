# -*- coding: utf-8 -*-
"""Builds tools/dashboard_tabs/fixtures/missions_<name>.json from a lbz_probe.json dump (a real client dump), through the
mod's own missions.quest_row, so the tab test runs on the real shape.   usage: python tools/make_missions_fixture.py <probe.json> <out.json>"""
import io, json, os, sys, types

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
pkg = types.ModuleType("statcollector")
pkg.__path__ = [os.path.join(root, "package", "res", "scripts", "client", "statcollector")]
sys.modules["statcollector"] = pkg
for name in ("config", "logs", "paths"):
    m = types.ModuleType("statcollector." + name)
    m.get = lambda k, d=None: d
    m.note = m.exception = lambda *a, **k: None
    sys.modules["statcollector." + name] = m
sys.path.insert(0, pkg.__path__[0])
import importlib.util
spec = importlib.util.spec_from_file_location("statcollector.missions", os.path.join(pkg.__path__[0], "missions.py"))
mi = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mi)


class Q(object):
    def __init__(self, row):
        self.row = row

    def __getattr__(self, name):
        if name.startswith("_") or name not in self.row:
            raise AttributeError(name)
        v = self.row[name]
        return lambda: v


d = json.load(io.open(sys.argv[1], encoding="utf-8"))
qs = d["personalMissions"]["getAllQuestsPM3"]["quests"]
rows = [mi.quest_row(Q(q)) for q in qs]
json.dump({"v": 1, "ts": d.get("ts"), "acc": "fixture", "ops": {}, "quests": rows}, io.open(sys.argv[2], "w", encoding="utf-8"),
          ensure_ascii=False, separators=(",", ":"))
print(len(rows), "rows")
