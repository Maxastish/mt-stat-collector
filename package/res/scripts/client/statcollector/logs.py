# -*- coding: utf-8 -*-
"""Logging helpers.

Formatting happens *inside* these functions (``logs.note("x {0}", value)``)
rather than at the call site, so a non-ASCII value on Python 2.7 can never blow
up a ``"...".format(...)`` before it reaches us. In the game client messages go
to ``python.log`` via ``debug_utils``; outside the client they are printed.
"""

import sys
import traceback

_PREFIX = u"[StatCollector]"

try:
    from debug_utils import LOG_NOTE, LOG_WARNING, LOG_ERROR, LOG_CURRENT_EXCEPTION
    _IN_GAME = True
    _SINKS = {"NOTE": LOG_NOTE, "WARNING": LOG_WARNING, "ERROR": LOG_ERROR}
except ImportError:
    _IN_GAME = False
    _SINKS = {}

    def LOG_CURRENT_EXCEPTION():  # noqa
        traceback.print_exc()


def _to_u(x):
    if isinstance(x, bytes):
        for enc in ("utf-8", "cp1251", "latin-1"):
            try:
                return x.decode(enc)
            except Exception:
                continue
        return repr(x)
    try:
        if isinstance(x, unicode):  # noqa: F821 (py2)
            return x
    except NameError:
        pass
    return u"{0}".format(x)


def _emit(level, template, args, with_tb):
    try:
        msg = _to_u(template)
        if args:
            msg = msg.format(*[_to_u(a) for a in args])
    except Exception:
        msg = _to_u(template)
    line = u"{0} {1}".format(_PREFIX, msg)
    if _IN_GAME:
        sink = _SINKS.get(level, _SINKS.get("NOTE"))
        try:
            sink(line.encode("utf-8"))
        except Exception:
            try:
                sink(line)
            except Exception:
                pass
    else:
        try:
            sys.stdout.write(u"{0}: {1}\n".format(level, line))
        except (UnicodeEncodeError, UnicodeDecodeError):
            safe = line.encode("ascii", "replace").decode("ascii")
            sys.stdout.write("{0}: {1}\n".format(level, safe))
    if with_tb:
        try:
            LOG_CURRENT_EXCEPTION()
        except Exception:
            pass


def note(template, *args):
    _emit("NOTE", template, args, False)


def warn(template, *args):
    _emit("WARNING", template, args, False)


def error(template, *args):
    _emit("ERROR", template, args, False)


def exception(template=u"", *args):
    _emit("ERROR", template, args, True)
