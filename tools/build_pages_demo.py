# -*- coding: utf-8 -*-
"""Build an anonymized static dashboard demo from a real Stat Collector data archive or directory.

Usage:
    python tools/build_pages_demo.py --source <data.zip or data dir> --out <output dir>

Only battle records, index, aggregates, heatmaps, snapshots, players_seen and wn8exp are extracted.
Replays, debug logs, raw notifications and personal notes are never touched. All player nicknames,
clan tags, account IDs and battle IDs are deterministically replaced. A strict privacy audit scans
every generated text file in --out and aborts if any real identifier leaked.
"""
from __future__ import print_function

import argparse
import gzip
import io
import json
import os
import shutil
import sys
import tempfile
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLIENT = os.path.join(ROOT, "package", "res", "scripts", "client")

OWNER_NEW_ID = 100001
OWNER_NEW_NAME = u"Player"
OWNER_NEW_CLAN = u"DEMO"

EXTRA_FORBIDDEN = [u"Maxastish", u"E6aHaT", u"maxastish"]


class Anonymizer(object):
    def __init__(self, owner_ids):
        self.owner_ids = set(str(x) for x in owner_ids if x is not None and str(x) != "")
        self.acc_map = {}
        self.next_acc = 200001
        self.name_to_anon = {}
        self.next_raw_name = 1
        self.clan_map = {}
        self.next_clan = 1
        self.battle_map = {}
        self.next_battle = 900000001
        self.real_names = set(EXTRA_FORBIDDEN)
        self.real_clans = set()

    def _record_name(self, name):
        if name and isinstance(name, (str, type(u""))):
            s = name.strip()
            if len(s) >= 4 and not s.startswith(u"Tanker_") and s != OWNER_NEW_NAME and s != u"Unknown":
                self.real_names.add(s)

    def _record_clan(self, clan):
        if clan and isinstance(clan, (str, type(u""))):
            s = clan.strip()
            if len(s) >= 2 and s != OWNER_NEW_CLAN and not s.startswith(u"CLN"):
                self.real_clans.add(s)

    def is_owner(self, aid):
        return aid is not None and str(aid) in self.owner_ids

    def acc_id(self, aid):
        if aid is None or aid == "" or aid == 0 or str(aid) == "0":
            return aid
        s = str(aid)
        if s in self.owner_ids:
            return OWNER_NEW_ID
        if s not in self.acc_map:
            self.acc_map[s] = self.next_acc
            self.next_acc += 1
        return self.acc_map[s]

    def acc_name(self, aid, old_name=None):
        self._record_name(old_name)
        if self.is_owner(aid):
            if old_name and isinstance(old_name, (str, type(u""))):
                self.name_to_anon[old_name.strip()] = OWNER_NEW_NAME
            return OWNER_NEW_NAME
        mapped = self.acc_id(aid)
        if not mapped or str(mapped) == "0":
            return u"Unknown"
        anon_nm = u"Tanker_%04d" % (int(mapped) - 200000)
        if old_name and isinstance(old_name, (str, type(u""))):
            s = old_name.strip()
            if s:
                self.name_to_anon[s] = anon_nm
        return anon_nm

    def anonymize_raw_name(self, raw_name):
        if not raw_name or not isinstance(raw_name, (str, type(u""))):
            return u"Unknown"
        s = raw_name.strip()
        if not s or s == u"?":
            return u"Unknown"
        self._record_name(s)
        if s in self.name_to_anon:
            return self.name_to_anon[s]
        # Deterministic fallback for names only present in aggregate.json
        anon_nm = u"Tanker_A%03d" % self.next_raw_name
        self.next_raw_name += 1
        self.name_to_anon[s] = anon_nm
        return anon_nm

    def clan(self, old_clan, aid=None):
        if self.is_owner(aid):
            self._record_clan(old_clan)
            return OWNER_NEW_CLAN if old_clan else u""
        if not old_clan:
            return u""
        s = str(old_clan).strip()
        if not s:
            return u""
        self._record_clan(s)
        if s not in self.clan_map:
            self.clan_map[s] = u"CLN%02d" % self.next_clan
            self.next_clan += 1
        return self.clan_map[s]

    def battle_id(self, bid):
        if bid is None or bid == "":
            return bid
        s = str(bid)
        if s not in self.battle_map:
            self.battle_map[s] = self.next_battle
            self.next_battle += 1
        return self.battle_map[s]

    def sanitize_player_ref(self, p):
        if not isinstance(p, dict):
            return p
        old_aid = p.get("accountId")
        new_p = dict(p)
        if "accountId" in new_p:
            new_p["accountId"] = self.acc_id(old_aid)
        if "name" in new_p:
            new_p["name"] = self.acc_name(old_aid, p.get("name"))
        if "realName" in new_p:
            new_p["realName"] = self.acc_name(old_aid, p.get("realName"))
        if "clan" in new_p:
            new_p["clan"] = self.clan(p.get("clan"), old_aid)
        if "clanAbbrev" in new_p:
            new_p["clanAbbrev"] = self.clan(p.get("clanAbbrev"), old_aid)
        return new_p

    def sanitize_battle(self, rec):
        old_id = rec.get("id")
        new_id = self.battle_id(old_id)
        out = dict(rec)
        out["id"] = new_id
        # Remove replay paths or raw service/debug leftovers
        out.pop("replay", None)
        out.pop("replayPath", None)
        out.pop("chat", None)
        out.pop("notice", None)

        pers = rec.get("personal")
        if isinstance(pers, dict):
            np = dict(pers)
            if "accountId" in np:
                old_aid = np["accountId"]
                np["accountId"] = self.acc_id(old_aid)
            if "name" in np:
                np["name"] = self.acc_name(pers.get("accountId"), pers.get("name"))
            if "realName" in np:
                np["realName"] = self.acc_name(pers.get("accountId"), pers.get("realName"))
            out["personal"] = np

        if isinstance(rec.get("iKilled"), list):
            out["iKilled"] = [self.sanitize_player_ref(x) for x in rec["iKilled"]]
        if isinstance(rec.get("killedMeBy"), dict):
            out["killedMeBy"] = self.sanitize_player_ref(rec["killedMeBy"])

        teams = rec.get("teams")
        if isinstance(teams, dict):
            nt = {}
            for tk, tv in teams.items():
                if isinstance(tv, dict):
                    ntv = dict(tv)
                    if isinstance(tv.get("players"), list):
                        ntv["players"] = [self.sanitize_player_ref(p) for p in tv["players"]]
                    nt[tk] = ntv
                else:
                    nt[tk] = tv
            out["teams"] = nt

        st = rec.get("stream")
        if isinstance(st, dict):
            ns = dict(st)
            if isinstance(st.get("kills"), list):
                nk = []
                for ev in st["kills"]:
                    if isinstance(ev, dict):
                        nev = dict(ev)
                        if "victimAcc" in nev:
                            nev["victimAcc"] = self.acc_id(nev["victimAcc"])
                        if "attackerAcc" in nev:
                            nev["attackerAcc"] = self.acc_id(nev["attackerAcc"])
                        if "victimName" in nev:
                            nev["victimName"] = self.acc_name(ev.get("victimAcc"), ev.get("victimName"))
                        if "attackerName" in nev:
                            nev["attackerName"] = self.acc_name(ev.get("attackerAcc"), ev.get("attackerName"))
                        nk.append(nev)
                    else:
                        nk.append(ev)
                ns["kills"] = nk
            for dict_key in ("allyRoutes", "enemySpots"):
                d = st.get(dict_key)
                if isinstance(d, dict):
                    nd = {}
                    for k, v in d.items():
                        nd[str(self.acc_id(k))] = v
                    ns[dict_key] = nd
            out["stream"] = ns

        if "acc" in out:
            out["acc"] = str(self.acc_id(out["acc"]))
        if "accName" in out:
            self._record_name(out["accName"])
            out["accName"] = OWNER_NEW_NAME
        return out


def _read_source_files(source):
    """Yield (rel_posix_path, bytes) for allowed data files only."""
    allowed_exact = {"index.json", "aggregate.json", "players_seen.json", "moe_snapshots.json", "wn8exp.json"}
    allowed_prefixes = ("battles/", "heatmaps/", "snapshots/")

    def is_allowed(rel):
        if rel in allowed_exact:
            return True
        if rel.startswith(allowed_prefixes) and not rel.endswith("/"):
            return True
        return False

    if zipfile.is_zipfile(source):
        with zipfile.ZipFile(source, "r") as zf:
            for info in zf.infolist():
                name = info.filename.replace("\\", "/")
                if name.startswith("data/"):
                    rel = name[5:]
                else:
                    rel = name
                if rel and is_allowed(rel):
                    yield rel, zf.read(info.filename)
    elif os.path.isdir(source):
        for dirpath, _dirnames, filenames in os.walk(source):
            for fn in sorted(filenames):
                full = os.path.join(dirpath, fn)
                rel = os.path.relpath(full, source).replace("\\", "/")
                if rel.startswith("data/"):
                    rel = rel[5:]
                if is_allowed(rel):
                    with open(full, "rb") as fh:
                        yield rel, fh.read()
    else:
        raise SystemExit("Source not found or unsupported: %s" % source)


def _write_json(path, obj):
    d = os.path.dirname(path)
    if not os.path.isdir(d):
        os.makedirs(d)
    with io.open(path, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, separators=(",", ":"))


def _write_gz_json(path, obj):
    d = os.path.dirname(path)
    if not os.path.isdir(d):
        os.makedirs(d)
    raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    with open(path, "wb") as fh:
        fh.write(gzip.compress(raw))


def _sanitize_aggregate(agg, anon):
    if isinstance(agg, dict):
        out = {}
        for k, v in agg.items():
            if k in ("iKilled", "killedMeBy") and isinstance(v, dict):
                nd = {}
                for raw_name, cnt in v.items():
                    ak = anon.anonymize_raw_name(raw_name)
                    try:
                        nd[ak] = nd.get(ak, 0) + int(cnt)
                    except Exception:
                        nd[ak] = cnt
                out[k] = nd
            elif k == "acc":
                out[k] = str(anon.acc_id(v))
            elif k == "accName":
                anon._record_name(v)
                out[k] = OWNER_NEW_NAME
            else:
                out[k] = _sanitize_aggregate(v, anon)
        return out
    if isinstance(agg, list):
        return [_sanitize_aggregate(x, anon) for x in agg]
    return agg


def _sanitize_heatmap(obj, anon):
    """Anonymize killer/victim names and account ids stored inside heatmaps/*.json.gz."""
    if isinstance(obj, dict):
        out = {}
        for k, v in obj.items():
            if k in ("attackerName", "victimName", "name", "realName", "killerName", "killer", "victim") and isinstance(v, (str, type(u""))):
                out[k] = anon.anonymize_raw_name(v)
            elif k in ("deathSpots", "killSpots") and isinstance(v, list):
                cleaned = []
                for pt in v:
                    if isinstance(pt, list) and len(pt) >= 3 and isinstance(pt[2], (str, type(u""))):
                        cleaned.append(pt[:2] + [anon.anonymize_raw_name(pt[2])] + pt[3:])
                    else:
                        cleaned.append(_sanitize_heatmap(pt, anon))
                out[k] = cleaned
            elif k in ("attackerAcc", "victimAcc", "accountId") and v not in (None, "", 0):
                out[k] = anon.acc_id(v)
            elif k in ("clan", "clanAbbrev") and isinstance(v, (str, type(u""))):
                out[k] = anon.clan(v)
            elif isinstance(v, (dict, list)):
                out[k] = _sanitize_heatmap(v, anon)
            else:
                out[k] = v
        return out
    if isinstance(obj, list):
        return [_sanitize_heatmap(x, anon) for x in obj]
    return obj


def _sanitize_snapshot_obj(obj, anon):
    if isinstance(obj, dict):
        out = {}
        for k, v in obj.items():
            if k in ("accountId", "acc"):
                out[k] = anon.acc_id(v) if k == "accountId" else str(anon.acc_id(v))
            elif k in ("name", "accName", "realName", "nickname"):
                anon._record_name(v)
                out[k] = OWNER_NEW_NAME
            elif k in ("clan", "clanAbbrev"):
                out[k] = anon.clan(v, owner_check=True) if False else (OWNER_NEW_CLAN if v else u"")
            else:
                out[k] = _sanitize_snapshot_obj(v, anon)
        return out
    if isinstance(obj, list):
        return [_sanitize_snapshot_obj(x, anon) for x in obj]
    return obj


_SAFE_CLAN_TOKENS = set([
    "RU", "EU", "NA", "US", "UK", "GB", "DE", "FR", "PL", "CZ", "CN", "JP", "SE", "IT",
    "USA", "USSR", "GER", "FRA", "POL", "SWE", "ITA", "CHN", "JPN", "SPG", "WN8", "FPS",
    "PDF", "SQL", "CSS", "SVG", "PNG", "JPG", "URL", "API", "GET", "POST", "UTC", "DEMO",
    "WIN", "LOSE", "DRAW", "AVG", "MIN", "MAX", "SUM", "ALL", "KEY", "ESC", "TAB", "END",
    "MAP", "CTF", "DOM", "NEW", "OLD", "TOP", "BOT", "LOW", "MID", "YES", "NOT", "AND",
    "FOR", "THE", "YOU", "PRO", "VIP", "TOP", "OFF", "RED", "BLK", "GRN", "BLU", "YEL",
    "JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
    "MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN", "HTTP", "HTML", "JSON", "GZIP",
    "TEXT", "NONE", "NULL", "TRUE", "AUTO", "EDIT", "DONE", "HIDE", "SHOW", "INFO", "WARN",
    "ERR", "KTTC", "LESTA", "MOD", "DEV", "SRC", "BIN", "TMP", "DIR", "REF", "SET", "ADD",
    "DEL", "SUB", "DIV", "MUL", "ABS", "SIN", "COS", "TAN", "LOG", "EXP", "POW", "INT",
    "STR", "NUM", "RAW", "EXT", "NAV", "BTN", "BOX", "ROW", "COL", "BAR", "PIE", "DOT",
    "ICO", "IMG", "CSS", "HEX", "RGB", "HSL", "REM", "MAX", "MIN", "ELO", "LBZ", "MOE",
    "DAY", "AGE", "TIME", "DATE", "HOUR", "WEEK", "TYPE", "MODE", "TIER", "NAME", "CLAN",
    "TANK", "CREW", "GUN", "AMMO", "SPOT", "KILL", "DMG", "HIT", "PEN", "CAP", "XP",
    "STD", "ASSAULT", "BOSS", "TEST", "LIVE", "BETA", "FREE", "GOLD", "FAST", "SLOW",
    "OPEN", "FULL", "HOME", "DATA", "LIST", "CARD", "TILE", "GRID", "SORT", "DESC", "ASC",
])


def _privacy_audit(out_dir, anon):
    """Scan every generated text file in out_dir for real player names or quoted clan tags."""
    forbidden = set()
    for n in anon.real_names:
        if len(n) >= 5:
            forbidden.add(n)
    for s in EXTRA_FORBIDDEN:
        forbidden.add(s)

    clans = sorted([c for c in anon.real_clans if len(c) >= 3 and c.upper() not in _SAFE_CLAN_TOKENS], key=len, reverse=True)

    import re
    hits = []
    long_names = sorted([n for n in forbidden if len(n) >= 6], key=len, reverse=True)
    short_names = sorted([n for n in forbidden if len(n) < 6], key=len, reverse=True)
    clan_re = re.compile(r'"clan":"([^"]+)"')

    scan_exts = (".html", ".js", ".json")
    for dirpath, _dirnames, filenames in os.walk(out_dir):
        for fn in filenames:
            if not fn.lower().endswith(scan_exts):
                continue
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, out_dir)
            with io.open(full, "r", encoding="utf-8", errors="ignore") as fh:
                text = fh.read()
            if fn.lower() == "index.html":
                marker = "window.__DATA__"
                pos = text.find(marker)
                if pos >= 0:
                    text = text[pos:]
            text = re.sub(r'https://(?:api\.)?github\.com/(?:repos/)?Maxastish[^\s"\'<>]*', '', text)
            for name in long_names:
                if name in text:
                    m = re.search(r'(?<![A-Za-z0-9_])' + re.escape(name) + r'(?![A-Za-z0-9_])', text)
                    if m:
                        hits.append((rel, "name:" + name))
                        if len(hits) >= 20:
                            break
            if len(hits) < 20:
                for name in short_names:
                    m = re.search(r'["\']' + re.escape(name) + r'["\']', text)
                    if m:
                        hits.append((rel, "name:" + name))
                        if len(hits) >= 20:
                            break
            if len(hits) < 20:
                for cm in clan_re.finditer(text):
                    cv = cm.group(1)
                    if cv and cv != OWNER_NEW_CLAN and not cv.startswith("CLN"):
                        hits.append((rel, "clan:" + cv))
                        if len(hits) >= 20:
                            break
            if len(hits) >= 20:
                break
        if len(hits) >= 20:
            break
    return hits


def build_demo(source, out_dir):
    work = tempfile.mkdtemp(prefix="sc_pages_demo_")
    try:
        raw_dir = os.path.join(work, "raw")
        cfg_dir = os.path.join(work, "mods", "configs", "statcollector")
        data_dir = os.path.join(cfg_dir, "data")
        os.makedirs(data_dir)

        files = {}
        for rel, blob in _read_source_files(source):
            files[rel] = blob
        print("Loaded %d allowed source files from %s" % (len(files), source))

        # Discover owner accountId(s) from battles
        owner_ids = set()
        battles_raw = {}
        for rel, blob in sorted(files.items()):
            if rel.startswith("battles/") and rel.endswith(".json.gz"):
                rec = json.loads(gzip.decompress(blob).decode("utf-8"))
                battles_raw[rel] = rec
                aid = (rec.get("personal") or {}).get("accountId")
                if aid is not None and aid != 0:
                    owner_ids.add(str(aid))
        print("Detected owner account ID(s): %d, battles: %d" % (len(owner_ids), len(battles_raw)))

        anon = Anonymizer(owner_ids)

        # Sanitize and write battles
        old_to_new_file = {}
        old_id_to_new_file = {}
        for rel, rec in sorted(battles_raw.items()):
            old_id = rec.get("id")
            new_rec = anon.sanitize_battle(rec)
            month_dir = os.path.dirname(rel)  # e.g. battles/2026-09
            new_fname = "%s.json.gz" % new_rec["id"]
            new_rel = os.path.join(month_dir, new_fname).replace("\\", "/")
            _write_gz_json(os.path.join(data_dir, new_rel), new_rec)
            sub_rel = new_rel[len("battles/"):]
            old_to_new_file[rel[len("battles/"):]] = sub_rel
            if old_id is not None:
                old_id_to_new_file[str(old_id)] = sub_rel

        # Sanitize index.json
        if "index.json" in files:
            idx = json.loads(files["index.json"].decode("utf-8"))
            new_idx = []
            for e in idx:
                old_eid = str(e.get("id")) if e.get("id") is not None else ""
                f = (e.get("file") or "").replace("\\", "/")
                mapped_file = old_to_new_file.get(f) or old_id_to_new_file.get(old_eid)
                if not mapped_file:
                    continue  # drop dangling index rows with no battle file
                ne = dict(e)
                ne["id"] = anon.battle_id(e["id"])
                ne["file"] = mapped_file
                if "acc" in ne:
                    ne["acc"] = str(anon.acc_id(ne["acc"]))
                if "accName" in ne:
                    anon._record_name(ne["accName"])
                    ne["accName"] = OWNER_NEW_NAME
                new_idx.append(ne)
            _write_json(os.path.join(data_dir, "index.json"), new_idx)

        # Sanitize players_seen.json
        if "players_seen.json" in files:
            ps = json.loads(files["players_seen.json"].decode("utf-8"))
            new_ps = {}
            for old_k, val in ps.items():
                nk = str(anon.acc_id(old_k))
                nv = dict(val) if isinstance(val, dict) else val
                if isinstance(nv, dict):
                    if "name" in nv:
                        nv["name"] = anon.acc_name(old_k, val.get("name"))
                    if "clan" in nv:
                        nv["clan"] = anon.clan(val.get("clan"), old_k)
                new_ps[nk] = nv
            _write_json(os.path.join(data_dir, "players_seen.json"), new_ps)

        # Sanitize moe_snapshots.json
        if "moe_snapshots.json" in files:
            ms = json.loads(files["moe_snapshots.json"].decode("utf-8"))
            if isinstance(ms, list):
                new_ms = []
                for row in ms:
                    if isinstance(row, dict):
                        nr = dict(row)
                        if "acc" in nr:
                            nr["acc"] = str(anon.acc_id(nr["acc"]))
                        if "accName" in nr:
                            anon._record_name(nr["accName"])
                            nr["accName"] = OWNER_NEW_NAME
                        new_ms.append(nr)
                    else:
                        new_ms.append(row)
                _write_json(os.path.join(data_dir, "moe_snapshots.json"), new_ms)

        # Sanitize and write aggregate.json, heatmaps, wn8exp, snapshots into data_dir AND per-account folder
        acc_dir = os.path.join(data_dir, "accounts", str(OWNER_NEW_ID))
        os.makedirs(acc_dir)
        for rel, blob in files.items():
            if rel == "aggregate.json":
                agg_obj = _sanitize_aggregate(json.loads(blob.decode("utf-8")), anon)
                _write_json(os.path.join(data_dir, rel), agg_obj)
                _write_json(os.path.join(acc_dir, rel), agg_obj)
            elif rel.startswith("snapshots/") and rel.endswith(".json"):
                snap_obj = _sanitize_snapshot_obj(json.loads(blob.decode("utf-8")), anon)
                _write_json(os.path.join(data_dir, rel), snap_obj)
            elif rel.startswith("heatmaps/") and rel.endswith(".json.gz"):
                hm_obj = _sanitize_heatmap(json.loads(gzip.decompress(blob).decode("utf-8")), anon)
                _write_gz_json(os.path.join(data_dir, rel), hm_obj)
                _write_gz_json(os.path.join(acc_dir, rel), hm_obj)
            elif rel == "wn8exp.json":
                dst = os.path.join(data_dir, rel)
                d = os.path.dirname(dst)
                if not os.path.isdir(d):
                    os.makedirs(d)
                with open(dst, "wb") as fh:
                    fh.write(blob)
        # Also mirror sanitized players_seen.json into per-account folder
        ps_src = os.path.join(data_dir, "players_seen.json")
        if os.path.isfile(ps_src):
            shutil.copy2(ps_src, os.path.join(acc_dir, "players_seen.json"))

        # Ensure index.json entries carry acc and accName for multi-account report_export
        idx_path = os.path.join(data_dir, "index.json")
        if os.path.isfile(idx_path):
            with io.open(idx_path, "r", encoding="utf-8") as fh:
                cur_idx = json.load(fh)
            for row in cur_idx:
                row["acc"] = str(OWNER_NEW_ID)
                row["accName"] = OWNER_NEW_NAME
            _write_json(idx_path, cur_idx)

        # Write accounts.json for the anonymized owner
        _write_json(os.path.join(cfg_dir, "accounts.json"), {
            "current": str(OWNER_NEW_ID),
            "known": {str(OWNER_NEW_ID): {"name": OWNER_NEW_NAME}}
        })

        # Generate static report using the mod's own report_export (synchronously so lazy/ finishes!)
        sys.path.insert(0, CLIENT)
        old_cwd = os.getcwd()
        try:
            os.chdir(work)
            from statcollector import config, expected, paths, report_export
            config.load()
            expected.load()
            report_path = report_export.write_report(background=False)
            if not report_path or not os.path.isfile(report_path):
                raise SystemExit("report_export.write_report() failed")
            report_dir = os.path.dirname(report_path)
            if os.path.isdir(out_dir):
                shutil.rmtree(out_dir)
            shutil.copytree(report_dir, out_dir)
        finally:
            os.chdir(old_cwd)

        # Add .nojekyll for GitHub Pages
        with open(os.path.join(out_dir, ".nojekyll"), "wb") as fh:
            fh.write(b"")

        # Mandatory privacy audit
        print("Running privacy audit (%d recorded names, %d clans)..." % (len(anon.real_names), len(anon.real_clans)))
        hits = _privacy_audit(out_dir, anon)
        if hits:
            print("PRIVACY AUDIT FAILED! Potential leaks:")
            for rel, tok in hits:
                print("  %s: %s" % (rel, tok))
            raise SystemExit(2)

        total_bytes = 0
        total_files = 0
        for dp, _dn, fns in os.walk(out_dir):
            for fn in fns:
                total_files += 1
                total_bytes += os.path.getsize(os.path.join(dp, fn))
        print("PRIVACY AUDIT PASSED!")
        print("Built demo at %s: %d files, %.2f MB" % (out_dir, total_files, total_bytes / 1024.0 / 1024.0))
    finally:
        shutil.rmtree(work, ignore_errors=True)


def main():
    ap = argparse.ArgumentParser(description="Build anonymized GitHub Pages demo from real Stat Collector data.")
    ap.add_argument("--source", required=True, help="Path to data.zip or statcollector/data directory")
    ap.add_argument("--out", required=True, help="Output directory for static site")
    args = ap.parse_args()
    build_demo(args.source, os.path.abspath(args.out))


if __name__ == "__main__":
    main()
