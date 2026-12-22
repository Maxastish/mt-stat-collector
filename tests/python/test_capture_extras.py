# -*- coding: utf-8 -*-
"""Unit tests for statcollector/capture_extras.py (Python 2.7, no game needed).

Run:  %LOCALAPPDATA%\\Python27\\python.exe tests\\python\\test_capture_extras.py
BigWorld, the dependency helpers and the client controllers are stubbed.
"""
import os
import sys
import types
import json
import zlib
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
PKG = os.path.join(os.path.dirname(os.path.dirname(HERE)), "package", "res", "scripts", "client", "statcollector")
sys.dont_write_bytecode = True

# --- stub the package without running its __init__ ---
pkg = types.ModuleType("statcollector")
pkg.__path__ = [PKG]
pkg.CONFIG_DIRNAME = "StatCollectorTest"
sys.modules["statcollector"] = pkg

from statcollector import config  # noqa: E402
from statcollector import logs  # noqa: E402

logs.note = lambda *a, **k: None
logs.warn = lambda *a, **k: None
logs.exception = lambda *a, **k: sys.stderr.write("logs.exception: %r\n" % (a,))

# battle_capture stub (only the time base is used)
bc = types.ModuleType("statcollector.battle_capture")
bc._battle_start_mono = 1000.0
bc.want = lambda cap, item: bool((cap or {}).get("collect", {}).get(item, True))   # the real one is in battle_capture.py (tested in test_collect.py)
sys.modules["statcollector.battle_capture"] = bc
pkg.battle_capture = bc

_now = [1000.0]
import time as _time_mod  # noqa: E402
_time_mod.time = lambda: _now[0]


class Ev(object):
    """Minimal Event.Event: += / -= keep a handler list."""
    def __init__(self):
        self.h = []

    def __iadd__(self, f):
        self.h.append(f)
        return self

    def __isub__(self, f):
        self.h.remove(f)
        return self

    def __call__(self, *a, **k):
        for f in list(self.h):
            f(*a, **k)


# --- BigWorld & client stubs ---
bw = types.ModuleType("BigWorld")
bw.entities = {}
bw.callbacks = []
bw.fps = (60, 55, 70)
bw.ping = 40
bw.lag = False


class Player(object):
    team = 1

    class arena(object):
        vehicles = {1: {"team": 1}, 2: {"team": 1}, 3: {"team": 2}}
        period = 2


bw.player = lambda: Player
bw.entity = lambda vid: bw.entities.get(vid)
bw.callback = lambda d, f: bw.callbacks.append((d, f))
bw.getFPS = lambda: bw.fps
bw.statPing = lambda: bw.ping
bw.statLagDetected = lambda: bw.lag
bw.vfov = 0.8                                   # vertical field of view, radians
bw.projection = lambda: type("Proj", (object,), {"fov": bw.vfov})()
bw.screenWidth = lambda: 2560
bw.screenHeight = lambda: 1440
sys.modules["BigWorld"] = bw

bfc = types.ModuleType("BattleFeedbackCommon")


class BET(object):
    SPOTTED, RADIO_ASSIST, TRACK_ASSIST, TANKING, CRIT, DAMAGE, KILL, RECEIVED_CRIT, RECEIVED_DAMAGE, STUN_ASSIST = range(10)


bfc.BATTLE_EVENT_TYPE = BET
sys.modules["BattleFeedbackCommon"] = bfc

gui = types.ModuleType("gui")
gbc = types.ModuleType("gui.battle_control")
gbcc = types.ModuleType("gui.battle_control.battle_constants")


class FET(object):
    VEHICLE_HIT = 100
    VEHICLE_RICOCHET = 101
    VEHICLE_ARMOR_PIERCED = 102


gbcc.FEEDBACK_EVENT_ID = FET
sys.modules["gui"] = gui
sys.modules["gui.battle_control"] = gbc
sys.modules["gui.battle_control.battle_constants"] = gbcc

consts = types.ModuleType("constants")


class ARENA_PERIOD(object):
    WAITING, PREBATTLE, BATTLE, AFTERBATTLE = range(4)


class EQUIPMENT_STAGES(object):
    READY, ACTIVE, COOLDOWN = 3, 5, 6


consts.ARENA_PERIOD = ARENA_PERIOD
consts.EQUIPMENT_STAGES = EQUIPMENT_STAGES
sys.modules["constants"] = consts


class Shared(object):
    pass


shared = Shared()
helpers = types.ModuleType("helpers")
dep = types.ModuleType("helpers.dependency")
dep.instance = lambda cls: Provider
helpers.dependency = dep
sys.modules["helpers"] = helpers
sys.modules["helpers.dependency"] = dep
skel = types.ModuleType("skeletons")
skg = types.ModuleType("skeletons.gui")
skb = types.ModuleType("skeletons.gui.battle_session")
skb.IBattleSessionProvider = object
sys.modules["skeletons"] = skel
sys.modules["skeletons.gui"] = skg
sys.modules["skeletons.gui.battle_session"] = skb


class Provider(object):
    pass


# battle chat commands (messenger): channels.onCommandReceived(cmd)
class Channels(object):
    def __init__(self):
        self.onCommandReceived = Ev()


class MsgEvents(object):
    def __init__(self):
        self.channels = Channels()


msg_events = MsgEvents()
m_root = types.ModuleType("messenger")
m_proto = types.ModuleType("messenger.proto")
m_ev = types.ModuleType("messenger.proto.events")
m_ev.g_messengerEvents = msg_events
sys.modules["messenger"] = m_root
sys.modules["messenger.proto"] = m_proto
sys.modules["messenger.proto.events"] = m_ev
m_chat = types.ModuleType("messenger_common_chat2")
m_chat.MESSENGER_ACTION_IDS = type("A", (), {"battleChatCommandFromActionID": staticmethod(
    lambda i: type("N", (), {"name": {7: "ATTACK", 9: "SPG_AIM_AREA"}.get(i, "X")})())})
sys.modules["messenger_common_chat2"] = m_chat


class Cmd(object):
    def __init__(self, cid, sender, target=0, pos=None, cell=None):
        self.cid, self.sender, self.target, self.pos, self.cell = cid, sender, target, pos, cell

    def getID(self):
        return self.cid

    def getCommandData(self):
        return {"int64Arg1": self.sender, "int32Arg1": self.target}

    def isLocationRelatedCommand(self):
        return self.pos is not None

    def getMarkedPosition(self):
        return type("P", (), {"x": self.pos[0], "z": self.pos[1]})()

    def isOnMinimap(self):
        return self.cell is not None

    def getCellIndex(self):
        return self.cell


Provider.shared = shared

from statcollector import capture_extras as ce  # noqa: E402


class Extra(object):
    def __init__(self, dmg=0, ar=0, shell=None, gold=False):
        self.dmg, self.ar, self.shell, self.gold = dmg, ar, shell, gold

    def getDamage(self):
        return self.dmg

    def getAttackReasonID(self):
        return self.ar

    def getShellType(self):
        return self.shell

    def isShellGold(self):
        return self.gold


class CritExtra(object):
    def getCritsCount(self):
        return 2

    def getShellType(self):
        return None

    def isShellGold(self):
        return False


class Event(object):
    def __init__(self, bet, target, extra):
        self.bet, self.target, self.extra = bet, target, extra

    def getBattleEventType(self):
        return self.bet

    def getTargetID(self):
        return self.target

    def getExtra(self):
        return self.extra


class Feedback(object):
    def __init__(self):
        self.onPlayerFeedbackReceived = Ev()
        self.onVehicleFeedbackReceived = Ev()


class GunSettings(object):
    def getShellDescriptor(self, cd):
        d = type("D", (), {})()
        d.kind, d.caliber, d.damage, d.isGold = "ARMOR_PIERCING", 105.0, (320, 100), False
        return d

    def getPiercingPower(self, cd):
        return (248, 200)


class Ammo(object):
    def __init__(self):
        self.onShellsAdded = Ev()
        self.onShellsUpdated = Ev()
        self.layout = [(11, (30, 5)), (22, (10, 0))]

    def getGunSettings(self):
        return GunSettings()

    def getShellsLayout(self):
        return iter(self.layout)


class Descr(object):
    def __init__(self, name):
        self.name = name


class Item(object):
    def __init__(self, name, stage, qty):
        self.d, self.stage, self.qty = Descr(name), stage, qty

    def getDescriptor(self):
        return self.d

    def getStage(self):
        return self.stage

    def getQuantity(self):
        return self.qty


class Equipments(object):
    def __init__(self):
        self.onEquipmentAdded = Ev()
        self.onEquipmentUpdated = Ev()
        self.items = {7: Item("extinguisher", 3, 2)}

    def getEquipments(self):
        return self.items


class Ent(object):
    def __init__(self, hp, mx):
        self.health, self.maxHealth = hp, mx


def new_cap():
    return {"playerVehicleID": 1}


class PureTests(unittest.TestCase):
    def test_pack_event_trims_defaults(self):
        self.assertEqual(ce.pack_event(1.5, "d", 3, 320), [1.5, "d", 3, 320])
        self.assertEqual(ce.pack_event(1.5, "d", 3, 320, 0, 1), [1.5, "d", 3, 320, 0, 1])
        self.assertEqual(ce.pack_event(1.5, "d", 3, 320, 0, None, 2), [1.5, "d", 3, 320, 0, None, 2])
        self.assertEqual(ce.pack_event(1.5, "r", 3, 0), [1.5, "r", 3, 0])

    def test_decode_event(self):
        kinds = {BET.DAMAGE: "d", BET.CRIT: "c"}
        ev = Event(BET.DAMAGE, 3, Extra(dmg=320, ar=0, shell=1, gold=True))
        self.assertEqual(ce.decode_event(ev, kinds, 1, lambda v: False), ("d", 3, 320, 0, 1, 1))
        ev = Event(BET.DAMAGE, 2, Extra(dmg=50))
        self.assertEqual(ce.decode_event(ev, kinds, 1, lambda v: True)[5], 2)          # ally target
        ev = Event(BET.DAMAGE, 1, Extra(dmg=50, ar=1))
        self.assertEqual(ce.decode_event(ev, kinds, 1, lambda v: True)[5], 4)          # myself (fire)
        self.assertEqual(ce.decode_event(Event(BET.CRIT, 3, CritExtra()), kinds, 1, lambda v: False), ("c", 3, 2, 0, None, 0))
        self.assertIsNone(ce.decode_event(Event(BET.KILL, 3, None), kinds, 1, lambda v: False))

    def test_hp_step_changes_only(self):
        series, last, mx, st = {}, {}, {}, {"points": 0}
        self.assertFalse(ce.hp_step(series, last, mx, 5.0, 3, None, None, st))        # never seen
        self.assertTrue(ce.hp_step(series, last, mx, 5.0, 3, 1500, 1500, st))
        self.assertFalse(ce.hp_step(series, last, mx, 10.0, 3, 1500, 1500, st))        # same -> nothing
        self.assertTrue(ce.hp_step(series, last, mx, 15.0, 3, 900, 1500, st))
        self.assertTrue(ce.hp_step(series, last, mx, 20.0, 3, None, None, st))         # lost sight -> -1
        self.assertFalse(ce.hp_step(series, last, mx, 25.0, 3, None, None, st))
        self.assertEqual(series, {"3": [[5.0, 1500], [15.0, 900], [20.0, -1]]})
        self.assertEqual(mx, {"3": 1500})

    def test_hp_caps(self):
        series, last, mx, st = {}, {}, {}, {"points": 0}
        for i in range(500):
            ce.hp_step(series, last, mx, float(i), 9, 1000 - i, 1000, st)
        self.assertEqual(len(series["9"]), ce._HP_PER_VEHICLE_MAX)
        st2 = {"points": ce._HP_POINTS_MAX}
        self.assertFalse(ce.hp_step({}, {}, {}, 1.0, 5, 100, 100, st2))

    def test_put_second(self):
        series = [None, []]
        ce._put_second(series, 10.2, 60)
        ce._put_second(series, 11.1, 58)
        ce._put_second(series, 14.0, 20)          # a gap of two missed ticks
        ce._put_second(series, 14.4, 99)          # the same second again is ignored
        ce._put_second(series, 15.0, None)        # nothing to store
        self.assertEqual(series, [10.2, [60, 58, None, None, 20]])
        ce._put_second(series, 5.0, 1)            # before the start: ignored
        self.assertEqual(len(series[1]), 5)

    def test_perf(self):
        win = {"t0": None, "fps": [], "ping": [], "lag": 0}
        self.assertIsNone(ce.perf_flush(win, 5.0))
        for f, p in ((60, 30), (40, 50), (50, 40)):
            ce.perf_add(win, f, p, False)
        ce.perf_add(win, 50, 40, True)
        row = ce.perf_flush(win, 5.0)
        self.assertEqual(row, [5.0, 40, 50, 30, 40, 50, 1])
        self.assertEqual(win["fps"], [])

    def test_fov_now(self):
        import math
        bw.vfov = math.radians(60.0)
        got = ce._fov_now()
        self.assertAlmostEqual(got, math.degrees(2 * math.atan(math.tan(math.radians(30.0)) * 16.0 / 9.0)), places=6)
        self.assertTrue(91 < got < 92)            # 60 degrees vertical at 16:9 = about 91.5 horizontal

    def test_fov_series_in_tick(self):
        import math
        bw.vfov = math.radians(75.0)
        cap = new_cap()
        ce.start(cap)
        ce.tick(cap, 1.0)
        self.assertEqual(cap["extras"]["fov1"][0], 1.0)
        self.assertEqual(len(cap["extras"]["fov1"][1]), 1)
        self.assertEqual(cap["extras"]["fov1"][1][0], 107)

    def test_fps_of(self):
        self.assertEqual(ce._fps_of((60, 55.4, 70)), 55)
        self.assertEqual(ce._fps_of(48.2), 48)

    def test_equip_used(self):
        self.assertFalse(ce.equip_used(None, 5, 1))
        self.assertTrue(ce.equip_used((3, 2), 3, 1))      # quantity dropped
        self.assertTrue(ce.equip_used((3, 2), 5, 2))      # became active
        self.assertFalse(ce.equip_used((5, 2), 5, 2))
        self.assertTrue(ce.equip_used((3, 2), 6, 2))      # ready -> cooldown

    def test_shell_info(self):
        d = type("D", (), {})()
        d.kind, d.caliber, d.damage = "HIGH_EXPLOSIVE", 105, (400, 120)
        self.assertEqual(ce.shell_info(d, 53), ["HIGH_EXPLOSIVE", 105.0, 400, 53, 0])
        self.assertEqual(ce.shell_info(object(), None), [None, None, None, None, 0])


class LifecycleTests(unittest.TestCase):
    def setUp(self):
        ce.stop()
        bw.callbacks[:] = []
        bw.entities.clear()
        bw.entities.update({1: Ent(1200, 1200), 2: Ent(800, 800), 3: Ent(1500, 1500)})
        shared.feedback = Feedback()
        shared.ammo = Ammo()
        shared.equipments = Equipments()
        config._cfg.update({"capture_extras": True, "capture_damage_events": True, "capture_hp_series": True,
                            "capture_shells": True, "capture_equipment": True, "capture_ping_fps": True})
        _now[0] = 1000.0

    def tearDown(self):
        ce.stop()

    def test_full_battle(self):
        cap = new_cap()
        ce.start(cap)
        ex = cap["extras"]
        self.assertEqual(ex["feat"], {"hp": 1, "perf": 1, "dmg": 1, "shells": 1, "equip": 1, "cmds": 1})
        self.assertEqual(ex["ammo0"], {"11": 30, "22": 10})
        self.assertEqual(ex["shells"]["11"], ["ARMOR_PIERCING", 105.0, 320, 248, 0])
        self.assertEqual(ex["equip"], [["extinguisher", 2]])
        # damage
        _now[0] = 1010.0
        shared.feedback.onPlayerFeedbackReceived([Event(BET.DAMAGE, 3, Extra(dmg=320, shell=1)),
                                                  Event(BET.RECEIVED_DAMAGE, 2, Extra(dmg=40)),
                                                  Event(BET.KILL, 3, None)])
        shared.feedback.onVehicleFeedbackReceived(FET.VEHICLE_RICOCHET, 3, False)
        shared.feedback.onVehicleFeedbackReceived(999, 3, False)
        self.assertEqual(ex["dmg"], [[10.0, "d", 3, 320, 0, 1], [10.0, "r", 2, 40, 0, None, 2], [10.0, "h", 3, "ric"]])
        # shells: two shots with shell 11, one with 22
        _now[0] = 1020.0
        shared.ammo.onShellsUpdated(11, 29, 4, 0)
        shared.ammo.onShellsUpdated(22, 9, 0, 0)
        shared.ammo.onShellsUpdated(11, 28, 3, 0)
        self.assertEqual(ex["shotShells"], [[20.0, 11], [20.0, 22], [20.0, 11]])
        self.assertEqual(ex["ammo1"], {"11": 28, "22": 9})
        # equipment
        _now[0] = 1030.0
        item = shared.equipments.items[7]
        item.stage = 5
        shared.equipments.onEquipmentUpdated(7, item)
        item.stage, item.qty = 6, 1
        shared.equipments.onEquipmentUpdated(7, item)
        self.assertEqual(ex["equipUse"], [[30.0, "extinguisher", 5, 2], [30.0, "extinguisher", 6, 1]])
        # ticks: hp every 5 s, perf windows, battle start
        for t in range(0, 31):
            _now[0] = 1000.0 + t
            if t == 12:
                bw.entities[3].health = 700
            if t == 20:
                del bw.entities[3]
            ce.tick(cap, float(t))
        self.assertEqual(ex["hp"]["3"], [[0.0, 1500], [15.0, 700], [20.0, -1]])
        self.assertEqual(ex["hpMax"]["3"], 1500)
        self.assertEqual(sorted(ex["hp"].keys()), ["1", "2", "3"])
        self.assertEqual(len(ex["perf"]), 6)           # windows at 5,10,..,30
        self.assertEqual(ex["perf"][0][1:], [55, 55, 40, 40, 40, 0])
        self.assertEqual(ex["startAt"], 0.0)
        # everything JSON-able and small
        blob = json.dumps(ex)
        self.assertLess(len(zlib.compress(blob.encode("utf-8"))), 3000)
        # team commands: an attack order on a target, a pinged place, a minimap cell; the cap holds
        _now[0] = 1040.0
        msg_events.channels.onCommandReceived(Cmd(7, 555, target=2))
        msg_events.channels.onCommandReceived(Cmd(9, 556, pos=(120.04, -33.96), cell=17))
        self.assertEqual(ex["cmds"], [[40.0, "ATTACK", 555, 2, None, None, None],
                                      [40.0, "SPG_AIM_AREA", 556, 0, 120.0, -34.0, 17]])
        for _i in range(ce._CMDS_MAX + 100):
            msg_events.channels.onCommandReceived(Cmd(7, 1))
        self.assertEqual(len(ex["cmds"]), ce._CMDS_MAX)
        # stop unsubscribes
        ce.stop()
        self.assertEqual(msg_events.channels.onCommandReceived.h, [])
        self.assertEqual(shared.feedback.onPlayerFeedbackReceived.h, [])
        self.assertEqual(shared.feedback.onVehicleFeedbackReceived.h, [])
        self.assertEqual(shared.ammo.onShellsUpdated.h, [])
        self.assertEqual(shared.equipments.onEquipmentUpdated.h, [])
        shared.feedback.onPlayerFeedbackReceived([])       # no handler left, no error

    def test_double_start_does_not_stack(self):
        cap = new_cap()
        ce.start(cap)
        cap2 = new_cap()
        ce.start(cap2)
        self.assertEqual(len(shared.feedback.onPlayerFeedbackReceived.h), 1)
        self.assertEqual(len(shared.ammo.onShellsUpdated.h), 1)
        shared.feedback.onPlayerFeedbackReceived([Event(BET.DAMAGE, 3, Extra(dmg=10))])
        self.assertEqual(cap["extras"]["dmg"], [])                 # the old battle gets nothing
        self.assertEqual(len(cap2["extras"]["dmg"]), 1)

    def test_master_switch_and_feature_switches(self):
        config._cfg["capture_extras"] = False
        cap = new_cap()
        ce.start(cap)
        self.assertNotIn("extras", cap)
        self.assertEqual(shared.feedback.onPlayerFeedbackReceived.h, [])
        config._cfg["capture_extras"] = True
        config._cfg["capture_damage_events"] = False
        config._cfg["capture_ping_fps"] = False
        cap = new_cap()
        ce.start(cap)
        self.assertEqual(cap["extras"]["feat"], {"hp": 1, "shells": 1, "equip": 1, "cmds": 1})
        self.assertEqual(shared.feedback.onPlayerFeedbackReceived.h, [])
        ce.tick(cap, 1.0)
        self.assertEqual(cap["extras"]["perf"], [])

    def test_battle_snapshot_of_collect_items(self):
        """the dashboard's list of what to collect (cap["collect"], collect.py) turns single features off for this battle"""
        cap = new_cap()
        cap["collect"] = {"dmg_events": False, "hp_series": False, "shells": False, "equipment": False, "team_cmds": False,
                          "perf_5s": True, "perf_1s": False}
        ce.start(cap)
        self.assertEqual(cap["extras"]["feat"], {"perf": 1})          # the sampler runs (5 s rows), nothing else attached
        self.assertEqual(shared.feedback.onPlayerFeedbackReceived.h, [])
        for t in range(1, 8):
            ce.tick(cap, float(t))
        self.assertEqual(cap["extras"]["fps1"][1], [])                 # no per-second series
        self.assertTrue(len(cap["extras"]["perf"]) >= 1)               # but the 5 s rows are there
        cap = new_cap()
        cap["collect"] = {"perf_5s": False, "perf_1s": True}
        ce.start(cap)
        for t in range(1, 8):
            ce.tick(cap, float(t))
        self.assertTrue(len(cap["extras"]["fps1"][1]) >= 1)            # per-second series only
        self.assertEqual(cap["extras"]["perf"], [])

    def test_missing_controller_retries_then_gives_up(self):
        shared.ammo = None
        cap = new_cap()
        ce.start(cap)
        self.assertNotIn("shells", cap["extras"]["feat"])
        self.assertEqual(len(bw.callbacks), 1)
        shared.ammo = Ammo()
        d, fn = bw.callbacks.pop()
        fn()
        self.assertEqual(cap["extras"]["feat"].get("shells"), 1)
        # a stale retry from a previous battle does nothing
        shared.ammo = None
        cap2 = new_cap()
        ce.start(cap2)
        d, stale = bw.callbacks.pop()
        ce.stop()
        shared.ammo = Ammo()
        stale()
        self.assertNotIn("shells", cap2["extras"]["feat"])

    def test_broken_api_does_not_raise(self):
        class Boom(object):
            def __getattr__(self, n):
                raise RuntimeError("boom")
        shared.ammo = Boom()
        shared.equipments = Boom()
        cap = new_cap()
        ce.start(cap)                      # must not raise
        self.assertEqual(cap["extras"]["feat"].get("shells"), 0)
        self.assertEqual(cap["extras"]["feat"].get("equip"), 0)
        self.assertEqual(cap["extras"]["feat"].get("dmg"), 1)
        orig = bw.getFPS
        bw.getFPS = lambda: (_ for _ in ()).throw(RuntimeError("x"))
        try:
            ce.tick(cap, 1.0)
            ce.tick(cap, 6.0)
        finally:
            bw.getFPS = orig

    def test_dmg_cap(self):
        cap = new_cap()
        ce.start(cap)
        evs = [Event(BET.DAMAGE, 3, Extra(dmg=1)) for _ in range(ce._DMG_MAX + 50)]
        shared.feedback.onPlayerFeedbackReceived(evs)
        self.assertEqual(len(cap["extras"]["dmg"]), ce._DMG_MAX)
        shared.feedback.onVehicleFeedbackReceived(FET.VEHICLE_HIT, 3, False)
        self.assertEqual(len(cap["extras"]["dmg"]), ce._DMG_MAX)


if __name__ == "__main__":
    unittest.main()
