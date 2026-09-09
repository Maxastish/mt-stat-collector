# -*- coding: utf-8 -*-
"""Diagnostic dumps to help adjust the parser against a real client."""

import json
import os
import time

from statcollector import config
from statcollector import logs
from statcollector import paths

_first_done = False
_raw_done = set()


def dump_first_result(payload):
    """Dump the first successfully-normalized results dict."""
    global _first_done
    if _first_done or not config.get("dump_first_result", True):
        return
    _first_done = True
    path = os.path.join(paths.debug_dir(), "first_result_dump.json")
    if os.path.isfile(path):
        return
    try:
        with open(path, "wb") as fh:
            fh.write(json.dumps(payload, ensure_ascii=False, indent=2,
                                default=repr).encode("utf-8"))
        logs.note("debug: wrote {0}", path)
    except Exception:
        logs.exception("debug: dump_first_result failed")


def dump_raw(args, tag):
    """Dump what the battle-results event actually handed us: arg types plus,
    for each arg, its public attributes / dict keys and a shallow repr. Runs
    once per tag so we always capture the raw shape even when normalization
    fails."""
    if tag in _raw_done:
        return
    _raw_done.add(tag)
    try:
        lines = [u"tag: {0}".format(tag), u"time: {0}".format(time.ctime()),
                 u"argc: {0}".format(len(args)), u""]
        for i, a in enumerate(args):
            lines.append(u"--- arg[{0}] type={1} ---".format(i, type(a).__name__))
            if isinstance(a, dict):
                lines.append(u"dict keys: {0}".format(sorted(a.keys())))
                for k in ("common", "arenaUniqueID", "personal"):
                    if k in a:
                        v = a[k]
                        lines.append(u"  [{0}] -> {1}".format(
                            k, sorted(v.keys()) if isinstance(v, dict) else repr(v)[:200]))
            else:
                attrs = [n for n in dir(a) if not n.startswith("__")]
                lines.append(u"attrs: {0}".format(attrs))
                for n in attrs:
                    try:
                        val = getattr(a, n)
                        if callable(val):
                            continue
                        r = repr(val)
                        lines.append(u"  .{0} = {1}".format(n, r[:300]))
                    except Exception as e:
                        lines.append(u"  .{0} -> <err {1}>".format(n, e))
            lines.append(u"")
        path = os.path.join(paths.debug_dir(), "event_{0}.txt".format(tag))
        with open(path, "wb") as fh:
            fh.write(u"\n".join(lines).encode("utf-8"))
        logs.note("debug: wrote {0}", path)
    except Exception:
        logs.exception("debug: dump_raw failed")
