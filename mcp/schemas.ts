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

/** Most words per proposal (one CSV file). */
export const MAX_PROPOSED_WORDS = 100;
export const MAX_TAGS_PER_WORD = 5;

/** Starts with a Han character (never a formula character); no invisible characters. */
const HANZI = /^\p{Script=Han}[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u;
/** Tone marks (nǐ hǎo) or numbers (ni3 hao3): letters, combining marks, 0-5, apostrophe, space. */
const PINYIN = /^\p{L}[\p{L}\p{M}0-5' ]*$/u;
/** Tags: letters, digits, "_" and "-", starting with a letter or digit (no "|", no spaces). */
const TAG = /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u;

export const proposedWordSchema = z.strictObject({
  hanzi: z.string().min(1).max(16).regex(HANZI).describe('The word in Chinese characters.'),
  pinyin: z
    .string()
    .max(64)
    .regex(PINYIN)
    .optional()
    .describe('Tone marks or numbers. Omit to let the app generate it.'),
  meaning: z
    .string()
    .max(200)
    .optional()
    .describe('Plain text. Must not start with =, +, - or @ (spreadsheet formulas).'),
  tags: z
    .array(z.string().min(1).max(32).regex(TAG))
    .max(MAX_TAGS_PER_WORD)
    .optional()
    .describe('e.g. ["hsk1", "food"].'),
});

export const proposeWordsInput = z.strictObject({
  deckName: z
    .string()
    .min(1)
    .max(60)
    .describe(
      'Deck to import into, also the file name: letters, digits, spaces, "_" and "-". ' +
        'An existing deck name (from list_decks) checks duplicates against it.',
    ),
  deckId: deckIdSchema
    .optional()
    .describe('Existing deck to check duplicates against (overrides matching by name).'),
  words: z.array(proposedWordSchema).min(1).max(MAX_PROPOSED_WORDS),
});

/** Every tool's input schema, by tool name. The server registers exactly these. */
export const TOOL_INPUT_SCHEMAS = {
  list_decks: listDecksInput,
  due_summary: dueSummaryInput,
  weak_words: weakWordsInput,
  propose_words: proposeWordsInput,
} as const;

export type ToolName = keyof typeof TOOL_INPUT_SCHEMAS;
