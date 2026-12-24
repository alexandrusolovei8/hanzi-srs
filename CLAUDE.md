# CLAUDE.md

Offline-first PWA for learning Mandarin (hanzi + pinyin) with FSRS spaced repetition and stroke-order practice. Target: iPhone Safari (installed to Home Screen) + desktop browsers. See `SPEC.md` (product/data model) and `ROADMAP.md` (milestones).

## Language rules

- Code, identifiers, comments, commits, PRs and technical docs: **English**.
- Conversation with the user: **Spanish**.
- UI strings: English. Word meanings are user-editable (CC-CEDICT fills English by default).

## Commands

Standard scripts are in `package.json`. Non-obvious ones:

- `npm run preview` — serve the production build at `http://localhost:4173/hanzi-srs/` (test PWA/offline here, not in dev)
- `npm run test:coverage` — tests + coverage gate (≥80% lines/branches/functions/statements on `src/domain` and `src/db`)
- `npm run generate-pwa-assets` — regenerate icons in `public/` from `public/icon.svg` (commit the output)

CI (`.github/workflows/ci.yml`) runs `npm ci` → lint → format:check → test:coverage → build, then deploys `dist/` on push to `main`. Run the same sequence locally before committing.

## Claude Code hooks (`.claude/settings.json`, scripts in `.claude/hooks/`)

- **PostToolUse (Edit|Write):** Prettier + `eslint --fix` on the edited file; remaining lint errors are reported back (exit 2) and must be fixed.
- **Stop:** `tsc -b` + `vitest related` on uncommitted code (full suite if config changed). Blocks once on failure; on the automatic retry it only warns (`stop_hook_active`). Skips when nothing changed since the last green run.
- Hooks are Node scripts run without a shell (Windows/Linux parity). Add imports before their first use in a file, or the per-edit lint will flag the intermediate state.

## Dependencies

- Exact versions only (`.npmrc` has `save-exact` + `engine-strict`). Resolve versions with `npm view`, check `peerDependencies`/`engines` before bumping.
- Known pins: `typescript` 6.0.x (typescript-eslint requires `<6.1`); `jsdom` 29.x (30+ needs Node ≥24.15).
- GitHub Actions are pinned to commit SHAs with the tag in a comment.

## Architecture

```
features/* (React UI)  ──repos (reload after writes)──►  db/ (Dexie repositories, migrations, backup)
        │                                     ▲
        └──────────► domain/ (pure TS) ◄──────┘
importers/csv ──► importers/preview (+ enrich/pinyin-pro) ──► db repos.imports.commit
Service worker: precache app shell; runtime-cache dictionary shards + Hanzi Writer stroke data
```

- `src/domain/` — pure TypeScript: types, FSRS scheduling wrapper, card generation, stats. **No React, no Dexie, no `Date.now()`** — inject a `Clock` / `IdGenerator` (`EntityDeps`). Test fakes in `domain/test-utils/` (`fakeDeps`, `makeCard`, `makeReviewLog`).
- `src/platform/` — real implementations of domain ports (`systemClock`, `uuid`, `systemDeps`) and browser APIs behind injectable functions (`share.ts`: share sheet / download; `storage.ts`: `persist()`; `theme.ts`: light/dark choice). The only place allowed to read the wall clock or generate UUIDs.
- `src/db/` — the only module that touches IndexedDB.
  - `schema.ts`: `DB_VERSIONS` is append-only — never edit a shipped version; add a new one (with `upgrade` if rows change) + a migration test.
  - `repositories/`: return `Result<_, RepoError>`, hide soft-deleted rows, wrap multi-table writes in transactions. Word dedupe (deck + hanzi) lives here, restoring soft-deleted words.
  - `backup/`: export / validate / migrate / import. Import replaces all data in one transaction. Changing the backup shape requires bumping `BACKUP_SCHEMA_VERSION` + a `BACKUP_MIGRATIONS` step + tests.
  - Tests: `createTestDb()` gives an isolated fake IndexedDB per test; `setupRepos()` adds repositories + fake clock.
- FSRS fields follow `ts-fsrs` 6.x / FSRS-7 names (see SPEC §5 "FSRS alignment"); dates stay epoch ms.
- `src/importers/` — each importer is an independent module implementing `Importer` and registered in `importers/index.ts` (only `csv` for now). Input is untrusted: strict UTF-8 (`decode.ts`), size/row limits, `Result` errors with user-facing text in `messages.ts`. `preview.ts` is pure; pinyin-pro sits behind the `PinyinTool` port. Format: `docs/import-format.md`; templates in `public/templates/` (tested by `templates.test.ts`). CSV fixtures in `__fixtures__/` keep exact bytes (`-text` in `.gitattributes`, Prettier-ignored).
- `src/features/<name>/` — UI per feature (home, import, review, practice, exercises, writing, backup, settings, licenses, words, stats, demo). Screens take repositories, clock and time zone as props (tests pass `setupRepos()`); `src/services.ts` is the composition root with the real ones. `App.tsx` switches screens with a state value (no router, no `useLiveQuery`: screens reload from repositories after writing) and runs startup work (`generateMissing`, `persist()`). Heavy features are `React.lazy` chunks (import → pinyin-pro, exercises → pinyin-pro, review, practice, restore, merge, settings, licenses, words, stats). `features/writing` (canvas + card face) is shared by review and practice.
- Cloud sync (SPEC §5 "Cloud sync", setup in `docs/sync-setup.md`): `db/backup/sync.ts` (merge the server copy, decide the upload) → `features/sync/runSync.ts` (pull–merge–push with compare-and-swap on `version`, behind the `SyncRemote` port) → `platform/supabaseSync.ts` (supabase-js, lazy chunk). Server schema in `supabase/migrations/` (append-only, like `DB_VERSIONS`). Enabled only when the build has `VITE_SUPABASE_URL` + `VITE_SUPABASE_PUBLISHABLE_KEY` (set in the committed `.env.production`); never the service_role key.
- `src/domain/exercises/` — exam-style exercises (SPEC §5 "Exam exercises"): a fixed bank written from the course (`bank.ts`, compact helpers, one item per line) + pure round/answer logic. `bank.test.ts` checks the vocabulary pinyin against pinyin-pro (neutral tones and erhua allowed) and the bank's own rules; add items there, not in the UI.
- `mcp/` — deck MCP server (Node, stdio; `docs/mcp.md`). Reuses pure code from `src/` and is never in the PWA bundle (ESLint: `src/` cannot import `mcp/` or `node:*`). Only `mcp/files.ts` touches the file system. Every tool input array and string has `.max(n)`, enforced by `mcp/schemas.test.ts` (`docs/mcp-security.md`). Tests use synthetic data in temp folders (`mcp/test-utils/`), never real backups.
- `scripts/` — build-time Node code. `scripts/licenses/` is a Vite plugin that writes `THIRD_PARTY_LICENSES.txt` (licences of every bundled package + `EXTRA_PACKAGES`, the Workbox runtime and Tailwind, which the module graph cannot see); the build fails on a package without a licence.
- `src/ui/` — shared presentational components (`ScreenHeader`). iPhone rules: primary buttons ≥ 56 px at the bottom, `touch-manipulation`, no `hover:` classes (mouse feedback lives once in `index.css`, under `hover: hover`), `aria-live` for state changes.
- Colours: only the tokens in `src/index.css` (no Tailwind palette, no `dark:`). `scripts/design/indexCss.test.ts` checks this, the contrast and that both dark blocks match.

## Conventions

- TypeScript strict; no `any` (use `unknown` + narrowing). Prefer `Result`-style returns over throwing in parsers.
- All entities: UUID `id`, `createdAt`, `updatedAt`, optional `deletedAt` (soft delete). `ReviewLog` is append-only. These keep the model sync-ready — don't break them.
- Timestamps stored as epoch ms (number). Day boundaries computed in `domain/` with the user's timezone.
- Tests live next to code (`*.test.ts`). Every domain/db/importer change ships with tests. Use `fake-indexeddb` for db tests.
- No new runtime dependency without stating why in the PR/commit body.
- Small commits, Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`).

## Data licensing (do not violate)

- CC-CEDICT → CC BY-SA. Derived shards stay BY-SA; keep attribution in `public/data/LICENSES/` and the About page.
- Hanzi Writer stroke data → Arphic Public License. Ship unmodified with `ARPHICPL.TXT`.
- App code → MIT (`LICENSE`). Never mix data files into `src/`.

## iOS PWA gotchas

- Home Screen app storage is **separate** from Safari tab storage.
- Storage may be evicted; always keep backup export reachable and remind the user.
- Test offline/PWA behavior with `npm run preview` or the deployed site, never `dev`.
- No Web Push in MVP.

## Deploy

GitHub Pages via GitHub Actions on push to `main`. Vite `base` is `/hanzi-srs/`.
