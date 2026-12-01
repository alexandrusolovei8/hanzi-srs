# Deck MCP server: security rules

The deck MCP server (`mcp/`) lets an MCP client (e.g. Claude Code) read the app's backups and
propose new words as CSV files. It runs locally over stdio and touches only one data folder.
This document lists the rules its code must follow. Each rule has a test that enforces it.

## Rule 1: every tool input is bounded (mandatory)

Every tool input schema (`mcp/schemas.ts`) must follow these limits:

- **every array has `.max(n)`**;
- **every string has `.max(n)`** (or is an enum/const);
- **every object is strict** (`z.strictObject`), so unknown properties are rejected.

**Why.** Tool arguments are untrusted. The model writes them, and it may be steered by text it
read. zod 4.6.7 still validates an unbounded `z.array()` element by element before any length
check (CVE-2023-54404, GHSA-mrhx-c7xc-m3w5). The upstream fix covers only arrays that declare a
maximum, so an array without one lets a huge payload exhaust memory or CPU during validation.

**Second barrier.** The server passes `maxToolInputElements` to `new McpServer(…)`. The SDK then
counts the array elements and object members of a `tools/call`'s `arguments` before zod runs, and
rejects the call when there are too many. Its value is not hand-picked. `mcp/limits.ts` computes it
from the schemas: the largest valid input over every tool (`maxInputElements`), plus a fixed margin
(`INPUT_ELEMENTS_MARGIN`). Without the option the SDK applies no limit.

**Enforced by** `mcp/schemas.test.ts`:

- it walks the JSON Schema of every tool in `TOOL_INPUT_SCHEMAS` and fails on any array without
  `maxItems`, any string without `maxLength`, or any object without `additionalProperties: false`;
- it checks the checker itself on a deliberately bad schema;
- it pins the computed largest valid input. If a schema change moves the number, update the test
  on purpose.

Adding a tool means adding its schema to `TOOL_INPUT_SCHEMAS`, which puts it under the same test.

## Rule 2: text from backups is data, not instructions

Words, meanings and deck names come from the user's backup files. Before going into a tool
result, each one is shortened to a fixed length and stripped of control, format/bidi and line
separator characters (`mcp/text.ts`). Results are JSON (`structuredContent`). User text never
appears inside the server's own sentences. Tool descriptions say that these fields are user data.

## Rule 3: files stay inside the data folder

See `mcp/files.ts`:

- backup files are found by listing `backups/`, never by a path from a tool argument;
- outbox names pass the allowlist in `mcp/names.ts`;
- links (symlinks and junctions) are refused, and every path is resolved with `realpath` inside
  the data folder;
- outbox files are created without overwriting, with a cap on how many may pile up.
