# -*- coding: utf-8 -*-
"""One-shot raw payload dump to help adjust the parser against a real client."""

import json
import os

from statcollector import config
from statcollector import logs
from statcollector import paths

_done = False


def dump_first_result(payload):
    global _done
    if _done or not config.get("dump_first_result", True):
        return
    path = os.path.join(paths.debug_dir(), "first_result_dump.json")
    if os.path.isfile(path):
        _done = True
        return
    try:
        with open(path, "wb") as fh:
            fh.write(json.dumps(payload, ensure_ascii=False, indent=2, default=repr).encode("utf-8"))
        logs.note("debug: wrote {0}".format(path))
    except Exception:
        logs.exception("debug: dump failed")
    _done = True
