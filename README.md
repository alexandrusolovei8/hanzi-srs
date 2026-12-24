# Hanzi SRS

An offline-first web app (PWA) for learning Mandarin vocabulary — hanzi, pinyin and meaning — with
FSRS-7 spaced repetition, handwriting and stroke order. It runs in the browser, installs on an
iPhone Home Screen and keeps its data on the device. No account or server is needed; cloud sync
between devices is optional.

**Live app:** <https://alexandrusolovei8.github.io/hanzi-srs/> ·
**User guide:** [English](docs/USER_GUIDE.md) · [Español](docs/GUIA_DE_USO.es.md)

**Try it in one tap:** open the app and choose **Load HSK1 Demo Deck (20 words)**.

## What it is and who it is for

An app to study Mandarin vocabulary on the phone, every day, without depending on a service. It is
also a portfolio project: a small but complete product with a clean architecture, a real test
suite and an AI-assisted workflow with Claude Code.

It suits a learner who has their own word lists and wants to review them with a modern scheduler.
It has no dictionary; apart from the 20-word demo deck, you bring the words.

## Features

### Study

- **Review with FSRS** — `ts-fsrs` 6 (FSRS-7) schedules every card. Each of Again / Hard / Good /
  Easy shows when the card would come back. A session progress bar, a 5-second **Undo**, and a
  seal stamp when you finish. On a computer: `Space` or `Enter` to reveal, `1`–`4` to rate, `Z` to
  undo.
- **Two card kinds** — _recognition_ (see the hanzi, recall pinyin and meaning) and _writing_
  (see pinyin and meaning, write the hanzi with a finger on a canvas, then rate yourself).
- **Stroke order** — animated per character with Hanzi Writer, with the stroke data self-hosted so
  it works offline.
- **Audio** — "Listen" reads the word with the device's Mandarin voice (Web Speech API).
- **Free practice** — random batches outside the schedule; nothing is saved.
- **Exam exercises** — matching, fill in the blank, word order and dialogue completion, from a
  fixed bank written for a Mandarin course.

### Your words

- **HSK1 demo deck** — 20 words in one tap, from the home, import or settings screen.
- **CSV import** — `hanzi`, `pinyin`, `meaning`, `tags` (only `hanzi` is required). A preview shows
  every row as New / Restore / Duplicate / Changed / Error before anything is saved. Missing pinyin
  is generated with pinyin-pro; written pinyin is checked and never overwritten silently.
  Format: [`docs/import-format.md`](docs/import-format.md).
- **Words & decks** — browse and search by deck (pinyin search ignores tone marks), edit or delete
  words, delete decks.
- **Topics** — review and practise all decks or any selection of them.

### Progress and data

- **Statistics** — current and best streak, retention over 30 days, a 12-week activity heatmap, a
  7-day forecast and your weak words.
- **Backups** — one JSON file, with a reminder after 7 days. **Restore** replaces the data;
  **Merge** combines two devices without a server and can be undone.
- **Cloud sync** (optional) — your own Supabase project, email and password, row level security.
  It syncs on start, on return to the app and after a review.
  Setup: [`docs/sync-setup.md`](docs/sync-setup.md).
- **Settings** — desired retention, daily limits, day cutoff hour, and Light / Dark / System theme.

### For developers

- **Deck MCP server** (`mcp/`) — a local [MCP](https://modelcontextprotocol.io) server for Claude
  Code that reads exported backups (`list_decks`, `due_summary`, `weak_words`) and writes CSV files
  the app can import (`propose_words`). It never talks to the app directly: see
  [`docs/mcp.md`](docs/mcp.md) and its threat model in [`docs/mcp-security.md`](docs/mcp-security.md).

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser / installed PWA"]
    UI["features/*<br/>React screens"]
    Domain["domain/<br/>pure TypeScript:<br/>FSRS port, queue, merge,<br/>settings, stats"]
    DB["db/<br/>Dexie repositories,<br/>schema migrations, backup"]
    Imp["importers/<br/>CSV parser, preview"]
    Plat["platform/<br/>clock, UUID, share, speech,<br/>theme, Supabase adapter"]
    IDB[("IndexedDB")]
    SW["Service worker<br/>(app shell, stroke data)"]
  end
  subgraph Libs["Adapters to libraries"]
    FSRS["ts-fsrs"]
    PP["pinyin-pro"]
    HW["hanzi-writer"]
  end
  Cloud[("Supabase<br/>(optional sync)")]
  subgraph Node["Node (developer machine)"]
    MCP["mcp/<br/>deck MCP server"]
    Files[("data folder:<br/>backups/*.json<br/>outbox/*.csv")]
  end

  UI --> Domain
  UI -- "calls, reloads after writes" --> DB
  UI --> Imp
  UI --> Plat
  DB --> Domain
  DB --> IDB
  Imp --> Domain
  Domain -. "Scheduler port" .-> FSRS
  Imp -. "PinyinTool port" .-> PP
  UI --> HW
  Plat -. "SyncRemote port" .-> Cloud
  MCP -- "reuses pure code" --> Domain
  MCP --> Files
  UI -- "Export backup /<br/>Import CSV (by hand)" --- Files
```

| Folder           | Responsibility                                                                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/domain/`    | Pure TypeScript: entities, FSRS wrapper, due queue, writing-card rules, merge, settings, statistics, exercise bank. No React, no Dexie, no `Date.now()`. |
| `src/db/`        | The only module that touches IndexedDB: Dexie schema with append-only versions, repositories returning `Result`, backup export/validate/migrate/merge.   |
| `src/importers/` | Untrusted input: strict UTF-8 decoding, own RFC 4180 CSV parser, size/row limits, preview. Each importer implements one interface (only CSV today).      |
| `src/platform/`  | Clock, UUIDs, share sheet / download, persistent storage, speech, theme and the Supabase adapter, behind injectable functions.                           |
| `src/features/`  | One folder per screen or shared piece (home, review, practice, exercises, words, stats, import, sync…). Screens receive repositories and clock as props. |
| `mcp/`           | Node-only MCP server. Reuses pure code from `src/` and is never part of the PWA bundle (enforced by ESLint).                                             |

There is no router library and no global store: `App.tsx` switches screens with a state value kept
in the browser history (so back and swipe-back work), an error boundary wraps each screen, and
screens reload from the repositories after writing. Heavy screens are lazy-loaded chunks. Product
spec: [`SPEC.md`](SPEC.md); milestones and decisions: [`ROADMAP.md`](ROADMAP.md).

## Design decisions and trade-offs

**Offline-first, no backend required.** All data lives in IndexedDB; GitHub Pages serves static files and a
service worker precaches the app shell. _Gains:_ zero running cost, no accounts, privacy, and the app shell
loads without a connection. _Costs:_ the browser owns the data — iOS can evict it, and an installed Home Screen app
has storage separate from Safari — so backups are the user's responsibility. The app keeps
a "Last backup" reminder on the home screen's **Backup** button (which opens export, restore
and merge) and asks for persistent storage
(best effort).

**A sync-ready data model.** Every entity has a UUID, `createdAt`, `updatedAt` and a soft-delete
`deletedAt`; review logs are append-only and carry a snapshot of the card before the review.
_Gains:_ merging data from two devices is a well-defined operation, and adding real sync later
needs no painful migration. _Costs:_ deleted rows are kept, and every query must hide them (done
in the repositories).

**Merge without a server.** Two devices sync by exporting a backup on each one and merging it on
the other. The merge is a pure function: join by id with a total order (most recent change wins,
decks remove-wins, review logs are a union), then normalization (cascade deletes, one active copy
per duplicated word). Property tests with fast-check check that it is **idempotent, commutative and
associative** — so the order of merges does not matter — and they found two real bugs during
development. The optional cloud sync reuses the same merge: pull, merge, push with a
compare-and-swap on a version number. _Costs:_ the duplicate rule picks the most recently changed
copy, not the most studied one (details and a counterexample in SPEC §5 "Merge").

**Ports and adapters.** The domain declares what it needs — a `Clock`, an `IdGenerator`, a
`Scheduler`, a `PinyinTool` — and `platform/` or a thin adapter supplies the real one. _Gains:_
deterministic tests (fake clock, fake IDs), ts-fsrs and pinyin-pro stay replaceable and are loaded
lazily, and the MCP server reuses the domain in Node. _Costs:_ more small interfaces and wiring
(`src/services.ts` is the composition root).

**Results instead of exceptions** for parsers and repositories, so every user-facing error has a
specific message ("The file is not UTF-8 text…") instead of a generic failure.

**Self-assessed writing instead of stroke recognition.** Writing cards are rated by the learner;
Hanzi Writer only shows the stroke order. _Gains:_ works for any character, and handwriting is
never judged wrongly by a recogniser. _Costs:_ no automatic feedback on your strokes.

## Running it

Requirements: Node 24 (see `.nvmrc`; `engines` requires ≥ 24) and npm.

```sh
npm ci                 # install exact versions from the lockfile
npm run dev            # development server
npm run build          # type-check + production build into dist/
npm run preview        # serve the build at http://localhost:4173/hanzi-srs/
```

Test PWA and offline behaviour with `npm run preview` (or the deployed site), not with `dev`.

### Tests and quality checks

```sh
npm test               # Vitest: domain, db (fake-indexeddb), importers, screens, MCP server
npm run test:coverage  # tests + coverage gate (≥ 80 % on domain, db, importers and mcp)
npm run lint           # ESLint, zero warnings allowed
npm run format:check   # Prettier
npm run typecheck      # tsc -b
```

The suite has over 1,200 tests, including property tests for the merge and a smoke test that starts
the MCP server as a process and talks to it over stdio. CI (`.github/workflows/ci.yml`) runs
`npm ci → lint → format:check → test:coverage → build` on every push and pull request, and deploys
`dist/` to GitHub Pages from `main`. Actions are pinned to commit SHAs; dependencies to exact
versions.

## Known limitations

- **iOS may delete local data.** iOS may evict the storage of web apps (for example when the device
  runs low on space). Export regularly, or set up sync.
- The Home Screen app and a Safari tab have **separate storage**.
- **Settings, theme and the selected topic are per device** and are not part of backups or merges.
- If the system closes the app during the 5-second undo window, that last rating can be lost.
- Meanings come from your CSV or your edits (no dictionary). The pinyin check can warn about some
  correct neutral tones (e.g. 朋友 `péngyou`).
- Audio depends on the Mandarin voices installed on the device.
- Writing is self-assessed; the app does not check strokes.
- English interface only.
- Several behaviours on a real iPhone are still on the manual checklist in
  [`ROADMAP.md`](ROADMAP.md); there are no end-to-end browser tests yet.

## Roadmap

Planned, **not implemented**:

- **CC-CEDICT dictionary** — fill in missing meanings, attribution page (CC BY-SA data).
- Writing cards checked stroke by stroke with Hanzi Writer.
- End-to-end tests with Playwright (WebKit, iPhone viewport).
- **Automatic PR review with Claude** — `anthropics/claude-code-action` in GitHub Actions.

## How Claude Code was used

This project is also my way of learning Claude Code. Every commit in the history is co-authored by
Claude Code, in sessions I directed; the repository keeps the setup that made that workable.

- **`CLAUDE.md`** — the project memory every session reads: architecture rules (what may import
  what, no `Date.now()` in the domain), conventions, dependency pins, licensing rules and iOS
  gotchas.
- **Planning before code** — [`SPEC.md`](SPEC.md) and [`ROADMAP.md`](ROADMAP.md) were written and
  kept up to date with Claude. Product decisions are recorded with dates (e.g. self-assessment
  instead of stroke checking, the merge rules, persistent undo considered and rejected). For the
  settings milestone the spec section was written before the tests.
- **Hooks** (`.claude/settings.json`, `.claude/hooks/`) — after every edit, Prettier and
  `eslint --fix` run on the file and remaining errors are sent back to Claude; when Claude stops,
  `tsc -b` and the related tests run and block the turn once if they fail. Quality checks do not
  depend on Claude remembering them.
- **Skill `vet-dependency`** (`.claude/skills/`) — a read-only report (licence, maintenance,
  release age, dependency tree, advisories) before adding any package. The roadmap records its use
  for fast-check, and the same checks (release age, advisories) are why
  `@modelcontextprotocol/client` is deliberately not installed yet.
- **Subagent `test-writer`** (`.claude/agents/`) — writes Vitest tests from `SPEC.md` only, in a
  separate context; a PreToolUse hook lets it write only `*.test.ts(x)` files and run only Vitest.
  The settings tests were written by it first and failed before the implementation existed.
- **Code reviews** — `/code-review` on the larger branches (writing, merge, review screen). Each
  finding was treated as a hypothesis: reproduced with a failing test first, then fixed. Findings
  not fixed are listed as deferred in the roadmap.

## Licence

Code: [MIT](LICENSE). Third-party packages and their licences: [`THIRD_PARTY.md`](THIRD_PARTY.md).
Maintenance notes (Spanish): [`MAINTENANCE.md`](MAINTENANCE.md).
