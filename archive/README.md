# Archive

Code that's no longer wired into the active mod, kept around in case it's
wanted again later. Not part of `package/`, so `build.py` never bundles
anything here into the shipped `.wotmod`/`.mtmod`.

## lesta_api.py

Removed from active use 2026-10-01 (user's explicit call) once
`kttc_api.py` + `snapshot.py`'s baseline-plus-own-data redesign covered
everything it used to: roster/Игроки per-player stats (WN8/winrate/avg
damage) and the Сводка tab's overall/месяц/сессия numbers. See
`reference-third-party-stats-sources` and the ROADMAP's v0.3.58/v0.3.59/
next-version entries for the full history of why and how.

To restore it:
1. `git mv archive/lesta_api.py package/res/scripts/client/statcollector/lesta_api.py`
2. In `main.py`: re-add `from statcollector import lesta_api`, and in
   `start()`/`stop()`: `lesta_api.set_expected(ev)` (right after
   `ev = expected.load()`), `lesta_api.start()`, `lesta_api.stop()`. In
   `_handle()`: `lesta_api.enrich_accounts(account_ids)` alongside the
   existing `kttc_api.enrich_accounts(account_ids)` call.
3. `report_export.py`'s `_account_overall()` already prefers
   `cache.overall()` (Lesta's own cache entry) over the KTTC fallback with
   no further changes needed - it was deliberately left in place for
   exactly this.
4. `config.py`'s `application_id`/`api_base`/`enable_api_lookups`/
   `cache_ttl_account_hours`/`cache_ttl_tanks_hours`/`api_max_rps` defaults
   were all left in place too, unused but harmless, for the same reason.
5. `snapshot.py` would need its own decision: keep the new baseline+own-data
   approach (works fine standalone), or restore the old daily-API-snapshot
   diffing it replaced (see this file's git history before 2026-10-01 for
   that version, e.g. `git show <commit-before-this-one>:package/res/scripts/client/statcollector/snapshot.py`).
