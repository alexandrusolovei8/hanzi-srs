# ROADMAP — hanzi-srs

Execution order: **M0 → M1 → M2 → M4 → M5 (simple) → Merge import → M4b → Real use → Deck MCP server → Portfolio**, then optional **M7-mini**.
M3 (dictionary) and Hanzi Writer move to a [future version](#future-version). Each milestone ends deployed to GitHub Pages.

Legend per milestone: **Deliverable** · **Acceptance** (how it's tested) · **Claude Code** feature learned · **SE concept** practiced.

---

## M0 — Scaffold & deploy

- [x] Vite + React + TS (strict), ESLint, Prettier, Vitest, Tailwind
- [x] vite-plugin-pwa (manifest, icons, app-shell precache), `base: '/hanzi-srs/'`
- [x] GitHub Actions workflow → GitHub Pages
- [x] Pin dependency versions (`npm view`)

**Status:** done 2026-11-27 — deployed to https://alexandrusolovei8.github.io/hanzi-srs/, CI green, verified on iPhone online and in airplane mode.

**Acceptance:** HTTPS URL opens on iPhone; "Add to Home Screen" launches standalone; shell loads in airplane mode; CI green.
**Claude Code:** CLAUDE.md (refine after `/init`) + permissions in `.claude/settings.json` — the base context every session reads.
**SE concept:** CI/CD and reproducible builds (lockfile, pinned versions, automated deploy).

## M1 — Domain & persistence

- [x] Domain types (Deck, Word, Character, Card, ReviewLog), injectable clock
- [x] Dexie schema v1 + repositories
- [x] Backup export/import with `schemaVersion` + migration framework

**Status:** done 2026-11-27 — 105 tests, ~99% coverage on domain/db; round-trip, atomicity, restore and dummy v1→v2 (backup + IndexedDB) tests pass. Card/ReviewLog aligned with ts-fsrs 6.0.1 (FSRS-7).

**Acceptance:** backup round-trip yields identical data; dummy v1→v2 migration test passes (fake-indexeddb).
**Claude Code:** Hooks — PostToolUse (eslint/prettier on edited files), Stop (`tsc` + `vitest related`), so quality is enforced automatically from the core onwards.
**SE concept:** Layered architecture & Repository pattern; versioned schema migrations.

## M2 — Importers

- [x] `Importer` interface + registry (Strategy pattern; one importer: CSV)
- [x] CSV importer: own RFC 4180 parser, comma/semicolon/tab detection, BOM, strict UTF-8, size/row limits
- [x] Pinyin check & generation with pinyin-pro; two-step preview screen; dedupe; `commitImport` transaction
- [x] `docs/import-format.md` + downloadable templates (comma and semicolon, with BOM)

**Status:** done 2026-11-27 — deployed (PR #1). 236 tests, ~99.7% coverage on domain/db/importers.
Importer chunk is lazy-loaded: 300.7 KB min / 144.5 KB gzip, of which pinyin-pro is 285.2 KB / 138.4 KB; it is in the SW precache (checked in `dist/sw.js`).
Scope cut on purpose: no pasted-text importer, no .xlsx, no column mapping, no GBK. `pinyinSource` persistence deferred (SPEC §5).
Manual check on iPhone (installed Home Screen app):

- Pick a CSV from the Files app (iCloud Drive, On My iPhone) — unverified
- Import while offline — unverified
- Download a template while offline — unverified
- Preview table layout and touch targets — unverified

**Acceptance:** valid & malformed CSV fixtures (BOM, semicolon, tab, unclosed quote, pinyin errors; invalid UTF-8 built in tests); `你好` without pinyin yields `nǐ hǎo`; re-import creates no duplicates.
**Claude Code:** Skill — `add-importer` deferred (not worth it with one importer). Candidate: `vet-dependency`, drafted after M2 once its format is checked against the official docs.
**SE concept:** Input validation & parsing, Strategy/plugin pattern, `Result` types instead of exceptions.

## M4 — FSRS review

- [x] Card generation on word creation — recognition only (decision D6); production cards move to M5 with Hanzi Writer. Also runs at startup (idempotent) and after a backup restore.
- [x] ts-fsrs wrapper in `domain/` (scheduler port + lazy ts-fsrs 6.0.0 adapter); study day with local cutoff; due queue
- [x] Review session UI (recognition), ratings, ReviewLog append (card + log in one transaction; double tap writes one log)
- [x] Home screen with due counts, state navigation (no router), backup export (share sheet / download) with "Last backup" reminder, restore screen with explicit confirmation, `navigator.storage.persist()` (best effort)
- [ ] M4b: see [M4b](#m4b--settings--review-polish) (after M5 and merge import)
- [ ] Subagent `test-writer` + `/code-review` on the M4 branch
- [ ] Unify repository errors with `Result`: reads used by screens (`review.load`/`peek`, `backup.deviceCounts`/`lastExportAt`, `finishSession`) still throw on IndexedDB errors; screens catch them and show an error with "Try again" (code review, 2026-11-30). Return `Result<_, RepoError>` as CLAUDE.md asks, and give `ImportScreen`'s `decks.list()` (M2, no catch yet) the same treatment.

**Status:** M4a done 2026-11-30; merged into `main` and deployed 2026-11-30 (CI green). The iPhone manual checks below are still pending. 354 tests, ~99.8% line coverage on domain/db/importers. Review and restore are lazy chunks (review 8.6 KB, ts-fsrs FSRS-7 model 6.3 KB, loaded on first review).
E2E deferred to M5: Playwright is added there (WebKit, iPhone viewport) and the M4 acceptance e2e ("complete a session, reload, due count updated") is written with it. Until then the same flow is covered by component tests over fake IndexedDB (resume after closing the app, leave and return mid-session, home recount).
Manual check on iPhone (installed Home Screen app):

- Review one-handed: buttons reachable, no accidental double rating — unverified
- Resume: close the app mid-session from the app switcher, reopen — unverified
- Export: the share sheet opens with the .json file and "Save to Files" works; if Safari refuses (gesture expired), "Save backup file" appears and works on the second tap — unverified
- Export offline (airplane mode) — unverified
- `navigator.storage.persist()`: check what it returns on iOS (Web Inspector: `await navigator.storage.persisted()`) — unverified
- Restore: pick the exported file from Files, confirm, data replaced — unverified
- "Last backup" reminder after 7 days (or by changing the device date) — unverified

**Acceptance:** fake-clock tests (Good pushes `due` forward, Again resets); e2e: complete a session, reload, due count updated (moved to M5, see Status).
**Claude Code:** Subagent `test-writer` + `/code-review` — separating author from reviewer.
**SE concept:** Functional core / imperative shell; deterministic tests via dependency injection (clock).

## M5 — Theme, free practice & writing (simple)

No Hanzi Writer: writing is checked by the user, not by stroke data (Hanzi Writer moves to the [future version](#future-version)).
Split in two branches: **M5a practice** (`feat/m5-practice`), then **M5b writing** (`feat/m5-writing`) once M5a is merged and tried on the iPhone.

Decisions (2026-11-30): self-assessment with Again/Hard/Good/Easy; a topic is a deck; free practice has no consequences
(no FSRS update, no ReviewLog, no daily limit); one new-card limit shared by both card kinds; one mixed review queue.

### M5a — Topic & free practice

- [x] Topic selector on the home screen (all decks or one deck), stored device-locally in `meta`; review and practice follow it. A deck that no longer exists (deleted or gone after a restore) falls back to "All decks" and is forgotten. The new-card limit stays global across topics.
- [x] Free practice mode, outside the schedule: random batches of 20 recognition cards of the topic (New included), "Again" brings the card back at the end of the batch, "Finish" always visible, summary with "Practice 20 more". Writes nothing.

**Status:** done 2026-11-30, merged into `main`; deployed 2026-11-30 together with M5b (CI green). The iPhone manual checks below are still pending. 407 tests, ~99.8% line coverage. Practice is a lazy chunk (6.2 KB).
Manual check on iPhone (installed Home Screen app):

- Topic selector: the native picker opens, no zoom on focus, the due count changes with the topic — unverified
- Topic survives closing the app from the app switcher — unverified
- Free practice one-handed: Show answer / ratings / Finish reachable; leaving and coming back does not change the due count — unverified

### M5b — Writing (production cards)

- [x] Production cards (pinyin + meaning → write the hanzi by hand) with self-assessment: "Show answer" reveals the hanzi above the canvas (the drawing stays, locked), then rate Again/Hard/Good/Easy. The drawing is never saved.
- [x] Generated idempotently only for words of up to 4 characters, all Han, without the tags `sentence` or `morpheme` (any case); shown only while the word still qualifies and has a meaning (checked again when the queue is built).
- [x] Queue rules: a production card waits until its word's recognition card has left New; siblings (cards of the same word) are not both shown in one study day. "Shown today" = any review of the word within the study day, relearning included (domain tests per card state and at the day boundaries, plus a two-day end-to-end test with real FSRS). The new-card limit is shared by both kinds.
- [x] Restoring a backup from before M5 generates the missing production cards (backup test; the startup run covers an existing database).
- [x] Own canvas (Pointer Events, no library): `touch-action: none`, clear and undo-stroke buttons (56 px), a tiánzìgé guide by CSS (1 cell, 2 in a row, 2×2 for 3–4 characters).
- [x] Free practice: choose Recognition or Writing (Writing uses the same eligibility, without the sibling rule or limits).
- [ ] Theme (light / dark) — not started; may move out of M5.
- [ ] Add Playwright (`npm run e2e`, WebKit + iPhone viewport) and the M4 review e2e: complete a session, reload, due count updated — not started.

**Status:** writing done 2026-11-30; merged into `main` and deployed 2026-11-30 (CI green). The canvas checks on the iPhone below are still pending. 470 tests, ~99.8% line coverage on domain/db/importers.
The canvas and card face are a lazy chunk shared by review and practice (StudyCard, 6.4 KB). Theme and Playwright are still open.

Canvas checks — covered by unit tests (fake 2D context, simulated Pointer Events), still to verify on the iPhone:

- `pointercancel` (e.g. a system gesture or an incoming call) drops the unfinished stroke and redraws without it — tested; iPhone unverified
- Strokes are stored in normalized coordinates (0–1) and redrawn when the canvas resizes or the screen rotates — tested; rotate the iPhone mid-drawing — unverified
- Margin at the edges: the guide cells are inset 12 px inside the canvas, and the canvas sits inside the screen padding, so a stroke can start just outside a cell — tested (layout only); check that the left-edge back-swipe in Safari does not steal strokes — unverified
- A second finger or the palm is ignored while a stroke is in progress — tested; iPhone unverified
- Drawing does not scroll or zoom the page; no text-selection loupe or callout on long press — classes tested; iPhone unverified
- Apple Pencil works (pointerType `pen`) — unverified
- Undo stroke / Clear are reachable one-handed below the canvas; the rating buttons stay in thumb reach after "Show answer" — unverified

Code review of M5b (2026-11-30): seven findings fixed on `feat/m5-writing`, each with a test that reproduced it first.
Deferred:

- [ ] A word that becomes drawable after an edit (e.g. 5 characters shortened to 2) gets its production card only at the
      next start, import or restore: `words.update` does not generate cards. Not reachable from the UI yet (no word editing
      screen; the import "update changed" path does generate them). Fix with the word editing screen: generate the
      missing cards inside the `words.update` transaction.
- [ ] Theme change while a writing card is open: the stroke color is read only on resize, so after an automatic switch to
      dark mode new strokes stay near-black on the dark background. Fix with the theme work (M5): read the color per
      stroke or listen to `prefers-color-scheme` and redraw.

**Acceptance:** Playwright e2e in WebKit with iPhone viewport (including the M4 review flow); works in airplane mode after first load.
**Claude Code:** MCP (Playwright server) — Claude drives the real app, takes screenshots, verifies touch UI.
**SE concept:** Extending the domain model (a second card kind) without breaking scheduling; UI theming with design tokens.

## Merge import

Branch `feat/merge-import`. Rules decided 2026-11-30 (SPEC §5 "Merge").

- [x] Merge rules written down (SPEC §5)
- [x] Pure merge in `domain/merge.ts` (join by id + normalization) with conflict tests: word edited on both
      devices, edited and deleted, card reviewed on both, repeated ReviewLog, duplicate words and cards, deck cascade
- [x] Log consumers group by word + kind (`cardGroupKey`): new-card count, sibling rule, session summary. Free
      practice reads no logs; the backup counts are counts of reviews, not of cards. Future statistics (weak words)
      must use the same key (SPEC §5).
- [x] Property tests (fast-check 4.10.2, vetted with `/vet-dependency`): idempotent, commutative, associative —
      with three devices simulated from a common ancestor and with independent random valid states. CI: 500 cases,
      seed 20261130 (`FC_RUNS` / `FC_SEED` override). 10,000 cases pass locally in about 20 s. Breaking the word
      tie-break (local side wins) makes both properties fail.
      They found two bugs, both fixed with a regression test: a derived deletion broke associativity of the word
      merge (now content decides a same-ms tie, deletion only between equal content), and re-adding a deleted word
      restored a duplicate card a merge had deactivated (now one card per kind, `cardGroupWinners`).
- [x] `mergeBackup` / `previewMerge` over IndexedDB: same limits and validation as Restore, one transaction,
      pre-merge snapshot (quota failure applies nothing), undo with a count of the reviews it discards
- [x] "Merge backup" screen next to Restore, with preview, confirmation and undo (lazy chunk, 8.7 KB)

Code review of the merge (2026-11-30): findings 3, 4, 5, 6, 7, 8, 9, 11 and 12 fixed, each with a test that
reproduced it first. Open or deferred:

- [x] Findings 1+2 — decided 2026-11-30 (option 3): the rule stays (most recently changed copy, then id); the
      preview lists studied words a duplicate deactivates and active words a newer deleted copy hides, and asks for
      an extra confirmation. The merge screen tells to import a CSV on one device only. Limitation and minimal
      counterexample in SPEC §5 "Merge".
- [ ] Future improvement (needs backup format v2): store the merge-derived deactivation of a duplicate word in its
      own field (`Word.supersededBy?: string`, recomputed by normalization and ignored by the join, like the derived
      `deletedAt` of cards), so `deletedAt` is only ever the user's. Then the surviving duplicate can be chosen by
      review progress (latest review of the word, then `updatedAt`, id) while staying associative. Needs:
      `BACKUP_SCHEMA_VERSION` 2 + migration step + validator, word readers using "active = no `deletedAt` and no
      `supersededBy`", the property tests at 10,000 runs with three seeds, and the sabotage check.
- [ ] Finding 10 (deferred): memory on iPhone with a backup near the 50 MB limit — the file text is kept in state
      and parsed twice (preview and merge), and the transaction holds the local data, its snapshot and the plan.
      Deferred because it needs measuring on a real device first (no data near that size yet, ~100k logs fit in
      50 MB) and the merge is atomic, so a crash loses nothing. Options: parse once and keep the parsed backup,
      drop the text after the preview, build the snapshot without an extra copy.
- [x] `RestoreScreen` shows "Created …" in the browser's time zone (same issue as finding 7, from M4); pass the app
      time zone.

Second code review (2026-11-30, whole branch): 4 important and 4 minor findings fixed, each with a test that
reproduced it first — the merge never hides words the user did not accept in the preview (e.g. another tab), the
screen refreshes the preview instead of leaving the user stuck, a file whose review log conflicts with a local
one is rejected (logs are never rewritten), the card tie-break no longer looks at `createdAt` (associativity with
damaged copies), and restoring a word picks the same duplicate the merge keeps.

**Status:** done 2026-11-30; merged into `main` and deployed 2026-12-01 (CI green). The iPhone manual checks below are still pending. 571 tests, 99.85% line coverage. The
properties pass with 10,000 runs and three seeds; breaking the word tie-break still makes them fail. Two simulated devices merged both ways end with identical data (db test).
Manual check on iPhone (installed Home Screen app):

- Merge a file exported on the desktop; then export on the phone and merge on the desktop — unverified
- "Save pre-merge copy" opens the share sheet; on a second tap if Safari asks for one — unverified
- Undo merge after a few reviews: the count matches — unverified
- Storage full on a real iPhone: merge with almost no free space and check that the "not enough free storage"
  message appears (not a generic write error). Tests cover QuotaExceededError by name, nested in `inner` (e.g. an
  AbortError at commit) and among BulkError `failures`; which shape Safari really sends is not known — unverified

**Acceptance:** merge tests over fake IndexedDB (new, newer, older and soft-deleted rows; `ReviewLog` stays append-only); one transaction, all-or-nothing.

## M4b — Settings & review polish

Spec: SPEC §5 "Settings", "Review session", "Statistics" (written 2026-12-01, before the tests).

- [x] Settings screen (desired retention, new cards per day, maximum reviews per day, day cutoff), device-local in `meta`
- [x] Home statistics: due today, reviewed today (per word and kind, all decks)
- [x] Undo the last rating: 5-second window with the rating pending (not saved yet); saved on timeout, next rating,
      Back/Finish, unmount, `visibilitychange` hidden and `pagehide`. Known limit: if the system ends the app while a
      rating is pending, that rating is lost.
- [x] RestoreScreen: show the backup date in the app's time zone (it uses the browser's)
- [x] From the code review, 2026-11-30: a fast double tap on a grade button can land on the next card's "Show answer" (same place) and reveal it — disable it while saving and briefly after a new card appears (done: 400 ms guard, `aria-disabled`, taps ignored)
- [x] From the code review, 2026-11-30: cap the review `durationMs` (Anki: 60 s) — time with the phone locked counts today and inflates the session "Time" (done: only visible time counts, capped at 60 s)
- [x] From the M5b code review, 2026-11-30: the review session summary (`ReviewScreen`) is an invalid `<dl>` — it mixes bare `dt`/`dd` pairs with `div` groups, like the practice summary fixed in M5b; screen readers may announce it inconsistently. Wrap every pair in a `div` group.

**Status:** done 2026-12-01; merged into `main` and deployed 2026-12-01 (CI green). 761 tests, ~99.6% line coverage (domain, db,
importers). Settings tests were written first by the `test-writer` subagent from the spec (red before the
implementation); stats, deferred fixes and the undo window were tested alongside the code. Settings is a lazy chunk.
Not done: the iPhone manual checks below; `npm run test:hooks` (test-writer guard) is not in CI.

- Flaky test, 2026-12-01: `MergeScreen` "is never stuck when the merge would now hide a word the preview did not
  list" failed 3 of 30 runs alone. A race in the test, not in the screen: after `unconfirmed-hiding` the screen shows
  the error, then (busy, actions disabled) replaces the preview after another read; the test read the old region's
  text once. Fixed by waiting for the region's new content (same assertion). After the fix: 30/30 alone, 5/5 full
  suite with coverage (all that fit in the 10-minute budget).

Review-screen concurrency, from three code reviews (2026-12-01). The reviews' line numbers did not match
`ReviewScreen.tsx`, so each finding was treated as a hypothesis and reproduced with a failing test first; all of them
reproduced. Fixed with one structural change instead of patches: every action (rate, Undo, Back, Done, retries,
reloads, the timed save) runs in one serial queue; a "closed" check after every await stops state updates, database
calls and reloads once the screen is gone; the card and the finished state are read after the awaits.

- [x] `prepare` used the stored card's `updatedAt` as the stale reference: a card rated in another tab after it was
      shown was rated again (now: the shown card's `updatedAt`, refused as stale)
- [x] Back/Done during `prepare` left home and the rating was saved later, unwatched; Undo before the next card loaded
      was overwritten by that load; a stale save after unmount reloaded (`review.load` writes); after a stale save the
      old closure rated the next card; Back on the summary decided "finished" from the state before the save
- [x] The save barrier learned about a rating only when its save started (a gate rendered before the review screen's
      unmount saw nothing); a failed save retried successfully still showed "could not be saved" (now: tracked from
      creation, settled once as saved / discarded / failed)
- [x] A rating created while the page was hidden waited its undo window with frozen timers (now: saved at once)
- [x] Undo was held by the 400 ms tap guard; Back/Done could run twice (now: Undo unguarded, Back/Done act once)
- [x] A save that kept failing trapped the user on the screen (now: "Discard rating" with a confirmation)
- [x] Tests with the real timings (5 s window, 400 ms guard) via fake timers, in the screen and in the App
- [x] test-writer guard documented as a barrier, not a sandbox (a test it writes runs arbitrary Node code)

Deferred from the same reviews:

- [x] The ts-fsrs scheduler was rebuilt after every rating: the current card now stays while the next one loads
      (2026-12-24)
- [ ] Focus is lost after rating (the grade group disappears) and after Undo (the button disappears): keyboard and
      VoiceOver users start again from the top. Move the focus to a stable place (the card or "Show answer").
- [ ] A "changed elsewhere" save refused by the timed save reloads the queue and hides an answer already revealed on
      the next card (and restarts its answer timer). Keep the shown card when it is still first in the queue.

Manual check on iPhone (installed Home Screen app), settings:

- Settings buttons: Save at the bottom is ≥ 56 px and reachable one-handed; Reset to defaults and Back easy to hit; no zoom
  when a number field gets the focus; the numeric keypad opens — unverified
- "Discard changes?" with a hardware keyboard: the focus starts on "Keep editing", Escape keeps editing, the focus goes
  back to Back — unverified
- "Discard changes?" with VoiceOver: announced as an alert with its title, the focus lands on "Keep editing", swiping does
  not leave the dialog; field help and error messages are read with each field — unverified

Manual check on iPhone (installed Home Screen app), review:

- Undo: the notice and its button are reachable one-handed and do not cover the grade buttons; a fast double tap on a
  grade does not reveal the next card — unverified
- VoiceOver announces "Rated Good · Undo" without moving the focus; with the focus on Undo the rating is not saved
  until it leaves — unverified
- Lock the phone or switch apps right after a rating: reopen, the rating is saved (count on home) — unverified
- Kill the app from the app switcher right after a rating: at most that rating is lost (documented limit) — unverified
- Leave the phone locked on a card for minutes, then rate: the session "Time" grows by the visible time only — unverified

**Option A, not chosen (2026-12-01): persistent undo.** An append-only `reviewUndos` table (compensating event per
undone ReviewLog, new UUID, never rewriting the log), the card restored from the log's pre-review snapshot
(`reps − 1`, `lapses − 1` after Again on Review) and a `Card.undoneAt` field so the merge's FSRS order becomes "latest
FSRS change wins" (`max(lastReviewAt, undoneAt)`; restoring inside the merge normalization is not associative). It
would allow undo after a restart and several levels, but needs IndexedDB v3, backup format v2 with a migration,
merge union + conflict checks for undos, and an `undo` op in the merge property tests. Revisit if the 5-second window
(option B) proves too short in real use.

## Multi-file import

- [x] Pick several CSV files at once (up to 20 files, 5000 rows in total); one deck for all files or one deck per file (named after the file, reusing a deck with that name)
- [x] Per-file error report: a broken file is listed by name and left out, the others go ahead
- [x] Duplicates across files (one deck: first occurrence wins, with file + line); per deck when one deck per file
- [x] All decks written in one transaction (`imports.commitMany`)

Manual check on iPhone: pick several files in the Files app (Select) — unverified.

## Cloud sync (Supabase)

Plan decided 2026-12-14 (SPEC §5 "Cloud sync"): Supabase only (Postgres + auth + Row Level Security), hosting stays on
GitHub Pages; the round trip reuses the tested merge.

- [x] `sync_snapshots` table + RLS policies (`supabase/migrations/`)
- [x] `mergeForSync` (merge the server copy, tell whether the server lacks anything) + `lastSyncAt`
- [x] `runSync` round trip with compare-and-swap on `version` and retries
- [x] Supabase adapter (email + password, pull/push) as a lazy chunk; Sync screen and home button when configured
- [ ] Owner: create the Supabase project, run the migration, create the user, disable sign-ups (URL + key are in `.env.production`)
- [ ] Manual check: laptop → desktop → iPhone round trip (export a backup on the iPhone first)
- [x] Automatic sync on start, back from the background (≤ every 5 min) and after a review, with a status line on home

### Topic with several decks

- [x] Home topic panel with a checkbox per deck (plus "All decks"); stored as `{ deckIds }`, older `{ deckId }` still read; a deleted deck drops out of the selection and the rest stay

## Real use

- [ ] Use the installed app daily on iPhone; run the pending manual checks (M2, M4) and log what breaks or is missing

## Deck MCP server

- [x] MCP server that creates decks for the app through a file bridge: it writes files the app imports (no backend, no network link to the app).
      `mcp/`: `list_decks`, `due_summary`, `weak_words` (read the newest backup) and `propose_words` (CSV to
      `outbox/`). Usage in `docs/mcp.md`, threat model and rules in `docs/mcp-security.md`.
- [ ] Try it in real use: register it in Claude Code (local scope), propose a deck, import it on the iPhone.

**Status:** done 2026-12-01 on `feat/mcp-decks`; merged into `main` 2026-12-01, CI green (161 MCP tests, including a
smoke test that starts the server and talks to it over stdio). The server is a local Node tool, not part of the
deployed PWA. Still pending: the real-use trial above, and the two dependency items below.

- [ ] Add `@modelcontextprotocol/client` (devDependency, exact `2.4.0`) for end-to-end protocol tests, once every
      dependency in its tree is at least 14 days old: `pkce-challenge` 5.0.2 → 2026-12-05, `cross-spawn` 7.1.2 →
      2026-12-13, `jose` 6.2.19 → 2026-12-14 (so not before **2026-12-14**). Also requires reviewing `cross-spawn`
      first (four releases on 2026-11-29 after the Windows command-injection advisories of 2026-11-28). Run it
      through `/vet-dependency` before installing. Until then, protocol tests drive the server over stdio by hand.
- [ ] **2026-12-12: update `cross-spawn`.** The lockfile pins 7.0.6 (via eslint and workbox-build → glob →
      foreground-child), affected by GHSA-ghv9-86vm-4v8m / CVE-2026-137199 (command injection on Windows when
      spawning batch files; fixed in 7.1.0). Review 7.1.x (7.1.2 preferred) with `/vet-dependency`, then update
      only that package and check that the lockfile diff touches only its entry and its dependencies. Until then: no
      `overrides`, no `npm update`, and no `npm install` without a named package.

## Portfolio

- [ ] Present the project as a portfolio piece
- [x] One-tap HSK 1 demo deck, next-interval previews, keyboard shortcuts, Words & decks and Statistics screens,
      theme switcher, design tokens everywhere (2026-12-24)
- [ ] Manual check of these on an iPhone and a desktop browser, light and dark

## Future version

### M3 — Dictionary (CC-CEDICT)

- [ ] `scripts/build-cedict.ts`: download → parse → bucketed JSON shards
- [ ] `dictionary/` lazy lookup; meaning enrichment in import pipeline
- [ ] About/attribution page; `public/data/LICENSES/`

**Acceptance:** lookup test on a mini-CEDICT fixture; shard served from SW cache offline; attribution visible.
**Claude Code:** Subagent `license-data-auditor` — checks diffs for license/attribution compliance in an isolated context.
**SE concept:** Data pipelines (ETL), lazy loading & sharding, open-data license compliance.

### Hanzi Writer (moved out of M5)

- [x] Hanzi Writer adapter; self-hosted stroke data with SW runtime cache (2026-12-14: optional stroke-order hint on cards; startup warms the cache with the user's characters)
- [ ] Production cards checked by Hanzi Writer quiz, with mistake-based rating suggestion
- [ ] Stroke-order practice per character (free practice Writing no longer waits for a recognition review, 2026-12-14)

**SE concept:** Adapter pattern for third-party libraries; offline-first caching strategies (precache vs runtime cache).

---

## M6 — Stats & persistence polish _(optional)_

- [x] Due today, reviewed today, streak (timezone-aware day boundary)
- [ ] `navigator.storage.persist()`; backup reminder every N days; onboarding note on iOS storage

**Acceptance:** streak tests across midnight/timezones; manual check on iPhone.
**Claude Code:** Custom slash commands (`/release`, `/ios-check`) for repeatable checklists.
**SE concept:** Time & timezone correctness; defensive design against platform data loss.

## M7-mini — Automation _(optional)_

Mini: only the PR review action is planned; the other two items are stretch goals.

- [ ] `anthropics/claude-code-action` for PR review
- [ ] Headless `claude -p` step in CI
- [ ] Scheduled workflow: check dependency updates & new CC-CEDICT release → open issue

**Auth note:** works with a Pro subscription — run `claude setup-token` locally, store it as repo secret `CLAUDE_CODE_OAUTH_TOKEN`, pass it via the `claude_code_oauth_token` input. Usage counts against Pro limits; no API billing required. (API key needed only for shared org secrets.)
**Acceptance:** a test PR receives an automated review; scheduled job opens an issue.
**Claude Code:** Automation — Claude outside the terminal (CI, scheduled jobs).
**SE concept:** DevOps automation, LLM-in-the-loop code review, scheduled maintenance jobs.

---

## Later phases (post-MVP)

TTS audio · tone drills · photo → words · AI tutor agent · push notifications.
