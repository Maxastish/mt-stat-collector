# -*- coding: utf-8 -*-
"""Task 31 (experiment, the way the wotstat CDP mod and the MoE Calculator do it): our own DOM inside an EXISTING hangar Gameface page instead of a
full-screen view of our own (that one takes the mouse of the garage's panels).

How: the hangar's own small pages (HangarCrewWidget 465x355, HangarAmmunitionPanelView 850x230, BattlePassEntryPointView 320x320) are ViewImpl
objects; ViewImpl._onLoading is wrapped and for the chosen hosts a tiny child view of ours is attached with ``setChildView``. The child view's model
carries an injector (openwg_gameface.gf_mod_inject) with our css / js, and openwg's page script runs that js inside the HOST page, where it builds
the widget in the host's own document. One child view with its own model per host, so other mods that inject into the same page do not clash
(the first attempt put the injector into the host's model: the CDP mod had taken that slot).

Everything is guarded: a failure only means no injection.
"""

from statcollector import config
from statcollector import logs

_installed = [False]
_BASE = "coui://gui/gameface/mods/StatCollector/"
HOST_KEY = "mods/statcollector/hostLayoutID"
_HOSTS = ("HangarCrewWidget", "HangarAmmunitionPanelView", "BattlePassEntryPointView")
_count = [0]
_classes = {}


def _openwg():
    try:
        import openwg_gameface as lib
        return lib
    except Exception:
        from statcollector.vendor import openwg_gameface as lib
        return lib


def _build_classes():
    """The model and the view of the child, built on first use (the wulf classes exist only inside the game)."""
    if _classes:
        return _classes
    from frameworks.wulf import ViewModel, ViewSettings, ViewFlags
    from gui.impl.pub import ViewImpl
    lib = _openwg()

    class HostModel(ViewModel):
        def __init__(self, properties=1, commands=0):
            super(HostModel, self).__init__(properties=properties, commands=commands)

        def _initialize(self):
            super(HostModel, self)._initialize()
            self._addStringProperty("data", u"")
            lib.gf_mod_inject(self, "StatCollectorHostWidget", styles=[_BASE + "StatCollectorHost.css"], modules=[_BASE + "StatCollectorHost.js"])

    class HostView(ViewImpl):
        layoutAccessor = lib.ModDynAccessor(HOST_KEY)

        def __init__(self):
            settings = ViewSettings(HostView.layoutAccessor(), flags=ViewFlags.VIEW, model=HostModel())
            super(HostView, self).__init__(settings)

    _classes["model"] = HostModel
    _classes["view"] = HostView
    return _classes


def install():
    if _installed[0] or not config.get("hangar_host_probe", False):
        return
    try:
        from gui.impl.pub import ViewImpl
        original = ViewImpl._onLoading

        def on_loading(obj, *args, **kwargs):
            result = original(obj, *args, **kwargs)
            try:
                name = type(obj).__name__
                if name in _HOSTS:
                    cls = _build_classes()
                    _count[0] += 1
                    obj.setChildView(cls["view"].layoutAccessor(), cls["view"]())
                    logs.note("hangar_host: child view attached to {0} (#{1})", name, _count[0])
            except Exception:
                logs.exception("hangar_host: attaching the child view failed")
            return result
        ViewImpl._onLoading = on_loading
        _installed[0] = True
        logs.note("hangar_host: ViewImpl._onLoading wrapped for {0}", ", ".join(_HOSTS))
    except Exception:
        logs.exception("hangar_host: install failed")
