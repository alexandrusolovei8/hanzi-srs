# Hanzi SRS

An offline-first web app (PWA) for learning Mandarin vocabulary — hanzi, pinyin and meaning — with
FSRS spaced repetition and handwriting practice. It runs in the browser, installs on an iPhone Home
Screen, keeps all data on the device and needs no account or server.

**Live app:** <https://alexandrusolovei8.github.io/hanzi-srs/> ·
**User guide:** [English](docs/USER_GUIDE.md) · [Español](docs/GUIA_DE_USO.es.md)

<!-- SCREENSHOT: home screen (topic selector, due counts, backup panel) -->
<!-- SCREENSHOT: review card, answer shown, Again / Hard / Good / Easy -->
<!-- SCREENSHOT: writing card with a drawing and the revealed hanzi -->
<!-- SCREENSHOT: import preview with statuses and pinyin warnings -->
<!-- GIF: a short review session on iPhone -->

## What it is and who it is for

I built it for my own Mandarin classes: each lesson comes with a vocabulary list, and I wanted to
turn those lists into flashcards I can review on my phone, every day, without depending on a
service. It is also a portfolio project: a small but complete product with a clean architecture, a
real test suite and an AI-assisted workflow with Claude Code.

It suits a learner who already has word lists (from a course, a textbook or their own notes) and
wants to review them with a modern scheduler. It does not include a dictionary or ready-made decks.

## Features

Everything below is implemented, tested and deployed.

- **CSV import** — UTF-8 CSV with a header (`hanzi`, `pinyin`, `meaning`, `tags`; only `hanzi` is
  required). Comma, semicolon or tab detected automatically; Excel's BOM accepted. A preview shows
  every row as New / Restore / Duplicate / Changed / Error before anything is saved. Missing pinyin
  is generated with pinyin-pro; written pinyin is checked against it and never overwritten silently.
  Re-importing a file creates no duplicates. Format: [`docs/import-format.md`](docs/import-format.md).
- **Review with FSRS** — `ts-fsrs` 6 (FSRS-7) schedules every card. Rate Again / Hard / Good / Easy;
  every rating appends a review log. Study days start at a configurable local hour. Home shows
  what is due and what was reviewed today.
- **Two card kinds** — _recognition_ (see the hanzi, recall pinyin and meaning) and _writing_
  (see pinyin and meaning, write the hanzi with a finger on a canvas). Writing cards exist for words of
  up to 4 characters that have a meaning, and appear only after the word has been seen in
  recognition.
- **Writing with self-assessment** — an own canvas (Pointer Events, no library) with a tiánzìgé
  guide, "Undo stroke" and "Clear". "Show answer" reveals the hanzi above your drawing; you rate
  yourself. Drawings are never stored.
- **Free practice** — random batches of 20 cards from the current topic, in recognition or writing
  mode, outside the schedule: nothing is saved.
- **Topics** — choose one deck or all decks on the home screen; review and practice follow it.
- **Settings** — desired retention, new cards per day, maximum reviews per day and day cutoff hour,
  stored on the device.
- **Undo** — after each rating, a 5-second "Undo" window; the rating is saved when it closes.
- **Backups** — export everything to one JSON file, with a "Last backup" reminder after 7 days.
  **Restore** replaces all data on the device after an explicit confirmation.
- **Merge** — combine a backup with the data on the device: the most recent change wins and every
  review is kept. Merging in both directions brings two devices to the same data, without a server.
  The preview lists what will change; the merge can be undone.
- **Deck MCP server** (`mcp/`, for developers) — a local [MCP](https://modelcontextprotocol.io)
  server for Claude Code that reads exported backups (`list_decks`, `due_summary`, `weak_words`) and
  writes CSV files the app can import (`propose_words`). It never talks to the app directly: see
  [`docs/mcp.md`](docs/mcp.md) and its threat model in [`docs/mcp-security.md`](docs/mcp-security.md).

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser / installed PWA"]
    UI["features/*<br/>React screens"]
    Domain["domain/<br/>pure TypeScript:<br/>FSRS port, queue, merge,<br/>settings, stats"]
    DB["db/<br/>Dexie repositories,<br/>schema migrations, backup"]
    Imp["importers/<br/>CSV parser, preview"]
    Plat["platform/<br/>clock, UUID, share,<br/>storage.persist()"]
    IDB[("IndexedDB")]
    SW["Service worker<br/>(app-shell precache)"]
  end
  subgraph Libs["Adapters to libraries"]
    FSRS["ts-fsrs"]
    PP["pinyin-pro"]
  end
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
  MCP -- "reuses pure code" --> Domain
  MCP --> Files
  UI -- "Export backup /<br/>Import CSV (by hand)" --- Files
```

| Folder           | Responsibility                                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/domain/`    | Pure TypeScript: entities, FSRS wrapper, due queue, writing-card rules, merge, settings validation, statistics. No React, no Dexie, no `Date.now()`.   |
| `src/db/`        | The only module that touches IndexedDB: Dexie schema with append-only versions, repositories returning `Result`, backup export/validate/migrate/merge. |
| `src/importers/` | Untrusted input: strict UTF-8 decoding, own RFC 4180 CSV parser, size/row limits, preview. Each importer implements one interface (only CSV today).    |
| `src/platform/`  | The real clock, UUIDs, share sheet / download and `navigator.storage.persist()`, behind injectable functions.                                          |
| `src/features/`  | One folder per screen (home, import, review, practice, writing, settings, backup). Screens receive repositories, clock and time zone as props.         |
| `mcp/`           | Node-only MCP server. Reuses pure code from `src/` and is never part of the PWA bundle (enforced by ESLint).                                           |

There is no router and no global store: `App.tsx` switches screens with a state value, and each
screen reloads from the repositories after writing. Heavy screens (import with pinyin-pro, review,
practice, restore, merge, settings) are lazy-loaded chunks. Product spec: [`SPEC.md`](SPEC.md);
milestones and decisions: [`ROADMAP.md`](ROADMAP.md).

## Design decisions and trade-offs

**Offline-first, no backend.** All data lives in IndexedDB; GitHub Pages serves static files and a
service worker precaches the app shell. _Gains:_ zero running cost, no accounts, privacy, and the app shell
loads without a connection. _Costs:_ the browser owns the data — iOS can evict it, and an installed Home Screen app
has storage separate from Safari — so backups are the user's responsibility. The app keeps the
export button and a "Last backup" reminder on the home screen and asks for persistent storage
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
development. _Costs:_ it is manual (two exports, two merges), and the duplicate rule picks the most
recently changed copy, not the most studied one; the preview warns and asks for an extra
confirmation in that case (details and a counterexample in SPEC §5 "Merge").

**Ports and adapters.** The domain declares what it needs — a `Clock`, an `IdGenerator`, a
`Scheduler`, a `PinyinTool` — and `platform/` or a thin adapter supplies the real one. _Gains:_
deterministic tests (fake clock, fake IDs), ts-fsrs and pinyin-pro stay replaceable and are loaded
lazily, and the MCP server reuses the domain in Node. _Costs:_ more small interfaces and wiring
(`src/services.ts` is the composition root).

**Results instead of exceptions** for parsers and repositories, so every user-facing error has a
specific message ("The file is not UTF-8 text…") instead of a generic failure.

**Self-assessed writing instead of stroke recognition.** Writing cards are rated by the learner, not
checked against stroke data. _Gains:_ no extra data files or licence obligations, works for any
character. _Costs:_ no automatic feedback on stroke order (planned, see Roadmap).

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

The suite has over 900 tests, including property tests for the merge and a smoke test that starts
the MCP server as a process and talks to it over stdio. CI (`.github/workflows/ci.yml`) runs
`npm ci → lint → format:check → test:coverage → build` on every push and pull request, and deploys
`dist/` to GitHub Pages from `main`. Actions are pinned to commit SHAs; dependencies to exact
versions.

## Known limitations

- **iOS may delete local data.** iOS may evict the storage of web apps (for example when the device runs low on space). Only a backup file brings the data back — export regularly.
- The Home Screen app and a Safari tab have **separate storage**: words imported in one do not
  appear in the other.
- **Settings and the selected topic are per device** and are not part of backups or merges.
- If the system closes the app during the 5-second undo window, that last rating can be lost.
- No screen to edit or delete words or decks yet; change a word by re-importing it ("Update the
  changed words" in the import preview).
- Meanings come only from your CSV (no dictionary yet). The pinyin check can warn about some
  correct neutral tones (e.g. 朋友 `péngyou`).
- Writing is self-assessed; the app does not check strokes.
- English interface only.
- Several behaviours on a real iPhone (file picker, share sheet, Apple Pencil, storage-full
  messages) are still on the manual checklist in [`ROADMAP.md`](ROADMAP.md); there are no
  end-to-end browser tests yet.

## Roadmap

Planned, **not implemented**:

- **CC-CEDICT dictionary** — fill in missing meanings, better neutral-tone reference, attribution
  page (CC BY-SA data).
- **Study streak** — consecutive study days on the home screen.
- **Audio** — text-to-speech pronunciation.
- **Automatic sync** between devices (today: manual export + merge).
- **Automatic PR review with Claude** — `anthropics/claude-code-action` in GitHub Actions.
- Stroke-order practice and stroke-checked writing cards (Hanzi Writer), light/dark theme
  switch, a word editing screen, end-to-end tests with Playwright (WebKit, iPhone viewport).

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

**What I reviewed myself.**
<!-- TODO(author): replace this paragraph with an honest account of what you read and checked
yourself (e.g. specs and decisions, which modules you read line by line, the manual tests you
did on the iPhone) and what you accepted on the basis of tests and reviews alone. -->

## Licence

Code: [MIT](LICENSE). Third-party packages and their licences: [`THIRD_PARTY.md`](THIRD_PARTY.md).
Maintenance notes (Spanish): [`MAINTENANCE.md`](MAINTENANCE.md).
