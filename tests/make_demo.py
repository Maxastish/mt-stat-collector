# -*- coding: utf-8 -*-
"""Generate a populated dashboard (demo/index.html) for visual review."""
import json, os, random, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(ROOT, "package", "res", "scripts", "client"))
os.chdir(ROOT)

from statcollector import config, expected, storage, report_export, cache, paths

config.load()
ev = expected.load()

MAPS = [("10_hills", u"Рудники", "ctf"), ("05_prohorovka", u"Прохоровка", "ctf"),
        ("35_steppes", u"Степи", "domination"), ("01_karelia", u"Карелия", "assault"),
        ("18_cliff", u"Утёс", "ctf"), ("north_america", u"Малиновка", "ctf")]
TANKS = [("ussr:R80_KV-1", u"КВ-1", 5, "heavyTank"), ("germany:G80_Tiger", u"Tiger", 7, "heavyTank"),
         ("usa:A45_M46_Patton", u"M46 Patton", 9, "mediumTank"), ("ussr:R100_ST_I", u"СТ-I", 9, "heavyTank"),
         ("france:F65_ELC_AMX", u"ELC AMX", 5, "lightTank"), ("uk:GB68_FV4005", u"FV4005", 10, "AT-SPG")]
NAMES = [u"Volk", u"Medved", u"Sokol", u"Tanki_Off", u"Nagibator", u"Lहै", u"pro100igrok",
         u"WoT_Fan", u"Kotleta", u"Baklan", u"Suder", u"Fokus", u"Zver", u"Grom"]

random.seed(7)
now = int(time.time())

def mk_player(aid, team, tier_base):
    t = TANKS[random.randrange(len(TANKS))]
    return {"accountId": aid, "name": random.choice(NAMES) + str(aid % 97), "clan": random.choice(["", "", "RU", "WG"]),
            "vehicle": t[0], "vehicleName": t[1], "tier": max(1, t[2] + random.randint(-1, 0)), "class": t[3],
            "nation": t[0].split(":")[0], "survived": random.random() > 0.5,
            "damage": random.randint(0, 4000), "frags": random.randint(0, 5), "assist": random.randint(0, 1500),
            "xp": random.randint(200, 1400), "stats": None}

for i in range(40):
    m = MAPS[random.randrange(len(MAPS))]
    tk = TANKS[random.randrange(len(TANKS))]
    res = random.choice(["win", "win", "lose", "lose", "draw"])
    ts = now - (40 - i) * 3600 * random.randint(1, 6)
    dmg = random.randint(200, 5000)
    teams = {"1": {"players": [], "tierHistogram": {}, "classHistogram": {}},
             "2": {"players": [], "tierHistogram": {}, "classHistogram": {}}}
    for k in ("1", "2"):
        for j in range(15):
            aid = 1000 + i * 30 + (0 if k == "1" else 15) + j
            p = mk_player(aid, k, tk[2])
            teams[k]["players"].append(p)
            teams[k]["tierHistogram"][str(p["tier"])] = teams[k]["tierHistogram"].get(str(p["tier"]), 0) + 1
            cache.write(aid, {"account_id": aid, "name": p["name"], "fetched_at": now, "tanks_fetched_at": now,
                              "overall": {"battles": random.randint(1000, 40000),
                                          "winRate": round(random.uniform(44, 62), 2),
                                          "avgDamage": round(random.uniform(700, 3200), 1),
                                          "wn8": round(random.uniform(300, 3400), 1),
                                          "globalRating": random.randint(2000, 12000)}})
    me = {"accountId": 100, "name": u"Я", "clan": "RU", "vehicle": tk[0], "vehicleName": tk[1],
          "tier": tk[2], "class": tk[3], "nation": tk[0].split(":")[0], "survived": res == "win",
          "damage": dmg, "frags": random.randint(0, 6), "assist": random.randint(0, 2000),
          "xp": random.randint(300, 1600), "stats": None}
    teams["1"]["players"].insert(0, me)
    victim = teams["2"]["players"][random.randrange(15)]
    killer = teams["2"]["players"][random.randrange(15)]
    rec = {
        "id": 900000 + i, "startedAt": ts, "duration": random.randint(180, 600),
        "map": {"geometry": m[0], "name": m[1], "mode": m[2], "modeName": {"ctf": u"Стандартный бой", "domination": u"Встречный бой", "assault": u"Штурм"}[m[2]]},
        "battleType": u"Случайный бой", "battleTypeId": 1, "result": res, "myTeam": 1,
        "spawn": {"team": 1, "point": random.choice([1, 2]), "pos": [round(random.uniform(-400, 400), 1), 0.0, round(random.uniform(-400, 400), 1)]},
        "personal": {"accountId": 100, "vehicle": {"name": tk[0], "userName": tk[1], "tier": tk[2], "class": tk[3], "nation": tk[0].split(":")[0]},
                     "damage": dmg, "frags": me["frags"], "assistRadio": random.randint(0, 1200), "assistTrack": random.randint(0, 600), "assistStun": 0,
                     "blocked": random.randint(0, 3000), "shots": random.randint(5, 25), "hits": random.randint(4, 22), "pens": random.randint(3, 18),
                     "spotted": random.randint(0, 8), "droppedCapturePoints": random.randint(0, 3), "xp": me["xp"], "originalXP": me["xp"],
                     "credits": random.randint(20000, 120000), "freeXP": random.randint(20, 200), "survived": res == "win",
                     "wn8": round(random.uniform(200, 4200), 1), "markOfMastery": random.choice([0, 0, 0, 1, 2, 3, 4]),
                     "marksOnGun": random.choice([0, 0, 1, 1, 2, 3]),
                     "achievements": random.choice([[], [{"id": "warrior", "name": u"Воин"}], [{"id": "sniper", "name": u"Снайпер"}, {"id": "steelwall", "name": u"Стальная стена"}]])},
        "iKilled": [{"accountId": victim["accountId"], "name": victim["name"], "vehicle": victim["vehicle"], "vehicleName": victim["vehicleName"], "tier": victim["tier"]}] if me["frags"] else [],
        "killedMeBy": None if res == "win" else {"accountId": killer["accountId"], "name": killer["name"], "vehicle": killer["vehicle"], "vehicleName": killer["vehicleName"], "tier": killer["tier"]},
        "teams": teams, "collectedAt": ts, "schema": 2,
    }
    # synthetic battle stream (route + kills) for the heat-maps / timeline
    dur = rec["duration"]
    x, z = rec["spawn"]["pos"][0], rec["spawn"]["pos"][2]  # route starts at the spawn point, like a real battle
    route, hp = [], 1.0
    for tsec in range(0, dur, 3):
        x += random.uniform(-40, 40); z += random.uniform(-40, 40)
        x = max(-490, min(490, x)); z = max(-490, min(490, z))
        if random.random() < 0.15:
            hp = max(0.0, hp - random.uniform(0.1, 0.4))
        route.append([float(tsec), round(x, 1), round(z, 1), round(hp, 2)])
        if hp <= 0:
            break
    death_at = route[-1][0] if hp <= 0 else None
    kills = []
    if me["frags"]:
        for _ in range(me["frags"]):
            kt = random.uniform(10, dur - 10)
            kills.append({"t": round(kt, 1), "victimAcc": victim["accountId"], "attackerAcc": 100,
                          "victimPos": [round(random.uniform(-450, 450), 1), round(random.uniform(-450, 450), 1)],
                          "attackerPos": [round(random.uniform(-450, 450), 1), round(random.uniform(-450, 450), 1)],
                          "mine": True, "iDied": False})
    if death_at is not None:
        kills.append({"t": death_at, "victimAcc": 100, "attackerAcc": killer["accountId"],
                      "victimPos": [route[-1][1], route[-1][2]], "mine": False, "iDied": True})
    ally_routes = {}
    for pl in teams["1"]["players"][:6]:
        ax, az = random.uniform(-450, 450), random.uniform(-450, 450)
        pts = []
        for tsec in range(0, dur, 6):
            ax += random.uniform(-60, 60); az += random.uniform(-60, 60)
            ax = max(-490, min(490, ax)); az = max(-490, min(490, az))
            pts.append([float(tsec), round(ax, 1), round(az, 1)])
        ally_routes[str(pl["accountId"])] = pts
    enemy_spots = {}
    for pl in teams["2"]["players"][:8]:
        if random.random() < 0.4:
            continue  # not every enemy gets spotted in a given battle
        enemy_spots[str(pl["accountId"])] = [
            [round(random.uniform(10, dur - 10), 1), round(random.uniform(-450, 450), 1), round(random.uniform(-450, 450), 1)]
            for _ in range(random.randint(1, 4))]
    rec["stream"] = {"mapBounds": [[-500.0, -500.0], [500.0, 500.0]],
                     "route": route, "allyRoutes": ally_routes, "enemySpots": enemy_spots,
                     "kills": kills, "deathAt": death_at}
    storage.save_battle(rec)

# fake account snapshot for the "аккаунт целиком" card
snapdir = paths.snapshots_dir()
snap = {"account_id": 100, "ts": now, "date": time.strftime("%Y-%m-%d"), "battles": 21500, "wins": 11800,
        "damage_dealt": 41000000, "wn8": 2180.0, "tanks": []}
open(os.path.join(snapdir, "latest.json"), "wb").write(json.dumps(snap).encode("utf-8"))
old = dict(snap); old["ts"] = now - 40 * 86400; old["battles"] = 20200; old["wins"] = 11000; old["damage_dealt"] = 38000000; old["wn8"] = 2100.0
open(os.path.join(snapdir, "2000-01-01.json"), "wb").write(json.dumps(old).encode("utf-8"))
sess = dict(snap); sess["battles"] = 21470; sess["wins"] = 11780; sess["damage_dealt"] = 40940000
open(os.path.join(snapdir, "_session.json"), "wb").write(json.dumps(sess).encode("utf-8"))

out = report_export.write_report(background=False)  # sync: the lazy files must exist before they are copied
demo = os.path.join(ROOT, "demo", "index.html")
try:
    os.makedirs(os.path.dirname(demo))
except OSError:
    pass
import shutil
shutil.copyfile(out, demo)
icons_src = os.path.join(os.path.dirname(out), "game_icons")
if os.path.isdir(icons_src):
    icons_dst = os.path.join(os.path.dirname(demo), "game_icons")
    if os.path.isdir(icons_dst):
        shutil.rmtree(icons_dst)
    shutil.copytree(icons_src, icons_dst)
# the battle records / heat maps / players are lazy files beside index.html
lazy_src = os.path.join(os.path.dirname(out), report_export.LAZY_DIRNAME)
lazy_dst = os.path.join(os.path.dirname(demo), report_export.LAZY_DIRNAME)
if os.path.isdir(lazy_dst):
    shutil.rmtree(lazy_dst)
shutil.copytree(lazy_src, lazy_dst)
print("demo written:", demo)
