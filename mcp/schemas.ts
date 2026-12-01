// Tool input schemas. Rule (docs/mcp-security.md): every array has `.max(n)`, every string has
// `.max(n)`, every object is strict. zod 4.6.7 validates unbounded arrays item by item before
// any length check (CVE-2023-54404), and the SDK's `maxToolInputElements` is computed from these
// bounds (limits.ts). schemas.test.ts walks every schema and fails on a missing bound.
import * as z from 'zod';

/** Deck ids are UUIDs; the pattern keeps anything else (paths, prompts) out. */
export const deckIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/)
  .describe('Deck id from list_decks.');

export const listDecksInput = z.strictObject({});

export const dueSummaryInput = z.strictObject({
  deckId: deckIdSchema.optional().describe('Limit to one deck (default: all decks).'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(10)
    .describe('How many of the next cards to list.'),
});

export const weakWordsInput = z.strictObject({
  deckId: deckIdSchema.optional().describe('Limit to one deck (default: all decks).'),
  days: z
    .number()
    .int()
    .min(1)
    .max(90)
    .default(14)
    .describe('Window for counting "Again" ratings, in days.'),
  limit: z.number().int().min(1).max(50).default(20).describe('How many words to return.'),
});

/** Every tool's input schema, by tool name. The server registers exactly these. */
export const TOOL_INPUT_SCHEMAS = {
  list_decks: listDecksInput,
  due_summary: dueSummaryInput,
  weak_words: weakWordsInput,
} as const;

export type ToolName = keyof typeof TOOL_INPUT_SCHEMAS;
