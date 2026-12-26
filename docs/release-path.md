# Final Cast — release path (VEX 5.6, suggestions 936–938)

Build 0.2.7. This is the end-to-end release proof VEX asked for, split
into what the code now does, how to verify it, and the maker-only
steps no code push can do. Nothing below claims a test that has not
been run.

## 1. Save migration (done in code, verify like this)

- Saves carry `schemaVersion: 2` (`src/main.js`, `SAVE_SCHEMA`).
  `migrateSave()` upgrades any older/partial save field-by-field and
  clamps values (coins/fish ≥ 0, quest 1–12, known water only,
  string arrays only), so an old save or a hand-edited backup cannot
  crash the game or inflate progress.
- Before a migration, the old save is preserved at
  `finalcast.save.v0_2.pre-migration`; an unparseable save is
  preserved at `finalcast.save.v0_2.corrupt` instead of wiped.
- Settings → **Back up save** downloads `final-cast-save.json`;
  Settings → **Restore save** imports it through the same migration.
- Verify: play, back up, clear site data, restore — coins/fish/quest
  return. Edit the backup's coins to `-5` or questIndex to `99`,
  restore — values clamp to 0 / quest 12. Paste garbage into the
  localStorage key and reload — game starts fresh and the garbage is
  under the `.corrupt` key.
- Still true: no cloud save. Deleting the app without a backup loses
  progress; the tutorial and Settings say so.

## 2. PWA cache updates without stale builds (done in code)

- `sw.js` (missing before 0.2.7 — offline never actually worked) uses
  a versioned cache `final-cast-v0.2.7`. **Bump `CACHE` every
  release.** On activate all older caches are deleted;
  `skipWaiting` + `clients.claim` take over immediately and
  `index.html` reloads once on `controllerchange`.
- HTML/JS/JSON are network-first (online = newest build), cache is
  the offline fallback; icon/manifest are cache-first.
- Verify: serve over HTTP, load once, go offline in devtools, reload
  — game plays. Change a visible string + bump `CACHE`, reload online
  — new build appears without clearing site data.

## 3. Offline-to-online recovery (done in code)

- The game is fully playable offline (save is local). On `online` and
  on tab refocus, the page asks the service worker to check for an
  update; tuning fetch failure falls back to built-in defaults.
- Offline progress: away 30+ minutes, idle line earns 1 fish per
  10 minutes, capped at 8 hours (48 fish), computed from
  `lastSavedAt`, persisted immediately so it cannot double-pay, and
  a backwards clock earns nothing. Legends/quests never progress
  offline. Verify: set `lastSavedAt` 2 hours back in the save,
  reload — notice shows +12 fish; reload again — no second payment.

## 4. Audio, economy, monetization (described + in game)

- Audio: only the generated two-tone bite beep (880/1320 Hz
  WebAudio, no audio files). Settings → Sound toggles it (saved);
  visual BITE! banner and haptics fire regardless.
- Economy pacing: idle +5, hand-caught +25, legend +100 coins;
  quest bonuses 25 × quest number (design target until quest
  tracking ships); pacing targets in `src/tuning.json` /
  `docs/quests.md`. Coins come only from fishing.
- Monetization decision, explicit: **free, no ads, no in-app
  purchases**, no ad SDK, ad frequency zero, nothing stalls the
  idle loop. Stated in Settings, README, and manifest.

## 5. Signed Android release candidate (maker steps — not done)

No signed release build exists yet; CI produces a debug APK only.
This needs the maker, in order:

1. Create a release keystore (`keytool -genkeypair`) and back it up —
   losing it means never updating the store listing.
2. `npm install`, add Capacitor config/app id
   (suggested `com.workinmanstrokes.finalcast`), `npx cap sync android`.
3. In Android Studio: Build → Generate Signed App Bundle, sign with
   the keystore, produce the `.aab` release candidate.
4. Install the RC on a real mid-range Android phone; run the
   playtest protocol (`docs/playtest-protocol.md`), including
   save/restore and offline checks from sections 1–3 above.
5. Play Console (developer account required): create the listing
   with the exact title below, upload the `.aab`, complete data
   safety (no data collected; telemetry off on localhost/Do Not
   Track) and content rating, then release.

## 6. Discoverability (done in code; listing still maker step)

Research surfaced similarly named games, so identity is now pinned
everywhere a crawler or store reads: exact title
**"Final Cast — Idle Fishing"** in `<title>`, manifest `name`,
Open Graph/Twitter cards, and JSON-LD `VideoGame` structured data
(free offer, genre idle/fishing, author Diddlerrr); keywords and
manifest `id`/`scope`/`categories` set; every description opens
"pixel-art idle fishing game — not Final Castle, not a
tower-defence game". Store listing copy must reuse that exact title
and first line; screenshots remain the shot list in
`docs/build-sheet.md`. Discoverability is only *proven* once the
listing/PWA URL is public and indexed — that step is still open.
