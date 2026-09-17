# Knowledge base

Facts about the WoT/BigWorld client, this mod's own architecture, and asset
sources that have already been confirmed from real data, decompiled source,
or live testing - kept here so a future session can look something up
instead of re-deriving or re-searching it. `ROADMAP.md` is the chronological
"what happened and why" log; this file is the topical "what do we know"
reference. When a fact here turns out to be stale or wrong, fix it in place
rather than leaving a contradicting duplicate.

## Battle-results event & payload shape

- The event that actually fires is `g_playerEvents.onBattleResultsReceived
  (bool, dict)`. `onResultPosted` never fires in practice - confirmed
  against real battles, not assumed from docs.
- Payload dict keys: `arenaUniqueID`, `avatars`, `common`, `personal`,
  `players`, `vehicles`.
- `personal` is keyed by `typeCompDescr` (plus a literal `'avatar'` key).
- `players` is keyed by `accountDBID`.
- `vehicles` is keyed by the **in-arena vehicleID**, each value a 1-item
  list containing the vehicle's full stats, including `accountDBID`.
- `killerID` (wherever it appears, e.g. in `personal`) is a **vehicleID**,
  not an accountDBID - resolve it through the vehicleID->account map, not
  directly against `players`.
- Any comparison between a vehicleID from a live event (kill-feed,
  `onVehicleKilled`) and `cap["playerVehicleID"]` **must go through
  `str()`** on both sides. Confirmed from 20 real battles: a raw `==`
  compare was always `False` even in battles with real frags/deaths - the
  two vehicleID representations aren't the same Python type at the point
  they're compared.
- `personal.originalXP` is the game's own pre-multiplier XP figure (before
  premium account / personal reserves / first-victory-of-day bonuses);
  `personal.xp` is the final, bonused amount actually credited. Both are
  captured (`results.py`); only `xp` was in `index.json` until v0.3.17,
  which added `xpClean` (originalXP) alongside it.
- `personal.credits`/`factualCredits` are both *pre-repair* reward amounts,
  not what the account balance actually changes by - `results.py`'s
  `_credits_net()` (gross minus auto-repair/reload/re-equip costs) is the
  true net figure, and is what `index.json`'s `credits` field holds.

## BigWorld client quirks that don't match "obviously correct" assumptions

- **Post-mortem spectator camera contaminates "own vehicle" lookups.**
  `player.playerVehicleID` and `player.getOwnVehiclePosition()` are live
  client properties that the game repurposes to follow whatever vehicle
  the free-look spectator camera is currently observing, once your own
  tank is destroyed. Any code sampling "my" position/HP every tick that
  trusts these directly will silently start recording the *spectated
  teammate's* telemetry as your own the moment you die and switch cameras
  (real bug, fixed in v0.3.17). The fix: resolve strictly through
  `cap["playerVehicleID"]`, which `_refresh_roster()` pins every tick by
  cross-matching `arena.vehicles`' `accountDBID` against your own account
  id - a value the camera/spectator state can't touch - and look the
  vehicle up directly via `BigWorld.entity(vid)`.
- `BigWorld.player()` behaves differently in-battle vs. in-garage vs.
  post-mortem/spectating. Never assume a `player.*` property means the
  same thing in every arena period; check what's actually being reflected
  in each state before trusting it for anything you attribute back to
  "the account", not "whatever's on screen right now".
- `ArenaType.teamBasePositions` (tuple-by-team of `{baseId: Vector2}`) and
  `ArenaType.controlPoints` (flat list, for unteamed/neutral points like
  Encounter mode's shared base) are real, distinct attributes - confirmed
  from a current decompiled client source
  (`StranikS-Scan/WorldOfTanks-Decompiled`, `ArenaType.py`,
  `__readTeamBasePositions`/`__readControlPoints`), **not** the same thing
  as `teamSpawnPoints` despite the superficially similar name.
- `spawnPos` capture must guard against being overwritten: it runs both
  from a one-shot 3s callback *and* from every `onArenaPeriodChange`
  transition, and the BATTLE->AFTERBATTLE transition at battle end will
  clobber it with the player's death/end-of-battle position unless a
  "first write wins" guard is in place (confirmed from a real capture
  where `spawn.pos` matched the *last* route point instead of the first).
- A watched `.wotreplay` played back through `BattleReplay.g_replayCtrl`
  can fire the same `onBattleResultsReceived` event as a live battle,
  saving it into `data/battles/` as if it were real (confirmed real
  incident - a saved battle's `personal.accountId` belonged to a totally
  different player). Guard: check `BattleReplay.g_replayCtrl.isPlaying`
  before saving any battle result.

## Report/dashboard architecture

- `dashboard.html` (in `package/res/statcollector_data/`) is a static
  template containing `<script>/*__STATCOLLECTOR_DATA__*/</script>` as a
  placeholder. `report_export.write_report()` builds a data blob
  (`report_export.build_data()`), replaces the placeholder with
  `window.__DATA__=<json>;`, and writes the result to
  `data/report/index.html`. `hotkey.py` opens that file via
  `webbrowser.open("file:///...")` on F9.
- **There is no live connection back from the opened dashboard into the
  running mod.** It's a one-shot static file in the default system
  browser. Any feature that wants to "save" something from the dashboard
  (e.g. the praise/report feature, v0.3.17) cannot write into
  `players_seen.json` or any other file the mod reads - it has to use
  `localStorage`, scoped to that `file://` path as an origin. This
  persists fine across F9 regenerations (same file path -> same origin
  every time) but is invisible to `data.zip`/anything the user sends for
  diagnosis, and is lost if browser data is cleared or the dashboard is
  opened in a different browser/profile. `sc_hidden_players` (hide-player
  list) and `sc_reputation` (praise/report) both use this pattern - look
  there for the established shape before inventing a new one.
- `paths.game_dir()` tries `os.getcwd()` first, then
  `BigWorld.wg_getPreferencesFilePath()`, falling back to `abspath(".")`.
  This means **you can regenerate a real `report/index.html` offline**
  (no running game client needed) by: copying a real `data.zip` extraction
  into `<somewhere>/mods/configs/statcollector/data/`, `cd`-ing into
  `<somewhere>`, putting `package/res/scripts/client` on `sys.path`, and
  calling `statcollector.report_export.write_report()`. This is how every
  dashboard-affecting change gets verified against real data without the
  actual game running - see the regen script pattern used across v0.3.16/
  v0.3.17 (a throwaway `regen_report.py` in a scratch dir).
- `paths.read_bundled()` resolves bundled assets (dashboard.html,
  achievements_ru.json) relative to the module's own location on disk
  (dev/`.wotmod`) or via `ResMgr`/the generated `assets.py` module (inside
  a packed `.mtmod`) - not relative to `os.getcwd()`, so the offline-regen
  trick above doesn't need to fake that part of the layout.

## Asset CDN paths (Lesta, confirmed live, 2026-09)

Base: `https://glossary-static-cdn.lesta.ru/icons/wot/current/`

- Vehicle-class icons: `vehicleTypes/<class>.png` (class = `lightTank` /
  `mediumTank` / `heavyTank` / `AT-SPG` / `SPG`).
- Achievement/medal icons: `achievement/big/<record-name>.png` (record
  name = WG-internal, e.g. `fighter`, `duelist`).
- Mark-of-mastery icons: `achievement/markOfMastery<1-4>.png` (**no**
  `big/` prefix, unlike medals).
- Minimap thumbnails: via `minimapURL(geometry)` - `MINIMAP_CDN +
  geometry + ".png"` (see `dashboard.html` for the exact `MINIMAP_CDN`
  value already in use).
- An `arenas/<geometry>.png` path also exists on this same CDN root
  (surfaced incidentally while testing the animated-playback rework in
  v0.3.17 - request logs showed hits like `arenas/31_airfield.png`,
  `arenas/11_murovanka.png`). **Not yet confirmed** whether this is the
  loading-screen splash art (relevant to issue #8's map-picker toggle) or
  something else entirely - verify what it actually renders as before
  building on it.
- Flag icons for tank nation: not yet located (relevant to issue #8) -
  don't guess a path; confirm from a real request the way every other CDN
  path in this list was confirmed.
- WN8/win-rate 6-tier color scale hex values: sourced from XVM's own
  `colors.xc` config (`def.colorRating`), thresholds from kttc.ru's
  current WN8/win-rate scale (`kttc.ru/wot/ru/info/colorscale`) - not this
  project's own invented breakpoints. The shipped palette
  (`RATING_COLORS` in `dashboard.html`) is a desaturated/pastel remap of
  those same hues for the v0.3.16 redesign, not the raw XVM values anymore.

