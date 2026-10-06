# -*- coding: utf-8 -*-
"""One-time split of the pre-accounts data folder into per-account stores (run from storage.maybe_rebuild at start).

Before accounts existed everything the user played - possibly with several game accounts - went into ONE index, ONE
aggregate.json, ONE players_seen.json, ONE heat map per map, ONE baseline. Now (see storage.py / accounts.py):

    data/index.json                       every battle; each entry carries ``acc`` (text dbid) + ``accName``
    data/accounts/<acc>/aggregate.json    totals of that account only
    data/accounts/<acc>/players_seen.json who that account met
    data/accounts/<acc>/heatmaps/<geo>.json.gz
    data/moe_snapshots.json               rows carry ``acc``
    data/snapshots/_baseline_<acc>.json   the one-time KTTC pull of that account (``_session.json`` is dropped: the
                                          session is computed from the account's own battles)

The migration is STATE based, not marker based: it runs iff a legacy artifact exists (an index entry or MoE row
without ``acc``, a top-level aggregate.json / players_seen.json, a global heatmaps/*.json.gz, snapshots/_baseline.json,
snapshots/_session.json). So it is idempotent (a second run finds nothing and returns at once), safe on an empty or
partly wiped data folder (nothing to find -> nothing happens; a half-migrated one is simply finished) and a wiped
data/ needs no marker clean-up.

Safety: before anything is rewritten the whole data folder is zipped with backup.create_backup() (the same zip the
daily backup makes) AND every file the migration changes is copied to ``data/_pre_accounts/`` (never overwritten by a
later run). Battle files, replays and caches are only READ. Undo = copy ``_pre_accounts/*`` back over ``data/`` and
delete ``data/accounts/`` (or backup.restore_backup(zip), game closed).

Who owns a battle is read from the battle's own file (``personal.accountId``): "assume the account logged in now" would
mislabel a user who flips between accounts. An index entry whose file is gone (pruned) is assigned by its time
neighbours (both neighbours the same account -> that one), else the owner of the old baseline, else the account with
the most battles, and flagged ``accGuess``.

The derived stores:
* one account in the index (the common case) and a current-schema aggregate -> the old files are MOVED as they are
  (lossless even for battles whose files were pruned long ago, no replay);
* several accounts -> rebuilt per account from the battle files (storage.rebuild_all). Battles whose files are pruned
  cannot be split that way: their share of the aggregate / players / heat maps is not carried over (a warning says how
  many; the old files stay in ``_pre_accounts``).
"""

import os
import shutil
import time

from statcollector import accounts
from statcollector import logs
from statcollector import paths
from statcollector import storage

ARCHIVE_DIR = "_pre_accounts"


def _data():
    return paths.data_dir()


def _legacy_files():
    """Existing pre-accounts artifacts as relative paths (forward slashes)."""
    data = _data()
    out = []
    for rel in ("aggregate.json", "players_seen.json", "snapshots/_baseline.json", "snapshots/_session.json"):
        if os.path.isfile(os.path.join(data, rel.replace("/", os.sep))):
            out.append(rel)
    hdir = os.path.join(data, "heatmaps")
    try:
        for fn in sorted(os.listdir(hdir)):
            if fn.endswith(".json.gz"):
                out.append("heatmaps/" + fn)
    except Exception:
        pass
    return out


def legacy_present(index=None, moe=None):
    """Why a migration is needed (a list of short reasons; empty = nothing to do)."""
    why = []
    leg = _legacy_files()
    if leg:
        why.append("files:" + ",".join(leg[:4]) + ("..." if len(leg) > 4 else ""))
    index = storage.read_index() if index is None else index
    n = sum(1 for e in index if not accounts.norm(e.get("acc")))
    if n:
        why.append("index entries without acc: {0}".format(n))
    if moe is None:
        from statcollector import moe_snapshot
        moe = moe_snapshot.read_snapshots()
    n = sum(1 for r in moe if not accounts.norm(r.get("acc")))
    if n:
        why.append("moe rows without acc: {0}".format(n))
    return why


def _archive(rel_paths, arc_name=ARCHIVE_DIR):
    """Copy files to data/<arc_name>/<rel> unless a copy is already there (the FIRST originals are kept)."""
    data = _data()
    arc = os.path.join(data, arc_name)
    for rel in rel_paths:
        src = os.path.join(data, rel.replace("/", os.sep))
        dst = os.path.join(arc, rel.replace("/", os.sep))
        if not os.path.isfile(src) or os.path.isfile(dst):
            continue
        d = os.path.dirname(dst)
        if not os.path.isdir(d):
            os.makedirs(d)
        shutil.copy2(src, dst)


def _read_owner(entry, base):
    """(owner id, display name, partial) read off the battle file of one index entry; owner None when no file."""
    path = storage.battle_file(entry.get("file") or entry.get("id"), base)
    if not path:
        return None, None, False
    rec = storage._read_battle_file(path)
    if not rec:
        return None, None, False
    owner = accounts.record_owner(rec)
    return owner, accounts.owner_name(rec, owner), bool(rec.get("partial"))


def _dominant(index):
    counts = {}
    for e in index:
        a = accounts.norm(e.get("acc"))
        if a:
            counts[a] = counts.get(a, 0) + 1
    if not counts:
        return None
    return sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]


def _label_index(index, fallback_owner):
    """Give every entry its ``acc`` / ``accName`` (in place). Returns (labelled, guessed, names {acc: (ts, name)})."""
    base = paths.sub("battles")
    names = {}
    labelled = guessed = 0
    todo = []
    for i, e in enumerate(index):
        if accounts.norm(e.get("acc")):
            e["acc"] = accounts.norm(e.get("acc"))
            continue
        owner, name, partial = _read_owner(e, base)
        if i % 25 == 24:
            time.sleep(0)   # leave the GIL to the game thread now and then
        if owner:
            e["acc"] = owner
            if name:
                e["accName"] = name
                if not partial and (e.get("ts") or 0) >= names.get(owner, (-1, None))[0]:
                    names[owner] = (e.get("ts") or 0, name)
            labelled += 1
        else:
            todo.append(i)
    # entries without a readable file: time neighbours, then the old baseline's owner, then the biggest account
    dominant = fallback_owner or _dominant(index)
    todo_set = set(todo)
    for i in todo:
        prev = next((accounts.norm(index[j].get("acc")) for j in range(i - 1, -1, -1)
                     if j not in todo_set and accounts.norm(index[j].get("acc"))), None)
        nxt = next((accounts.norm(index[j].get("acc")) for j in range(i + 1, len(index))
                    if j not in todo_set and accounts.norm(index[j].get("acc"))), None)
        if prev and nxt:
            owner = prev if prev == nxt else None      # the neighbours disagree: the user switched in between
        else:
            owner = prev or nxt                        # the first / last battles: their only neighbour
        owner = owner or dominant or accounts.UNKNOWN
        index[i]["acc"] = owner
        index[i]["accGuess"] = True
        guessed += 1
    # a name for entries whose record had none: the account's latest known one
    for e in index:
        if not e.get("accName"):
            nm = names.get(e["acc"], (0, None))[1] or accounts.known_name(e["acc"])
            if nm:
                e["accName"] = nm
    return labelled, guessed, names


def _label_moe(rows, index, base_owner):
    """Give every MoE row an ``acc``: a tank played by exactly one account -> that account; a tank on several / none
    -> the account of the nearest (in time) row of that tank whose owner is known; unresolved -> ``base_owner``."""
    tank_accs = {}
    for e in index:
        if e.get("tank") and accounts.norm(e.get("acc")):
            tank_accs.setdefault(e["tank"], set()).add(e["acc"])
    default = base_owner or _dominant(index)
    todo = []
    for r in rows:
        a = accounts.norm(r.get("acc"))
        if a:
            r["acc"] = a
            continue
        accs = tank_accs.get(r.get("tank")) or set()
        if len(accs) == 1:
            r["acc"] = list(accs)[0]
        else:
            todo.append(r)
    known_by_tank = {}
    for r in rows:
        if r.get("acc"):
            known_by_tank.setdefault(r.get("tank"), []).append(r)
    guessed = 0
    for r in todo:
        cands = known_by_tank.get(r.get("tank")) or []
        if cands:
            best = min(cands, key=lambda k: abs((k.get("ts") or 0) - (r.get("ts") or 0)))
            r["acc"] = best["acc"]
        elif default:
            r["acc"] = default
        else:
            r["acc"] = accounts.current_id() or accounts.UNKNOWN
        guessed += 1
    return guessed


def _move_derived(acc, legacy):
    """One account in the index: the old derived stores simply become that account's. Lossless."""
    data = _data()
    agg_path = os.path.join(data, "aggregate.json")
    if "aggregate.json" in legacy:
        agg = storage._read_json(agg_path, None)
        if isinstance(agg, dict):
            agg["schemaVersion"] = storage.AGGREGATE_SCHEMA_VERSION
            dst = paths.aggregate_file(acc)
            if not os.path.isfile(dst):
                storage._write_json(dst, agg)
    if "players_seen.json" in legacy:
        dst = os.path.join(paths.account_dir(acc), "players_seen.json")
        src = os.path.join(data, "players_seen.json")
        if not os.path.isfile(dst):
            seen = storage._read_json(src, None)
            if isinstance(seen, dict):
                seen.pop(acc, None)   # the owner is never "met"
                storage._write_json(dst, seen)
    hdst = paths.account_dir(acc, "heatmaps")
    for rel in legacy:
        if rel.startswith("heatmaps/"):
            src = os.path.join(data, rel.replace("/", os.sep))
            dst = os.path.join(hdst, rel.split("/", 1)[1])
            if not os.path.isfile(dst):
                shutil.copy2(src, dst)


def _drop_legacy(legacy):
    data = _data()
    for rel in legacy:
        fp = os.path.join(data, rel.replace("/", os.sep))
        try:
            if os.path.isfile(fp):
                os.remove(fp)
        except Exception:
            logs.exception("migrate_accounts: could not remove {0}", fp)


def run():
    """Migrate if (and only if) a legacy artifact exists. Returns a small report dict, or {} when nothing was to do.
    A failure raises (storage.maybe_rebuild logs it and the start-up goes on); what was not finished is picked up again
    at the next start - the originals are already archived by then and are never overwritten by the retry."""
    t0 = time.time()
    index = storage.read_index()
    from statcollector import moe_snapshot
    moe = moe_snapshot.read_snapshots()
    why = legacy_present(index, moe)
    if not why:
        return {}
    data = _data()
    # an archive folder that has the "done" marker belongs to a FINISHED migration (legacy files came back later, e.g.
    # an old backup was restored): the new originals go to a folder of their own; one without the marker is a crashed
    # run and keeps its (first, pristine) originals
    arc_name = ARCHIVE_DIR
    if os.path.isfile(os.path.join(data, ARCHIVE_DIR, ".done")):
        arc_name = ARCHIVE_DIR + "_" + time.strftime("%Y%m%d_%H%M%S")
    first_attempt = not os.path.isdir(os.path.join(data, arc_name))

    # 1. backup first - the daily zip mechanism, synchronously, then the per-file originals
    zip_path = None
    if first_attempt:
        from statcollector import backup
        zip_path = backup.create_backup()
        if not zip_path:
            logs.warn("migrate_accounts: the zip backup failed - continuing with the per-file originals only")
    legacy = _legacy_files()
    _archive(["index.json", "moe_snapshots.json"] + legacy, arc_name)

    # 2. owner of every battle, from its own file
    base = storage._read_json(os.path.join(data, "snapshots", "_baseline.json"), None) or {}
    base_owner = accounts.norm(base.get("account_id"))
    labelled, guessed, names = _label_index(index, base_owner)
    accs = sorted(set(e["acc"] for e in index))
    if index:
        if not storage._write_json(paths.index_file(), index):
            raise RuntimeError("index.json could not be rewritten")
    for a, (_ts, nm) in names.items():
        accounts.note_battle(a, nm)

    # 3. MoE rows
    moe_guess = 0
    if moe:
        moe_guess = _label_moe(moe, index, base_owner)
        moe_snapshot._write_json(moe_snapshot._log_file(), moe)

    # 4. baseline: the one file becomes the owner's
    if "snapshots/_baseline.json" in legacy:
        owner = base_owner or _dominant(index) or accounts.current_id()
        if owner:
            dst = os.path.join(paths.snapshots_dir(), "_baseline_{0}.json".format(owner))
            if not os.path.isfile(dst):
                shutil.copy2(os.path.join(data, "snapshots", "_baseline.json"), dst)

    # 5. derived stores
    pruned = sum(1 for e in index if e.get("pruned"))
    mode = "none"
    legacy_agg = storage._read_json(os.path.join(data, "aggregate.json"), None)
    movable = ("aggregate.json" in legacy or "players_seen.json" in legacy or
               any(r.startswith("heatmaps/") for r in legacy))
    if movable:
        if len(accs) == 1 and (legacy_agg or {}).get("schemaVersion") in (2, storage.AGGREGATE_SCHEMA_VERSION):
            _move_derived(accs[0], legacy)
            mode = "move"
        elif not accs:
            owner = base_owner or accounts.current_id()
            if owner:
                _move_derived(owner, legacy)
                mode = "move (empty index)"
        else:
            _drop_legacy([r for r in legacy if not r.startswith("snapshots/")])   # archived above; the rebuild starts clean
            storage.rebuild_all(index)
            mode = "rebuild"
            if pruned:
                logs.warn("migrate_accounts: {0} pruned battle(s) cannot be split per account - their share of the "
                          "aggregate / players / heat maps is not carried over (old files: data/{1}/)",
                          pruned, ARCHIVE_DIR)
    # everything the migration replaced is archived in _pre_accounts (and in the zip): drop the originals
    _drop_legacy(_legacy_files())
    try:
        os.rmdir(os.path.join(data, "heatmaps"))   # the global heat-map folder, empty now (fails harmlessly if not)
    except OSError:
        pass

    try:
        if not os.path.isdir(os.path.join(data, arc_name)):
            os.makedirs(os.path.join(data, arc_name))
        with open(os.path.join(data, arc_name, ".done"), "wb") as fh:
            fh.write(time.strftime("%Y-%m-%d %H:%M:%S").encode("utf-8"))
    except Exception:
        logs.exception("migrate_accounts: could not write the done marker")

    per = {}
    for e in index:
        per[e["acc"]] = per.get(e["acc"], 0) + 1
    logs.note("migrate_accounts: {0} battle(s) -> accounts {1}; owner read from file {2}, guessed {3}; "
              "moe rows guessed {4}; derived stores: {5}; backup {6}; {7}s (was: {8})",
              len(index), dict((a, per[a]) for a in sorted(per)), labelled, guessed, moe_guess, mode,
              os.path.basename(zip_path) if zip_path else "-", "%.2f" % (time.time() - t0), "; ".join(why))
    return {"accounts": per, "labelled": labelled, "guessed": guessed, "moeGuessed": moe_guess, "mode": mode,
            "backup": zip_path}
