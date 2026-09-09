# -*- coding: utf-8 -*-
"""Entry point for the Stat Collector mod.

Kept intentionally thin: the game imports this module and calls init() on
start-up and fini() on shut-down. All real work lives in the ``statcollector``
package so that it can be unit-tested outside the game client.
"""


def _log(msg):
    try:
        from debug_utils import LOG_NOTE
        LOG_NOTE("[StatCollector] mod_statcollector: " + msg)
    except Exception:
        try:
            print("[StatCollector] mod_statcollector: " + msg)
        except Exception:
            pass


def init():
    _log("init() called, loading package...")
    try:
        from statcollector.main import start
        start()
        _log("init() done")
    except Exception:
        try:
            from debug_utils import LOG_CURRENT_EXCEPTION
            LOG_CURRENT_EXCEPTION()
        except Exception:
            import traceback
            traceback.print_exc()


def fini():
    try:
        from statcollector.main import stop
        stop()
    except Exception:
        pass
