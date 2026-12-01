# Deck MCP server

A local [MCP](https://modelcontextprotocol.io) server that lets an MCP client (e.g. Claude Code)
look at your study data and propose new words for the app. It uses a **file bridge**: there is
no backend and no network link to the app.

```
app ── Backup › Export ──► <data>/backups/*.json ──► server (read only)
app ◄── Import (preview) ── <data>/outbox/*.csv  ◄── server (propose_words)
```

The server never changes the app. It only reads backup files you export and writes CSV files you
choose to import. You review each file in the app's import preview before anything is saved.
Security rules: [`mcp-security.md`](mcp-security.md).

## Data folder

Pick a folder for the bridge, e.g. `C:\HanziData` or `~/HanziData`. The server creates two
subfolders if they are missing:

| Folder     | Who writes                              | Who reads                            |
| ---------- | --------------------------------------- | ------------------------------------ |
| `backups/` | you (export from the app, copy it here) | the server: the newest `.json`       |
| `outbox/`  | the server (`propose_words`)            | you (import in the app, then delete) |

The server reads only the **newest** `backups/*.json` (by modification time). It holds at most
50 files in `outbox/`; once that is full, import or delete some files before proposing more.

## Configuration

| Variable          | Required | Meaning                                                                      |
| ----------------- | -------- | ---------------------------------------------------------------------------- |
| `HANZI_DATA_DIR`  | yes      | Absolute path of the data folder.                                            |
| `HANZI_TIME_ZONE` | no       | IANA time zone for study days (default: the system's), e.g. `Europe/Madrid`. |

Study settings (new cards per day, review limit, day cutoff) are kept on each device and are not
part of backups. The server uses the defaults (20 new, 200 reviews, 04:00), and every result says
so.

## Registering it in Claude Code

From the repository folder, run (after `npm ci`; Node 24 runs the TypeScript directly). Use the
absolute path of `mcp/main.ts` (`<repo>`, e.g. `C:/Users/you/hanzi-srs`), so the server starts
whatever folder the client runs in. `<data-dir>` is the absolute path of the data folder:

```sh
claude mcp add --transport stdio --env HANZI_DATA_DIR=<data-dir> hanzi-decks -- node <repo>/mcp/main.ts
```

This uses the default **local** scope. The registration stays in your user settings for this
project, and your data path is never committed to the repository. Check it with
`claude mcp list` or `/mcp` inside Claude Code.

## Tools

| Tool            | Changes files? | What it does                                                                                                            |
| --------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `list_decks`    | no             | Decks with word counts and cards due now.                                                                               |
| `due_summary`   | no             | What the review screen would show now: counts (learning · review · new) and the next cards. Optional `deckId`, `limit`. |
| `weak_words`    | no             | Words with "Again" ratings in the last `days` (default 14) or lapses, weakest first.                                    |
| `propose_words` | creates a CSV  | Writes up to 100 words to `outbox/<deckName>.csv` (`-2`, `-3`… if taken), in the [import format](import-format.md).     |

`propose_words` runs the same preview as the app's importer. It checks the pinyin and looks for
duplicates in the deck (matched by `deckId`, or by name) in the newest backup. It writes only the
rows the import would add, restore or change, and reports each row's status and warnings. With no
backup yet, it still writes the file and says duplicates were not checked.

Then, in the app: **Import** › pick the file › choose the deck › review the preview › import.

## Development

- Code: `mcp/` (Node). It reuses pure code from `src/` (domain, backup validation, importers) and
  is never part of the PWA bundle.
- Tests: `npm test` runs `mcp/**/*.test.ts` with synthetic data in temporary folders.
  `mcp/main.smoke.test.ts` starts the server as a process and talks to it over stdio.
- `@modelcontextprotocol/client` is not installed yet (see ROADMAP). Protocol tests write
  JSON-RPC by hand, using the server package's `InMemoryTransport` and real stdio.
