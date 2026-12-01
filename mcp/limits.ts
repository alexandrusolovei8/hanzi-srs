// Bounds derived from the tool input schemas: the rule checker used by schemas.test.ts and the
// value passed to the SDK as `maxToolInputElements`.
import * as z from 'zod';
import { TOOL_INPUT_SCHEMAS } from './schemas.ts';

type JsonSchema = Readonly<Record<string, unknown>>;

const isSchema = (v: unknown): v is JsonSchema =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function children(node: JsonSchema): JsonSchema[] {
  const out: JsonSchema[] = [];
  const add = (v: unknown) => {
    if (isSchema(v)) out.push(v);
    else if (Array.isArray(v)) v.forEach(add);
  };
  for (const key of ['items', 'prefixItems', 'additionalProperties', 'anyOf', 'oneOf', 'allOf']) {
    add(node[key]);
  }
  for (const key of ['properties', '$defs', 'definitions']) {
    const map = node[key];
    if (isSchema(map)) Object.values(map).forEach(add);
  }
  return out;
}

const types = (node: JsonSchema): unknown[] =>
  Array.isArray(node.type) ? (node.type as unknown[]) : [node.type];

/**
 * Where a JSON Schema breaks the bounding rule: an array without `maxItems`, a string without
 * `maxLength` or `enum`/`const`, an object accepting unknown properties. Paths like `words[].tags`.
 */
export function unboundedPaths(schema: JsonSchema, at = '$'): string[] {
  const problems: string[] = [];
  const t = types(schema);
  if (t.includes('array') && typeof schema.maxItems !== 'number') problems.push(`${at}: array`);
  if (
    t.includes('string') &&
    typeof schema.maxLength !== 'number' &&
    schema.enum === undefined &&
    schema.const === undefined
  ) {
    problems.push(`${at}: string`);
  }
  if (t.includes('object') && schema.additionalProperties !== false) {
    problems.push(`${at}: object`);
  }
  const properties = isSchema(schema.properties) ? schema.properties : {};
  for (const [key, child] of Object.entries(properties)) {
    if (isSchema(child)) problems.push(...unboundedPaths(child, `${at}.${key}`));
  }
  for (const child of children(schema)) {
    if (Object.values(properties).includes(child)) continue;
    problems.push(...unboundedPaths(child, `${at}[]`));
  }
  return problems;
}

/**
 * The most array elements plus object members a valid input can hold, counted the way the SDK
 * counts `maxToolInputElements` (every array element and every object member, at any depth).
 * Infinity when anything is unbounded.
 */
export function maxInputElements(schema: JsonSchema): number {
  const t = types(schema);
  let total = 0;
  if (t.includes('object')) {
    if (schema.additionalProperties !== false) return Infinity;
    const properties = isSchema(schema.properties) ? Object.values(schema.properties) : [];
    for (const child of properties) {
      total += 1 + (isSchema(child) ? maxInputElements(child) : 0);
    }
  }
  if (t.includes('array')) {
    if (typeof schema.maxItems !== 'number') return Infinity;
    const items = isSchema(schema.items) ? maxInputElements(schema.items) : 0;
    total = Math.max(total, schema.maxItems * (1 + items));
  }
  for (const key of ['anyOf', 'oneOf'] as const) {
    const options = schema[key];
    if (Array.isArray(options)) {
      for (const option of options) {
        if (isSchema(option)) total = Math.max(total, maxInputElements(option));
      }
    }
  }
  return total;
}

export const toolInputJsonSchema = (schema: z.ZodType): JsonSchema =>
  z.toJSONSchema(schema, { io: 'input' });

/** Largest valid input over every tool. */
export const LARGEST_VALID_INPUT = Math.max(
  ...Object.values(TOOL_INPUT_SCHEMAS).map((s) => maxInputElements(toolInputJsonSchema(s))),
);

/**
 * Headroom over the largest valid input, so the SDK limit never rejects a valid call (e.g. if a
 * client sends an explicit `null` or a schema gains an optional field) while still cutting an
 * oversized payload before zod walks it.
 */
export const INPUT_ELEMENTS_MARGIN = 100;

/** Passed to `new McpServer(…, { maxToolInputElements })`. */
export const MAX_TOOL_INPUT_ELEMENTS = LARGEST_VALID_INPUT + INPUT_ELEMENTS_MARGIN;
