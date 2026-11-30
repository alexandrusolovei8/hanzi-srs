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
| Free practice | Practice outside the schedule, no consequences (no FSRS, no ReviewLog). Stroke-order checking (Hanzi Writer): future version.              |
| Topic         | A topic is a deck. Home selects all decks or one; review and free practice follow it.                                                      |
| Backup        | Export/import full JSON backup with `schemaVersion`. Periodic reminder. Import can merge with existing data.                               |
| Stats         | Due today, reviewed today, streak (days).                                                                                                  |
| Theme         | Light / dark.                                                                                                                              |

Future version: CC-CEDICT dictionary (§6) and Hanzi Writer (stroke-checked production cards and stroke-order practice).

Out of scope (later phases): TTS audio, tone drills, photo → words, cross-device sync, AI tutor agent, push notifications.

## 4. Stack

React 19 · TypeScript (strict) · Vite · vite-plugin-pwa · Dexie 4 · ts-fsrs · pinyin-pro · Tailwind CSS · Vitest + fake-indexeddb + Testing Library · Playwright (WebKit, from M5).
Exact versions pinned in M0 (`npm view <pkg> version`). hanzi-writer arrives with the future version.

Not used (decided in M4a, revisit if needed): **dexie-react-hooks** — screens reload from the repositories after each write
(the review session lives in the database, so `review.load()` after every rating is enough); **react-router** — four screens
switched by a state value in `App`, and GitHub Pages has no SPA fallback for deep links anyway.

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
                    scheduledDays, learningStep },   // pre-review snapshot (enables undo)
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

**Topic.** Device-local selection in `meta` (`topic: { deckId }`, absent = all decks), not in backups. A deck that no longer
exists reads as "all decks" and the selection is forgotten. The queue is limited to the topic's words; the new-card limit
stays global across topics.

**Free practice.** First choose a mode: Recognition (every recognition card of the topic, New included) or Writing (production
cards that pass the same eligibility as the queue, without the sibling rule). Random batches of 20, read in one read-only
transaction; the session lives in memory only. "Again" sends the card to the end of the batch; "Finish" is always available.

**FSRS alignment** (installed `ts-fsrs` 6.0.0; its resolved public types were diffed against 6.0.1 and are identical, 2026-11-28): field names follow ts-fsrs v6
(`dueAt`, `lastReviewAt`, `scheduledDays`, `learningStep`, `stabilityFast`); model is **FSRS-7**
(`DefaultScheduler` default). v5's `elapsed_days` no longer exists — derive it from timestamps.
`state`: New 0 · Learning 1 · Review 2 · Relearning 3. `rating` is a Grade: Again 1 · Hard 2 · Good 3 · Easy 4
(ts-fsrs `Manual` 0 is not used). Dates are stored as epoch ms; the M4 adapter converts to/from `Date`.
`scheduleStatus` is not stored (derived from `state`).
Scheduler: `src/domain/scheduler.ts` is the port; `src/domain/fsrs/tsFsrsScheduler.ts` is the only module that
imports ts-fsrs (lazy chunk). Desired retention 0.90, fuzz on, learning steps 1m/10m with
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
- **Merge** (combining a backup with existing data by `id`/`updatedAt`) is planned after M5 (ROADMAP "Merge import").
- `Character` rows are not exported; they are derived from Words and rebuilt after import.
- **Export** (home screen): file `hanzi-srs-backup-YYYY-MM-DD.json` sent to the share sheet (`navigator.share` when `canShare`
  accepts files) or downloaded otherwise. `lastExportAt` is stored in the device-local `meta` table only when the file left the
  app (not on a cancelled share). Home shows "Last backup: N days ago" and warns after 7 days or if there was none.
- **Restore** (screen behind the backup panel): file read with a 50 MB limit and strict UTF-8 → same migrate + validate as
  import → preview of the backup and of the data it deletes → explicit checkbox → one-transaction import.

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
