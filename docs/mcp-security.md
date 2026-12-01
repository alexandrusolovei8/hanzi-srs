# Deck MCP server: security

The deck MCP server (`mcp/`, usage in [`mcp.md`](mcp.md)) lets an MCP client (e.g. Claude Code)
read the app's backups and propose new words as CSV files. It runs locally over stdio and touches
only one data folder. This document has two parts:

- the threat model;
- the rules the code must follow. Each rule has a test that enforces it.

## Threat model

**Assets.** Rows below are ordered by impact.

| Asset                           | Why it matters                                                                                |
| ------------------------------- | --------------------------------------------------------------------------------------------- |
| Files outside the data folder   | The server must not read or write anything else on the machine.                               |
| The user's study data           | Backups hold the whole history. The app must only change through an import the user confirms. |
| The machine (CPU, memory, disk) | A hostile input must not hang the server or fill the disk.                                    |
| The model's context             | Text in results is read by the model and can steer what it does next.                         |

**Trust boundaries and inputs.**

- **Tool arguments.** The model writes them, and text it read elsewhere (a web page, a backup)
  can steer it. They are untrusted: schema-validated, bounded, and never used as paths.
- **Backup files.** The user drops them in `backups/`, but they may be damaged, hand-edited or
  crafted. They are untrusted: they go through the same limits, migrations and validation as
  Restore.
- **Backup text** (hanzi, meanings, deck names). This is user data that ends up in front of the
  model, so it may contain prompt injection ("ignore previous instructions…").
- **CSV files in `outbox/`.** The user may open them in a spreadsheet before importing, which
  makes them a vector for formula injection.
- **The data folder itself.** Another program can change it while the server works, for example
  by putting a link where a folder was.

**Out of scope.**

- A local attacker who already runs code as the same user: they can edit the files directly.
- The MCP client's own permission prompts.
- The app's import, which has its own validation and preview (`docs/import-format.md`).

**Threats and mitigations.**

| Threat                                                       | Mitigation                                                                          | Rule |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ---- |
| Path traversal through an argument (`../`, `C:`, `\\server`) | No argument is a path. Backups are listed, and outbox names come from an allowlist. | 3, 5 |
| Link or junction escaping the folder                         | `lstat` refuses links; `realpath` must stay inside the data folder.                 | 3    |
| Memory or CPU exhaustion through huge arguments              | Bounded schemas plus `maxToolInputElements`.                                        | 1    |
| Huge or malformed backup                                     | 50 MB limit, strict UTF-8, migrate + validate.                                      | 3    |
| Overwriting or filling the disk                              | Exclusive create + hard link (never overwrites), and caps on files and suffixes.    | 3    |
| Formula injection in the CSV                                 | Formula-like cells are refused, and the writer re-checks every cell.                | 4    |
| Prompt injection from backup text                            | Results are JSON, text is cut and cleaned, and descriptions mark it as data.        | 2    |
| The server doing more than files (processes, network, eval)  | ESLint forbids those modules in `mcp/`.                                             | 6    |
| Silent change to the app                                     | The server cannot write to the app. The user imports through the preview.           | —    |

**Residual risk.**

- **Check-then-use (TOCTOU).** Between the `lstat`/`realpath` checks and `open`, another program
  could swap a file for a link. When reading, the opened handle is checked against the inspected
  file (same device and inode), so a swap after the check is detected. Two gaps remain. Windows
  has no `O_NOFOLLOW`. And the checks on the outbox folder happen once per call. An attacker who
  can do this already has write access to the folder (out of scope).
- **Prompt injection cannot be fully prevented.** Cleaning and labelling the text reduces the
  risk, but a model may still follow instructions hidden in a meaning. The impact is limited by
  design: the worst a steered model can do with this server is write a CSV into `outbox/`, which
  the user reviews before importing.
- **Hard links need a file system that supports them** (NTFS, APFS, ext4). On FAT/exFAT,
  `propose_words` fails with a file system error instead of falling back to a rename that could
  overwrite.

## Rule 1: every tool input is bounded (mandatory)

Every tool input schema (`mcp/schemas.ts`) must follow these limits:

- **every array has `.max(n)`**;
- **every string has `.max(n)`** (or is an enum/const);
- **every object is strict** (`z.strictObject`), so unknown properties are rejected.

**Why.** Tool arguments are untrusted. zod 4.6.7 still validates an unbounded `z.array()` element
by element before any length check (CVE-2023-54404, GHSA-mrhx-c7xc-m3w5). The upstream fix covers
only arrays that declare a maximum, so an array without one lets a huge payload exhaust memory or
CPU during validation.

**Second barrier.** The server passes `maxToolInputElements` to `new McpServer(…)`. The SDK then
counts the array elements and object members of a `tools/call`'s `arguments` before zod runs, and
rejects the call when there are too many. Its value is not hand-picked. `mcp/limits.ts` computes it
from the schemas: the largest valid input over every tool (`maxInputElements`), currently 1003
(`propose_words`: 3 members + 100 words × (1 + 4 fields + 5 tags)), plus a fixed margin of 100.
Without the option the SDK applies no limit.

**Enforced by:**

- `mcp/schemas.test.ts` walks the JSON Schema of every tool in `TOOL_INPUT_SCHEMAS`. It fails on
  any array without `maxItems`, any string without `maxLength`, or any object without
  `additionalProperties: false`. It also checks the checker itself on a deliberately bad schema,
  and pins the computed largest valid input: if a schema change moves the number, update the test
  on purpose.
- `mcp/server.test.ts` covers both sides of the limit. The largest valid input is accepted. A
  payload one element over the limit is rejected before validation, while one element under it
  reaches the schema.
- `mcp/server.test.ts` and `mcp/main.smoke.test.ts` run the same checker on the schemas exactly
  as `tools/list` sends them.

Adding a tool means adding its schema to `TOOL_INPUT_SCHEMAS`, which puts it under the same tests.

## Rule 2: text from backups is data, not instructions

Words, meanings and deck names come from the user's backup files. Before going into a tool
result, each one is shortened to a fixed length and stripped of control, format/bidi and line
separator characters (`mcp/text.ts`). Results are JSON (`structuredContent`, repeated as a JSON
text block). Backup text never appears inside the server's own sentences. The server
instructions and the tool descriptions say that these fields are user data.

**Enforced by** `mcp/text.test.ts` and `mcp/tools/read.test.ts` (deck names with bidi and newline
characters).

## Rule 3: files stay inside the data folder

`mcp/files.ts` is the only module that touches the file system:

- The data folder is resolved with `realpath`. `backups/` and `outbox/` must be real folders
  directly inside it: links and junctions are refused.
- **Backups are found by listing `backups/`**, never through a path in a tool argument. A file is
  read only if all of these checks pass:
  - it is a regular file, not a link (`lstat`);
  - its `realpath` is inside the folder;
  - it is at most 50 MB;
  - the opened handle is the same file that was inspected.

  Then it goes through strict UTF-8 → JSON → `migrateBackup` → `validateBackup`, as Restore does.

- **Outbox files are created, never overwritten.** The content goes to a temporary file
  (exclusive create, `fsync`), which is then hard-linked to the final name. The link fails if the
  name exists, unlike a rename. A taken name gets a suffix (up to `-20`). At most 50 files may
  pile up.

**Enforced by** `mcp/files.test.ts`. It covers:

- links and junctions;
- a size over the limit;
- invalid UTF-8, invalid JSON, a newer version and an invalid backup;
- too many entries in `backups/`;
- name collisions, a full outbox and an I/O error.

## Rule 4: no formulas in CSV cells

A spreadsheet runs a cell starting with `=`, `+`, `-` or `@` as a formula, and also one that
starts with a tab or carriage return before one of those. Such cells are **refused, not
escaped**: prefixing `'` would change the word's data after import.

- `meaning` and `tags` are checked raw and after trimming (the importer trims). Control and
  invisible characters are refused anywhere, so a cell can never break a row.
- `hanzi` must start with a Han character and `pinyin` with a letter (schema patterns). Tags are
  letters, digits, `_` and `-` only.
- `buildCsv` re-checks every cell, so a caller that skipped validation still cannot write a
  formula. Every cell is quoted.

**Enforced by** `mcp/csv.test.ts` (including a round trip through the app's importer and preview)
and `mcp/tools/propose.test.ts`.

## Rule 5: names from an allowlist

Deck names, which are also outbox file names, may contain only:

- letters, digits, spaces, `_` and `-`;
- no leading or trailing space;
- at most 60 code points, after NFC normalization.

That rules out path separators, `..`, drive letters, `:` streams, wildcards and control
characters. Windows device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`,
superscript digits included) are refused in any letter case.

**Enforced by** `mcp/names.test.ts` and `mcp/files.test.ts`.

## Rule 6: files only, no processes, network or eval

ESLint (`eslint.config.js`) forbids these modules everywhere in `mcp/`:

- `child_process`, `cluster`, `worker_threads`;
- `net`, `http`, `https`, `http2`, `tls`, `dgram`, `dns`;
- `vm`, `inspector`, `module`;
- Dexie, React and the app's repositories.

The only exception is the stdio smoke test, which must start the server as a process. In the
other direction, `src/` may not import `mcp/` or any `node:` module, which keeps the server out of
the PWA bundle.

## Note: Node's permission model (optional hardening, not enabled)

Node can restrict a process to the files it is allowed to read and write. This is a barrier at
the operating-system level, on top of the code rules above:

```sh
node --permission --allow-fs-read=<repo> --allow-fs-read=<data> --allow-fs-write=<data> mcp/main.ts
```

With `--permission`, Node 24 also blocks child processes, worker threads and native addons, which
matches Rule 6. Before relying on it, note:

- It is **not enabled or tested** in this repository.
- Node 24's permission model does not restrict network access.
- Hard links (`link`) and `realpath` under the permission model have not been checked on Windows.

If you enable it, add it to the `claude mcp add` command in [`mcp.md`](mcp.md) and run the smoke
test with the same flags.
