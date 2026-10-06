# -*- coding: utf-8 -*-
"""Several game accounts on one PC: who is logged in, who owns a battle, the list of known accounts.

One data folder holds the battles of every account the user plays; nothing is ever mixed between them (every
number, session, aggregate, MoE history, players table and heat map is per account, see storage.py). This module is
the single place that knows

* the id of the account logged in right now (``current_id()``) - the Account entity's ``databaseID`` in the garage,
  remembered by ``set_current()`` so it is still right while an Avatar (a battle) is the active entity;
* the id / display name of the owner of a battle record (``record_owner()``, ``owner_name()``);
* the small registry ``<config>/accounts.json`` (names seen at login / in battles) and the user's "hide this account"
  flag (``is_hidden()``, kept in ui_prefs.json under the key ``acc_hidden:<id>``) - both live OUTSIDE ``data/``: the
  user wipes ``data/`` now and then to test with a clean history, and a hidden account must stay hidden;
* ``account_list()`` - the ``D.accounts`` array of the report.

An account id is always a *string* of the Lesta ``databaseID`` (``"12002063"``): it is a JSON key, a folder name and
a CSS-safe token everywhere. 0 / None / "" never become an id.

Display name of an account = the user's alias, else the name last seen in a FULL battle result (the owner's roster
row: ``realName or name`` - in anonymiser / streamer mode the in-battle ``name`` is a random fake, ``realName`` is the
stable one), else the name read at login, else the id.
"""

import json
import os
import threading
import time

from statcollector import logs
from statcollector import paths

UNKNOWN = "unknown"          # bucket of a battle whose owner could not be determined at all (never 0 / None)
HIDDEN_KEY = "acc_hidden:"   # ui_prefs key prefix; value u"1" = hidden

_lock = threading.Lock()
_current = [None]            # id (str) of the account logged in, set at onAccountShowGUI
_registry = [None]           # cached accounts.json content


def norm(acc):
    """Account id as a text token, or None for 0 / None / "" / "0" / anything that is not a plausible dbid."""
    try:
        if acc is None or isinstance(acc, bool):
            return None
        s = u"{0}".format(acc).strip()
        if s.endswith("L"):
            s = s[:-1]
        if s == u"unknown":
            return UNKNOWN
        if not s.isdigit() or int(s) <= 0:
            return None
        return str(int(s))
    except Exception:
        return None


# ---------------------------------------------------------------------------
# the account that is logged in
# ---------------------------------------------------------------------------

def resolve():
    """Ask the client who is logged in right now (None when it cannot be told). Defensive: nothing here may raise.

    ``BigWorld.player().databaseID`` is the Account entity in the garage (python.log: ``[Account] showGUI
    {'databaseID': ...}`` on every login, equal to the ids stored in the battles). The entity's ``id`` is NOT a
    database id and is deliberately not used; an Avatar (in a battle) has no reliable ``databaseID`` - callers in a
    battle use ``current_id()``, which returns what the garage resolved."""
    try:
        import BigWorld
        p = BigWorld.player()
        v = norm(getattr(p, "databaseID", None))
        if v:
            return v
    except Exception:
        pass
    try:
        from account_helpers import getAccountDatabaseID
        return norm(getAccountDatabaseID())
    except Exception:
        return None


def set_current(acc, name=None):
    """Remember the account the garage resolved (main._on_account_show_gui). ``name`` (``BigWorld.player().name``,
    best effort) is only a fallback label for an account that has no battles yet."""
    acc = norm(acc)
    if not acc or acc == UNKNOWN:
        return None
    _current[0] = acc
    try:
        _touch(acc, login_name=name)
    except Exception:
        logs.exception("accounts: registry update failed")
    return acc


def current_id():
    """The id of the account that is logged in (str) or None. Cheap, safe to call in a battle."""
    if _current[0]:
        return _current[0]
    return resolve()


def login_name():
    """Name of the logged-in account as the client reports it (best effort, unverified), or None."""
    try:
        import BigWorld
        n = getattr(BigWorld.player(), "name", None)
        if n:
            return n.decode("utf-8", "replace") if isinstance(n, bytes) else u"{0}".format(n)
    except Exception:
        pass
    return None


def reset_for_tests():
    _current[0] = None
    _registry[0] = None


# ---------------------------------------------------------------------------
# registry <config>/accounts.json: {"schema": 1, "accounts": {id: {"name", "loginName", "lastLoginTs", "alias"?}}}
# ---------------------------------------------------------------------------

def _registry_file():
    return os.path.join(paths.config_dir(), "accounts.json")


def _load_locked():
    if _registry[0] is None:
        reg = {"schema": 1, "accounts": {}}
        try:
            p = _registry_file()
            if os.path.isfile(p):
                with open(p, "rb") as fh:
                    d = json.loads(fh.read().decode("utf-8"))
                if isinstance(d, dict) and isinstance(d.get("accounts"), dict):
                    reg = d
        except Exception:
            logs.exception("accounts: could not read {0}", _registry_file())
        _registry[0] = reg
    return _registry[0]


def _save_locked():
    from statcollector import storage
    p = _registry_file()
    tmp = p + ".tmp"
    with open(tmp, "wb") as fh:
        fh.write(json.dumps(_registry[0], ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    storage._replace_file(tmp, p)


def _touch(acc, name=None, login_name=None, ts=None):
    """Update one registry row; writes the file only when something changed."""
    with _lock:
        reg = _load_locked()
        row = reg["accounts"].setdefault(acc, {})
        before = json.dumps(row, sort_keys=True)
        if name:
            row["name"] = name
        if login_name:
            row["loginName"] = login_name
        if ts:
            row["lastLoginTs"] = max(row.get("lastLoginTs") or 0, int(ts))
        if json.dumps(row, sort_keys=True) != before or not os.path.isfile(_registry_file()):
            try:
                _save_locked()
            except Exception:
                logs.exception("accounts: could not write {0}", _registry_file())


def note_login(acc):
    """The account just showed its garage: name (best effort) + a login stamp. Never raises."""
    acc = set_current(acc, login_name())
    if acc:
        try:
            _touch(acc, ts=time.time())
        except Exception:
            pass
    return acc


def note_battle(acc, name, partial=False):
    """A battle of ``acc`` was saved. ``name`` (realName or name of the owner's roster row) becomes the account's
    name - except for a partial (service-channel) record whose capture-side name may be the anonymiser's fake: that
    one only fills in a name when none is known."""
    acc = norm(acc)
    if not acc or acc == UNKNOWN or not name:
        return
    try:
        if partial and known_name(acc):
            return
        with _lock:
            row = _load_locked()["accounts"].get(acc) or {}
        if row.get("name") != name:
            _touch(acc, name=name)
    except Exception:
        logs.exception("accounts: note_battle")


def known_name(acc):
    with _lock:
        row = _load_locked()["accounts"].get(norm(acc) or "") or {}
    return row.get("alias") or row.get("name") or None


def display_name(acc, from_index=None):
    """alias > name seen in battles (registry) > ``from_index`` (accName of the newest index entry) > login name > id."""
    acc = norm(acc) or UNKNOWN
    with _lock:
        row = _load_locked()["accounts"].get(acc) or {}
    return row.get("alias") or row.get("name") or from_index or row.get("loginName") or acc


# ---------------------------------------------------------------------------
# hidden flag (ui_prefs.json, not data/)
# ---------------------------------------------------------------------------

def is_hidden(acc):
    try:
        from statcollector import ui_prefs
        acc = norm(acc)
        if not acc:
            return False
        return (json.loads(ui_prefs.dump()).get(HIDDEN_KEY + acc) or u"") == u"1"
    except Exception:
        return False


def set_hidden(acc, hidden=True):
    """Hide / show an account in the dashboard's switcher. The page may do the same itself in the game
    (``localStorage['acc_hidden:<id>']='1'`` is mirrored into ui_prefs.json by the loader)."""
    from statcollector import ui_prefs
    acc = norm(acc)
    if not acc:
        return False
    return ui_prefs.set_value(HIDDEN_KEY + acc, u"1" if hidden else None)


# ---------------------------------------------------------------------------
# owner of a battle record
# ---------------------------------------------------------------------------

def record_owner(record):
    """Account id of the owner of a saved / parsed battle record: its ``acc``, else ``personal.accountId``."""
    if not isinstance(record, dict):
        return None
    return norm(record.get("acc")) or norm((record.get("personal") or {}).get("accountId"))


def owner_name(record, owner=None):
    """The owner's display name read off the record's own roster: ``realName or name`` of the row with the owner's
    id (None when the record has no such row)."""
    try:
        owner = owner or record_owner(record)
        if not owner:
            return None
        for team in (record.get("teams") or {}).values():
            for pl in team.get("players", []) or []:
                if norm(pl.get("accountId")) == owner:
                    return pl.get("realName") or pl.get("name") or None
    except Exception:
        pass
    return None


def default_id(index=None):
    """The account the dashboard opens on when nothing is chosen: the one logged in, else the owner of the newest
    battle, else None."""
    cur = current_id()
    if cur:
        return cur
    if index is None:
        from statcollector import storage
        index = storage.read_index()
    best = None
    for e in index or []:
        a = norm(e.get("acc"))
        if a and (best is None or (e.get("ts") or 0) >= best[0]):
            best = ((e.get("ts") or 0), a)
    return best[1] if best else None


def account_list(index):
    """``D.accounts``: [{id, name, hidden, battles, last}] - every account with battles in ``index`` plus the one
    logged in, newest activity first. ``last`` = ts of the newest battle (0 when it has none)."""
    rows = {}
    for e in index or []:
        a = norm(e.get("acc")) or UNKNOWN
        r = rows.setdefault(a, {"id": a, "battles": 0, "last": 0, "_nm": None, "_nts": -1})
        r["battles"] += 1
        ts = e.get("ts") or 0
        if ts > r["last"]:
            r["last"] = ts
        if e.get("accName") and ts >= r["_nts"]:
            r["_nm"], r["_nts"] = e["accName"], ts
    cur = current_id()
    if cur and cur not in rows:
        rows[cur] = {"id": cur, "battles": 0, "last": 0, "_nm": None}
    out = []
    for a, r in rows.items():
        out.append({"id": a, "name": display_name(a, r.get("_nm")), "hidden": is_hidden(a),
                    "battles": r["battles"], "last": r["last"]})
    out.sort(key=lambda r: (-(r["last"] or 0), r["id"]))
    return out
