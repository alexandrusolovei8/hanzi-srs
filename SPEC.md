# SPEC — hanzi-srs

## 1. Goals

1. A daily-use app to learn Mandarin vocabulary (hanzi, pinyin, meaning) with spaced repetition and handwriting practice.
2. A portfolio project demonstrating clean architecture and an AI-assisted workflow with Claude Code.

## 2. Platform

- PWA, installable on iPhone via Safari "Add to Home Screen"; also usable on desktop browsers.
- Offline-first: all data local in IndexedDB. No backend in the MVP.
- Hosting: GitHub Pages (free HTTPS), deployed by GitHub Actions.

## 3. MVP scope

| Feature       | Description                                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Import        | UTF-8 CSV file with header `hanzi,pinyin,meaning,tags` (comma/semicolon/tab auto-detected). Preview before commit, dedupe by deck + hanzi. |
| Enrichment    | Missing pinyin → `pinyin-pro`. Missing meaning stays empty (CC-CEDICT lookup: future version). User can edit any field.                    |
| Review (FSRS) | `ts-fsrs` scheduling. Ratings Again/Hard/Good/Easy. Every review appends a `ReviewLog`.                                                    |
| Card kinds    | `recognition`: hanzi → meaning + pinyin. `production`: pinyin + meaning → write hanzi by hand, reveal, self-assess (no Hanzi Writer).      |
| Free practice | Practice outside the schedule, no consequences (no FSRS, no ReviewLog). Stroke-order checking: future version.                             |
| Topic         | A topic is one or more decks. Home selects all decks or any of them; review and practice follow it.                                        |
| Backup        | Export/import full JSON backup with `schemaVersion`. Periodic reminder. Import can merge with existing data.                               |
| Stats         | Due and reviewed today on home; a Statistics screen with streaks, activity, forecast, retention and weak words (§5 "Statistics").          |
| Settings      | Desired retention, new cards per day, maximum reviews per day, day cutoff hour (M4b, §5 "Settings"). Device-local.                         |
| Undo          | Undo the last rating within a few seconds; the rating is saved only when the window closes (M4b, §5 "Review session").                     |
| Theme         | Light / dark / system, chosen in Settings; device-local.                                                                                   |
| Words & decks | Browse and search words by deck, edit hanzi, pinyin and meaning, delete words and decks (soft delete).                                     |
| Demo deck     | 20 HSK 1 words written for the app, added in one tap from the empty home screen, Import or Settings. Adding it twice changes nothing.      |

Future version: CC-CEDICT dictionary (§6) and Hanzi Writer (stroke-checked production cards and stroke-order practice).

Out of scope (later phases): tone drills, photo → words, AI tutor agent, push notifications.

## 4. Stack

React 19 · TypeScript (strict) · Vite · vite-plugin-pwa · Dexie 4 · ts-fsrs · pinyin-pro · Tailwind CSS · Vitest + fake-indexeddb + Testing Library · Playwright (WebKit, from M5).
Exact versions pinned in M0 (`npm view <pkg> version`). hanzi-writer arrives with the future version.

Not used (decided in M4a, revisit if needed): **dexie-react-hooks** — screens reload from the repositories after each write
(the review session lives in the database, so `review.load()` after every rating is enough); **react-router** — screens
switched by a state value in `App` and recorded in the browser history (so back returns, not leaves), and GitHub Pages
has no SPA fallback for deep links anyway.

## 5. Data model

All entities carry `id` (UUID), `createdAt`, `updatedAt` (epoch ms) and optional `deletedAt` (soft delete) — this makes later sync possible without a painful migration.

```ts
Deck      { id, name, createdAt, updatedAt, deletedAt? }
Word      { id, deckId, hanzi, pinyin, meaning, meaningSource: 'user' | 'cedict',
            tags: string[], createdAt, updatedAt, deletedAt? }
            // [deckId+hanzi] unique among non-deleted words, enforced by the repository
            // (not a unique DB index): re-adding a soft-deleted word restores it, keeping its id.
Character { hanzi /*PK*/, pinyin: string[], inStrokeData: boolean }   // derived from Words
Card      { id, wordId, kind: 'recognition' | 'production',
            dueAt, lastReviewAt?, stability, stabilityFast, difficulty,
            scheduledDays, learningStep, reps, lapses, state,
            createdAt, updatedAt, deletedAt? }
ReviewLog { id, cardId, rating, reviewedAt, durationMs,
            fsrs: { state, dueAt, lastReviewAt?, stability, stabilityFast, difficulty,
                    scheduledDays, learningStep },   // pre-review snapshot (history; a future
                                                     // persistent undo could use it, ROADMAP)
            createdAt, updatedAt }                   // append-only: never updated or deleted
```

Each new Word gets one `recognition` card (since M4, created on import, at startup and after a restore — idempotent) and,
from M5, one `production` card.

**Production cards (M5b).** Generated only for words of up to 4 characters, all Han, without the tags `sentence` or
`morpheme`. When they are first generated (on the first start after the update, or after restoring an older backup),
every qualifying word gets one at once: many new cards appear together. They are damped by the **shared new-card limit**
(one limit for both kinds, counted from the ReviewLog) and by the rule that a production card waits until the word's
recognition card has left New — so the daily workload does not jump, but the "new" backlog grows.

- Eligibility (`domain/production.ts`): `isDrawable` at generation; `canProduce` (still drawable and has a meaning) every
  time the queue is built, so a tag or meaning change hides or shows the card without deleting it.
- Siblings: once any card of a word was rated in the study day (any state, relearning included), the word's other cards
  wait until the next study day; a card that was itself rated today keeps going (learning steps).
- Screen: "Write the word" with pinyin and meaning above a canvas (Pointer Events, normalized strokes, never saved);
  "Show answer" shows the hanzi large above the canvas, whose drawing stays as it was, then Again/Hard/Good/Easy.
- Stroke-order hint (optional, closed by default): "Show stroke order" animates each character with Hanzi Writer, on
  production cards at any time and on recognition cards after "Show answer". Data: `hanzi-writer-data` self-hosted under
  `data/strokes/` (Arphic PL, unmodified, licence next to it), cached by the service worker on first use; startup
  requests the characters of every word so the hint works offline.

**Topic.** Device-local selection in `meta` (`topic: { deckIds }`, absent = all decks; the single-deck `{ deckId }` of
earlier versions is still read), not in backups. Ticking every deck saves "all decks", so later decks join it. A deck that
no longer exists is left out and forgotten; when none is left the topic reads as "all decks". The queue is limited to the topic's words; the new-card limit
stays global across topics.

**Free practice.** First choose a mode: Recognition (every recognition card of the topic, New included) or Writing (production
cards of every word that `canProduce`, also before its recognition card left New: the two modes are independent; no
sibling rule). Random batches of 20, read in one read-only
transaction; the session lives in memory only. "Again" sends the card to the end of the batch; "Finish" is always available.

### Settings

Settings screen, opened from home. One device-local value in `meta` (`settings`); the time zone is always the browser's.

| Setting                 | Default | Limits                                       | Effect                                                 |
| ----------------------- | ------- | -------------------------------------------- | ------------------------------------------------------ |
| Desired retention       | 90 %    | integer percent 70–99 (stored as 0.70–0.99)  | FSRS target recall probability of the **next** reviews |
| New cards per day       | 20      | integer 0–200 (0 = no new cards)             | the shared new-card limit                              |
| Maximum reviews per day | 200     | integer 0–9999 (0 = no review cards)         | cap on Review-state cards per study day                |
| Day cutoff hour         | 4       | integer 0–23 (local hour, browser time zone) | when a new study day starts                            |

- Validation (`domain/settings.ts`, pure): each field must be a finite integer within its limits; the form shows one
  message per invalid field ("Must be a whole number from 70 to 99") and saves nothing until all are valid. Every field
  is required (an empty input is invalid).
- A stored value that fails validation (damaged data, older format) reads field by field: every invalid or missing field
  falls back to its default. Nothing stored = all defaults (the M4a behavior). A stored desired retention is valid only
  if it is a whole percent within the limits (0.85 is; 0.855 is not and reads as 0.90): `x * 100` within 1e-9 of an
  integer from 70 to 99. The app only ever stores whole percents; a valid stored value is read normalized to
  `round(x * 100) / 100` (0.7 + 1e-12 reads as exactly 0.70).
- **Form.** Four labelled number inputs in the order of the table, prefilled with the stored values (desired retention
  as a percent).
  - Help text under two fields: "0 = no new cards" (New cards per day) and "0 = no reviews" (Maximum reviews per day).
  - Note under Day cutoff hour: "Changing this changes what counts as today: today's counts and limits restart at the
    new hour."
  - Each input's `aria-describedby` lists its help text or note (when it has one) and, when invalid, its error message.
  - **Save** is the primary button at the bottom (≥ 56 px); Enter in any field submits too. A valid save returns to home.
  - An invalid field gets `aria-invalid="true"` and `aria-describedby` pointing at its message, which sits under the
    field; the focus moves to the first invalid field. Nothing is saved.
  - If saving fails (storage error), the screen stays open with the values as typed and says "Settings could not be
    saved on this device. Try again." The message is cleared when Save is pressed again.
  - **Reset to defaults** (secondary button) fills the form with the defaults without saving; Save stores them.
  - Only Save submits the form: "Reset to defaults" and the dialog's buttons are `type="button"`.
  - **Back** with unsaved changes (any field differs from the stored values, including after "Reset to defaults") asks
    "Discard changes?" in an in-app dialog with "Discard" (back to home, nothing saved) and "Keep editing" (stay, values
    kept). Without unsaved changes, Back goes home at once.
  - The dialog has `role="alertdialog"`, is labelled by its "Discard changes?" text and gets the focus on "Keep
    editing" when it opens. Escape works as "Keep editing". When it closes without leaving the screen, the focus goes
    back to the Back button.
- **Desired retention only affects future reviews.** Changing it does not move any due date: each card keeps the
  interval it was given and gets one computed with the new target the next time it is rated.
- Changes apply from the next queue load (leaving Settings reloads the screens). A new cutoff hour moves the current
  study day immediately; a review session that no longer started within the new study day ends, as on any day change.
- **Maximum reviews per day** counts the cards (per word and kind, `cardGroupKey`) rated in the study day whose
  pre-review state was Review, across all decks (like the new-card limit). When it is reached, no more Review-state
  cards are queued that day; learning, relearning and new cards are not affected. When the limit cuts the due review
  cards, the ones kept are those due earliest. The queue orders cards by `dueAt`, then `createdAt`, then `id`, so
  the cut is deterministic. The review screen's done state and
  the home screen say "Daily review limit reached (N). Change it in Settings" whenever review cards due today are held
  back by the limit.
- The legacy `daySettings` meta key (never written by any version) is no longer read.
- **Device-local, not in backups or merges.** Consequences, shown on the screen as "Saved on this device only — not in
  backups. Use the same values on every device.":
  - Different desired retention on two devices: each card follows the interval of the device that rated it last (the
    merge keeps the latest review's state), so intervals mix; nothing conflicts.
  - The new-card and review limits count the merged logs, so after a merge both devices' ratings count toward each
    device's limit; with different cutoff hours the "study day" starts at different times and today's counts differ.
  - Restoring a backup on a new device starts with the defaults; Restore, Merge and "Undo merge" never change settings.

### Review session

- **Undo window.** A rating is not saved at once: it becomes **pending** for 5 seconds, and the screen shows
  "Undo" (with the grade given) next to the next card. Undo discards the pending rating — nothing is written, the
  card shows again with its answer hidden.
- **Undo notice, accessibly.** The notice ("Rated Good · Undo") is announced through an `aria-live="polite"` region; it
  never moves the focus. The 5-second countdown pauses while the Undo button has the focus (keyboard or screen reader)
  and resumes, with the time it had left, when the focus leaves it.
- The pending rating is saved (card + ReviewLog in one transaction, as before) as soon as any of these happens: the
  5-second window ends; the user rates the next card (the pending one is saved first); "Back" or "Finish"; the screen
  unmounts; the page becomes hidden (`visibilitychange` → `hidden`) or `pagehide` fires. A rating that becomes pending
  while the page is hidden (it was hidden during the tap's computation) is saved at once, with no undo window. Once
  saving has started, Undo is no longer offered.
- The saved log keeps the moment of the rating: `reviewedAt` and the card's new scheduling are computed at the tap,
  not at the save, so a delayed save changes nothing.
- While a rating is pending, the queue is built as if it were saved: the card is excluded in its pre-rating state and
  counts in its new one (e.g. Again on a learning card: it comes back when its 1-minute step is due, or earlier by the
  learn-ahead rule when nothing else is left), and the pending log counts for the new-card limit, the review limit,
  the sibling rule, the session summary and the statistics (each one has its own test).
- **Data operations wait for the pending save.** Each pending rating is registered with the App's save barrier the
  moment it is created, and ends there when it is saved, undone or discarded, or lost (refused as stale, or its save
  failed with the review screen gone). Export, Merge (preview and apply), Restore (preview and apply), "Undo merge" and
  CSV import (preview and commit), and the home counts, first wait until every tracked rating has **ended**, so they
  never read or replace the data under it. If one was lost, they go on and the screen says "Your last rating could not
  be saved." (tested for both outcomes); a failed save that a retry then saved counts as saved. The App does this in
  one place: every screen other than review is shown inside a gate (`SaveGate`) that waits on the barrier first.
- If the card changed in the database since it was shown (another tab, a merge), the pending rating is not saved and
  the screen says "This card changed elsewhere; your rating was not saved." A failed save keeps the rating pending and
  shows the error with "Try again"; "Back" waits for the save and stays on the screen if it fails. If the save keeps
  failing, "Discard rating" drops it after a confirmation ("Discard this rating?", the focus on "Keep rating"): nothing
  is written, the card shows again, and leaving afterwards shows no failure notice (it was discarded on purpose).
- **Known limit:** if the system ends the app while a rating is pending (e.g. iOS kills it in the background before the
  save on `visibilitychange`/`pagehide` completes), that one rating is lost. At most one rating can be pending.
- **Answer time.** `durationMs` counts only the time the page was visible between showing the card and rating it, and
  is capped at 60 s (Anki's default), so a locked phone or a forgotten tab does not inflate the session "Time".
- **Double tap.** The grade buttons and "Show answer" are disabled while a save runs and for 400 ms after a new card
  appears, so a second tap cannot land on the next card. "Undo" is not held by that guard (it is not where a grade
  was, and a quick Undo is the point of the window). Back and Done act once: a second tap while the first one runs
  does nothing. During those 400 ms the buttons are `aria-disabled` and
  ignore taps but are not dimmed (it would flash on every card); during a save they are `disabled`.

### Statistics

Home shows, for the current study day:

- **Due today**: the queue counts for the selected topic (new · learning · to review), after the new-card and review
  limits.
- **Reviewed today**: cards rated (per word and kind, `cardGroupKey`, with a lookup that includes inactive cards, so
  duplicates deactivated by a merge count once) and ratings given, across all decks, e.g.
  "Reviewed today: 12 cards · 15 ratings (all decks)". Computed in `domain/` from today's ReviewLogs plus the pending
  rating, if any (home reads them after the pending save settles, see "Review session").
- **Weak words** (`domain/weakWords.ts`, used by the Statistics screen and the deck MCP server): words with an
  "Again" rating in a time window or any lapse, ranked by "Again" ratings, then lapses, then ratings, then hanzi.
  Logs reach their word through a lookup that includes inactive cards, and lapses are taken per word and kind
  (`cardGroupKey`, the highest among duplicates), so merged duplicates count once.

The **Statistics** screen (`domain/stats.ts`) shows, over all decks:

- **Streak**: consecutive study days with at least one rating. The current streak stays alive until a whole study day
  passes without one; the best streak is over all history.
- **Activity**: ratings per study day for the last 12 weeks, as a heatmap with a table alternative.
- **Forecast**: cards due on each of the next 7 study days (overdue cards count today; new cards are not included).
- **Retention**: share of ratings other than "Again" on cards in the Review state, over the last 30 days.
- **Weak words**: the ranking above.

**Deck MCP server** (`mcp/`, Node, not part of the PWA): a file bridge with no network link to the app. It reads
the newest backup from a data folder (`backups/`), using the same limits, migrations and validation as Restore. It
writes proposed words as CSV import files to `outbox/`, and the user imports them through the normal preview. The
due queue uses `assembleDueQueue`, the same code as the review screen. Study settings are device-local and not in
backups, so the server uses the defaults. Usage: `docs/mcp.md`; security rules: `docs/mcp-security.md`.

**FSRS alignment** (installed `ts-fsrs` 6.0.0; its resolved public types were diffed against 6.0.1 and are identical, 2026-11-28): field names follow ts-fsrs v6
(`dueAt`, `lastReviewAt`, `scheduledDays`, `learningStep`, `stabilityFast`); model is **FSRS-7**
(`DefaultScheduler` default). v5's `elapsed_days` no longer exists — derive it from timestamps.
`state`: New 0 · Learning 1 · Review 2 · Relearning 3. `rating` is a Grade: Again 1 · Hard 2 · Good 3 · Easy 4
(ts-fsrs `Manual` 0 is not used). Dates are stored as epoch ms; the M4 adapter converts to/from `Date`.
`scheduleStatus` is not stored (derived from `state`).
Scheduler: `src/domain/scheduler.ts` is the port; `src/domain/fsrs/tsFsrsScheduler.ts` is the only module that
imports ts-fsrs (lazy chunk). Desired retention from Settings (default 0.90), fuzz on, learning steps 1m/10m with
`allowModelOverride: false` (the FSRS-7 default `true` lets Good graduate a new card straight to Review).

### Importer contract

```ts
interface Importer {
  id: string;                                   // 'csv' (only importer in the MVP)
  parse(input: string): Result<RawEntry[], ImportError[]>;   // ImportError = file-level problem
}
RawEntry = { line: number; hanzi: string; pinyin?: string; meaning?: string; tags?: string[];
             extraCells?: number }   // line = source line, for the preview; extraCells = row error
```

File format: see `docs/import-format.md`. Bytes are decoded as strict UTF-8 (`TextDecoder` `fatal: true`);
invalid UTF-8 rejects the whole file. Limits: 2 MB, 5000 rows. Tags inside a cell are separated by `|`.

Preview row status: `new` · `restore` (soft-deleted word comes back, same id) · `duplicate` (same data, or
repeated in the file: first row wins) · `changed` (saved word, file brings different pinyin/meaning/tags:
skipped unless the user ticks "update changed") · `error`. Warnings (pinyin differs from pinyin-pro, no tone
marks, non-Chinese characters) never block a row and never rewrite data. Only fields present in the file can
update a saved word. `commitImport` writes everything in one transaction and re-checks the database.

**Future improvement:** persist `pinyinSource: 'user' | 'generated'` on `Word` (needs IndexedDB v2 +
backup v2 migration). In M2 the "generated" mark exists only in the import preview.

Pipeline: `parse → enrich → preview → commitImport` (dedupe, one transaction). Card creation for imported words arrives with M4.

### Backup format

`{ schemaVersion, exportedAt, decks, words, cards, reviewLogs }`. Import validates the schema version and runs migrations before writing.

- **Import replaces all local data** in a single transaction (all-or-nothing: on any failure the previous data stays intact). The UI must confirm before importing.
- **Merge** combines a backup with the device data instead of replacing it (see "Merge" below).
- `Character` rows are not exported; they are derived from Words and rebuilt after import.
- **Export** (Backup screen, opened from the compact **Backup** button on home): file `hanzi-srs-backup-YYYY-MM-DD.json` sent to the share sheet (`navigator.share` when `canShare`
  accepts files) or downloaded otherwise. `lastExportAt` is stored in the device-local `meta` table only when the file left the
  app (not on a cancelled share). The home button and the Backup screen show "Last backup: N days ago"; both warn
  (amber) after 7 days or if there was none.
- **Restore** (opened from the Backup screen): file read with a 50 MB limit and strict UTF-8 → same migrate + validate as
  import → preview of the backup and of the data it deletes → explicit checkbox → one-transaction import. Dates on the
  screen (the backup's creation time) use the app's time zone, like the Merge screen.

### Merge

Sync between two devices without a server: export on one, **merge** on the other, and the other way round (merging
in both directions leaves both devices with the same data). Restore = replace everything; Merge = combine.

The merge is a pure domain function (`domain/merge.ts`) in two phases. It never reads the clock, so the result
depends only on the two data sets: it is **idempotent**, **commutative** and **associative** (property tests).

1. **Join by id.** For every id the versions from both sides are compared by a total order; the greater one wins.
   The last tie-break is the canonical JSON of the row (sorted keys), so the result never depends on which side is
   "local".
   - **ReviewLog:** union by id; logs are never removed or rewritten. The same id with different content (only
     possible with a damaged or hand-edited file) makes the file invalid: the preview and the merge reject it with
     a clear message (`log-conflict`) and write nothing (`conflictingLogIds`, checked again inside the merge
     transaction). The properties hold for valid data; that conflicts are always found, in both directions, is a
     property test too.
   - **Word:** greater `updatedAt` wins; deleting and restoring are edits (they bump `updatedAt`), so an edit on one
     device and a delete on the other is decided by which happened later. Same `updatedAt`: the content
     (canonical JSON without `deletedAt`) decides, and the deleted version wins only between versions with the
     same content. (Deciding by deletion first is not associative: a duplicate deleted in phase 2 keeps its
     `updatedAt` and would then beat a concurrent edit it never saw — found by the property tests.)
   - **Deck:** **deleting always wins** (remove-wins), then greater `updatedAt`. There is no way to bring a deck back,
     and a sticky deck deletion keeps the cascade to its words associative.
   - **Card:** the FSRS state comes from the version with the greater `lastReviewAt` (never reviewed counts as −∞),
     then `reps`, `lapses`, canonical JSON of the scheduling fields. `updatedAt` is the max of both versions.
     `deletedAt` is not merged: it is derived in phase 2. When a card was reviewed on both devices, its FSRS state
     follows the latest review only; the other device's logs are kept, so history and counts stay right.
     Replaying the logs through the scheduler was rejected for now: different per-device parameters (M4b settings)
     or ts-fsrs versions would give a state neither device saw, fuzz would move cards without conflicts, cards
     without logs have no starting point, and the async scheduler cannot run inside the IndexedDB transaction.
2. **Normalize** (a function of the joined data):
   - A word whose deck is deleted is deleted too (cascade).
   - **Duplicate words** (same `deckId` + `hanzi`, different ids — the same word added on both devices): the member
     with the greatest (`updatedAt`, id) wins; the others are deleted. A loser's own edits are lost; the review logs
     of its cards are kept.
     **Known limitation:** the rule ignores review progress, so a newer copy that was never reviewed (e.g. the same
     CSV imported on both devices) makes the studied copy and its progress inactive, and a newer _deleted_ copy hides
     an active word on both devices. The preview lists both cases and asks for an extra confirmation; importing a
     CSV on one device only avoids them.
     **Why not choose by progress (yet):** a loser is stored with `deletedAt = updatedAt`, the same field a user
     deletion uses. With (`updatedAt`, id) a loser can never win again, so that is harmless. With a progress-based
     order it can (it gets reviewed on a device that has not seen the merge) and then carries a deletion the user
     never made, which breaks associativity. Minimal counterexample (found by the property tests; w1 and w2 are
     the same deck + hanzi): A = w1 with a review at t=2; B = w1 without cards; C = w2 with a review at t=1.
     (A·B)·C keeps w1. In A·(B·C), B·C makes w1 the loser (stored deleted, same `updatedAt`), that version beats
     A's active w1 on the tie, w1 then wins the group by its review but is deleted, so the word disappears. The
     fix — storing the merge-derived deactivation in its own field (`supersededBy`) that the join ignores — needs
     backup format v2 (ROADMAP).
   - **Card activity is derived:** a card is active iff its word is active and it is the winner among the cards of
     the same word and kind (greatest FSRS order, then id). Duplicate cards appear when both devices generated the
     production card of a word on their own.
   - Rows deleted by phase 2 get `deletedAt = updatedAt` and keep their `updatedAt`, so a later merge derives the
     same value. Known limit: a word whose `hanzi` is edited can leave its duplicate group (no UI edits hanzi yet).

- **Inactive duplicate cards keep their logs.** Anything that aggregates logs must group them by the card's word
  and kind, not by `cardId`, looking up cards including inactive ones (`cardGroupKey` in `domain/card.ts`): the new
  card count of the day, the sibling rule, the session summary and future statistics (e.g. weak words).
- Before writing, the backup goes through the same read limits, migrations and validation as Restore.
- **Preview** (writes nothing): per table what is added, updated, restored, deleted or unchanged; new review logs; words deleted by a deck cascade; duplicate words and cards found; cards that become
  inactive; cards reviewed on both devices since they last synced (each side has logs of the card the other lacks),
  whose older state is replaced by the latest review; words that would disappear because of a duplicate — studied
  words a newer copy deactivates, and active words a newer deleted copy hides (count and up to 10 hanzi; merging
  then needs an extra confirmation); and a warning when any row has `updatedAt` more than 24 h ahead of this
  device's clock (it would win every later merge).
- **Apply:** one transaction. It recomputes the merge from the current data, saves a **pre-merge snapshot** of all
  data in `meta` (`preMerge`), writes only the changed rows, rebuilds `characters`, clears the review session and
  generates missing cards. `meta` itself is not merged. If the snapshot does not fit (storage quota), nothing is
  applied and the user is told. A merge that changes nothing (e.g. the same file twice) writes nothing at all: the
  snapshot of the earlier merge and the review session stay.
- The merge receives what the user accepted in the preview (ids of the words it makes inactive or hides). If the
  recomputed merge would hide any other word (the data changed in between, e.g. in another tab), it fails with
  `unconfirmed-hiding` and writes nothing.
- The snapshot must pass the same `validateBackup` as any backup, or undo could not restore it. If the device data
  fails it (e.g. damage left by an older bug), the preview says "Undo merge" will not be available and merging needs
  a second, explicit confirmation; such a merge drops any older snapshot.
- **Undo merge** replaces all data with the snapshot. It is offered only while the snapshot exists, and first says
  what would be lost: everything changed on this device since the merge — reviews, words, cards and decks added or
  changed — found by comparing the current data with a fingerprint of the data right after the merge (`updatedAt`
  per id, ids of review logs), not by dates, so reviews merged in from a device whose clock runs ahead do not count.
  Only the latest snapshot is kept; it can be saved as a file or discarded ("Discard undo copy") to free its
  storage. It does not expire on its own. The snapshot lives in the app storage, so if iOS evicts it, it
  is gone too — the merged file and exported backups still exist outside the app.

### Cloud sync

Optional sync through Supabase, so the laptop, the desktop and the iPhone keep the same data without exporting files.
It automates "Merge backup": the device stays the source of truth and works offline; the server only keeps a copy.

- **Server:** one row per user in `sync_snapshots` (`user_id`, `version`, `data` = a backup object, `updated_at`),
  created by `supabase/migrations/`. Row Level Security: a signed-in user reads, creates and replaces only their own
  row; anonymous visitors get nothing; nobody deletes through the API.
- **Round trip** (`features/sync/runSync.ts`): pull the row → merge it into the device data with `mergeBackup` (same
  validation, rules, pre-merge snapshot and "Undo merge" as a file merge) → if merging the device data into the server
  copy would change it, push the device data with `version + 1`, only if the row is still at the version pulled
  (compare-and-swap; the first push inserts version 1). A lost race pulls and merges again (at most 3 rounds, then
  "try again"). Because the merge is idempotent, commutative and associative, every device ends with the same data
  whatever order they sync in. `lastSyncAt` (device-local `meta`) is set only after a complete round trip.
- **Words that a merge would hide** (a more recent duplicate elsewhere): sync stops and lists them; the user syncs
  again accepting them, as in the Merge preview.
- **Account:** email + password (`signInWithPassword`), one account created by the owner in the Supabase dashboard;
  public sign-ups disabled. Password sign-in instead of magic links because a link opens in Safari, whose storage is
  separate from the Home Screen app. The session lives in the app's `localStorage`; "Sign out" is per device.
- **Configuration:** `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` at build time, from the committed `.env.production` (public values: they ship in the bundle anyway). Without them there is no Sync button and the app behaves as before. The secret / `service_role` key is never used by the app.
- **Not synced:** settings and other device-local `meta` (as with backups).
- **Automatic sync** (`features/sync/autoSync.ts`), when the device is signed in: on app start, when it comes back
  from the background (at most every 5 minutes), and when home is shown again after a review or the Sync screen. It
  runs only on the home screen, after the last rating is saved, never two at once. The compact Sync button on home shows
  "Synced HH:MM", "Offline" or "Needs attention" (amber) (signed out again, damaged server
  copy, or words the merge would hide: never hidden without the user's confirmation on the Sync screen). A lost race
  with another device is silent (the next trigger catches up). Home reloads when a sync changed the data.
- **Size:** the whole data set travels on each push (simple and reuses the tested merge); fine for personal use.
  Row-level incremental sync is a possible later step.

### Exam exercises

Practice for the class exams, in the format of the mid-term (the composition is left out). A fixed bank written from
the course (发展汉语 lessons 1–9, the teacher's notes and the homework) lives in `src/domain/exercises/bank.ts`, grouped
by lesson; the learner picks a lesson (or all) and one of four types, then a short round with feedback per item:

- **连线** match words with their pinyin (boards of 6, never two words with the same pinyin on one board).
- **选词填空** fill the gaps from a word bank, each word used once.
- **连词成句** tap the words in order to build the sentence; listed alternative orders also count.
- **完成对话** type the missing part of a dialogue using the given word. An answer outside the accepted list is shown
  next to the model answer and the learner judges it (a short list cannot hold every correct sentence).

Sentences show pinyin above the hanzi (toggle), generated by pinyin-pro and corrected with the bank's own spelling of
neutral tones and erhua. Nothing is stored: no cards, no review logs, no change to the backup format.

## 6. Dictionary _(future version)_

- `scripts/build-cedict.ts` downloads CC-CEDICT, parses it and writes JSON shards to `public/data/cedict/` keyed by first character (bucketed).
- Shards are fetched lazily and cached by the service worker (no full precache).

## 7. Licensing

| Asset                                                     | License                          | Obligations                                  |
| --------------------------------------------------------- | -------------------------------- | -------------------------------------------- |
| App code                                                  | MIT                              | —                                            |
| CC-CEDICT (and derived shards)                            | CC BY-SA (3.0 per official site) | Attribution; derived data under same license |
| Hanzi Writer library                                      | MIT                              | Notice                                       |
| Hanzi Writer stroke data (Make Me a Hanzi / Arphic fonts) | Arphic Public License            | Ship unmodified with `ARPHICPL.TXT`          |

All data licenses live in `public/data/LICENSES/` and are linked from the About page.

## 8. iOS PWA constraints

- Home Screen app storage is separate from Safari tab storage → onboarding tells the user to import inside the installed app.
- No guaranteed persistence: call `navigator.storage.persist()` (best effort) and keep backup prominent.
- Web Push only for installed apps on iOS ≥ 16.4; not used in MVP.
- Known iOS 26 IndexedDB issue in PWAs using push — another reason to avoid push for now.

## 9. Non-functional

- Works fully offline after first load (in the future version: except first fetch of a dictionary shard / stroke data).
- Review screen usable one-handed on iPhone; touch targets ≥ 44 px.
- Domain and db layers ≥ 80% test coverage.
