// @vitest-environment node
// The bounding rule of docs/mcp-security.md: every array and string in a tool input has a maximum,
// every object is strict, and maxToolInputElements follows from those maxima.
import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import {
  INPUT_ELEMENTS_MARGIN,
  LARGEST_VALID_INPUT,
  MAX_TOOL_INPUT_ELEMENTS,
  maxInputElements,
  toolInputJsonSchema,
  unboundedPaths,
} from './limits.ts';
import { TOOL_INPUT_SCHEMAS } from './schemas.ts';

describe('tool input schemas', () => {
  it.each(Object.entries(TOOL_INPUT_SCHEMAS))(
    '%s bounds every array and string and rejects unknown properties',
    (_, schema) => {
      expect(unboundedPaths(toolInputJsonSchema(schema))).toEqual([]);
    },
  );
});

describe('unboundedPaths (the rule checker itself)', () => {
  it('flags arrays without .max(), strings without .max() and loose objects', () => {
    const schema = z.object({
      words: z.array(z.strictObject({ hanzi: z.string(), tags: z.array(z.string().max(5)) })),
      choice: z.enum(['a', 'b']),
      either: z.union([z.string().max(3), z.array(z.number()).max(2)]),
    });
    expect(unboundedPaths(toolInputJsonSchema(schema))).toEqual([
      '$: object',
      '$.words: array',
      '$.words[].hanzi: string',
      '$.words[].tags: array',
    ]);
  });

  it('flags a bad option inside a union and a $defs entry', () => {
    expect(
      unboundedPaths({
        anyOf: [{ type: 'string' }],
        $defs: { list: { type: 'array' } },
      }),
    ).toEqual(['$[]: string', '$[]: array']);
  });
});

describe('maxInputElements', () => {
  it('counts members and elements at every depth, like the SDK', () => {
    // 2 members + 3 words × (1 element + 2 members + 4 tags) = 2 + 3 × 7 = 23
    const schema = z.strictObject({
      deck: z.string().max(5),
      words: z
        .array(
          z.strictObject({ hanzi: z.string().max(5), tags: z.array(z.string().max(5)).max(4) }),
        )
        .max(3),
    });
    expect(maxInputElements(toolInputJsonSchema(schema))).toBe(23);
  });

  it('is infinite for anything unbounded', () => {
    expect(maxInputElements(toolInputJsonSchema(z.object({ a: z.string().max(1) })))).toBe(
      Infinity,
    );
    expect(maxInputElements(toolInputJsonSchema(z.strictObject({ a: z.array(z.number()) })))).toBe(
      Infinity,
    );
  });

  it('takes the largest option of a union', () => {
    const schema = z.union([z.array(z.number()).max(4), z.strictObject({ a: z.number() })]);
    expect(maxInputElements(toolInputJsonSchema(schema))).toBe(4);
  });
});

describe('MAX_TOOL_INPUT_ELEMENTS', () => {
  it('is the largest valid input plus the margin, and finite', () => {
    expect(Number.isFinite(LARGEST_VALID_INPUT)).toBe(true);
    expect(MAX_TOOL_INPUT_ELEMENTS).toBe(LARGEST_VALID_INPUT + INPUT_ELEMENTS_MARGIN);
  });

  it('changes only on purpose (update this number with the schemas)', () => {
    expect(LARGEST_VALID_INPUT).toBe(1003);
  });
});
