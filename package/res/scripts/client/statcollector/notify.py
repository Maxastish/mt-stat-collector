# -*- coding: utf-8 -*-
"""In-garage notifications via the client's system-message center."""

from statcollector import logs


def garage_message(text, good=True):
    """Show a message in the garage notification center. Returns True on success."""
    try:
        from gui import SystemMessages
        sm_type = SystemMessages.SM_TYPE.Information if good else SystemMessages.SM_TYPE.Warning
        SystemMessages.pushMessage(text, type=sm_type)
        return True
    except Exception:
        logs.exception("notify: SystemMessages.pushMessage failed")
    try:
        from gui.SystemMessages import pushMessage, SM_TYPE
        pushMessage(text, type=(SM_TYPE.Information if good else SM_TYPE.Warning))
        return True
    except Exception:
        logs.exception("notify: fallback pushMessage failed")
    return False
