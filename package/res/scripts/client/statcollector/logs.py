# -*- coding: utf-8 -*-
"""Logging helpers.

Inside the game client we forward to ``debug_utils`` (ends up in ``python.log``).
Outside the client (self-test) we fall back to printing so the same modules can
be exercised without BigWorld.
"""

_PREFIX = "[StatCollector]"

try:
    from debug_utils import LOG_NOTE, LOG_WARNING, LOG_ERROR, LOG_CURRENT_EXCEPTION  # noqa

    def note(msg):
        LOG_NOTE("{0} {1}".format(_PREFIX, msg))

    def warn(msg):
        LOG_WARNING("{0} {1}".format(_PREFIX, msg))

    def error(msg):
        LOG_ERROR("{0} {1}".format(_PREFIX, msg))

    def exception(msg=""):
        if msg:
            LOG_ERROR("{0} {1}".format(_PREFIX, msg))
        LOG_CURRENT_EXCEPTION()

except ImportError:  # running outside the game
    import sys
    import traceback

    def _out(level, msg):
        line = u"{0} {1}: {2}\n".format(_PREFIX, level, msg)
        try:
            sys.stdout.write(line)
        except (UnicodeEncodeError, UnicodeDecodeError):
            sys.stdout.write(line.encode("ascii", "replace").decode("ascii"))

    def note(msg):
        _out("NOTE", msg)

    def warn(msg):
        _out("WARNING", msg)

    def error(msg):
        _out("ERROR", msg)

    def exception(msg=""):
        if msg:
            _out("ERROR", msg)
        traceback.print_exc()
