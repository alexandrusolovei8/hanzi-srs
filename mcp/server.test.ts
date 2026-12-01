// @vitest-environment node
// Protocol tests in-process: JSON-RPC written by hand over the SDK's InMemoryTransport (the server
// package exports it; @modelcontextprotocol/client is not installed, see ROADMAP).
import { InMemoryTransport, type JSONRPCMessage } from '@modelcontextprotocol/server';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeClock } from '../src/domain/test-utils/fakes.ts';
import { pinyinProTool } from '../src/importers/enrich/pinyinTool.ts';
import { MAX_TOOL_INPUT_ELEMENTS, maxInputElements, unboundedPaths } from './limits.ts';
import { MAX_PROPOSED_WORDS, MAX_TAGS_PER_WORD } from './schemas.ts';
import { createServer, SERVER_INFO } from './server.ts';
import {
  NOW,
  syntheticBackup,
  tempDataDir,
  TIME_ZONE,
  type TempDataDir,
} from './test-utils/backup.ts';

interface RpcResponse {
  readonly id: number;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly code: number; readonly message: string };
}

interface ToolResult {
  readonly content: readonly { readonly type: string; readonly text: string }[];
  readonly structuredContent?: Record<string, unknown>;
  readonly isError?: boolean;
}

let tmp: TempDataDir;
let closeAll: (() => Promise<void>)[] = [];

beforeEach(async () => {
  tmp = await tempDataDir();
});
afterEach(async () => {
  for (const close of closeAll) await close();
  closeAll = [];
  await tmp.cleanup();
});

async function connect() {
  const server = createServer({
    config: { dataDir: tmp.root, timeZone: TIME_ZONE },
    clock: fakeClock(NOW),
    pinyin: pinyinProTool,
  });
  const [client, serverSide] = InMemoryTransport.createLinkedPair();
  const waiting = new Map<number, (r: RpcResponse) => void>();
  client.onmessage = (message: JSONRPCMessage) => {
    const response = message as unknown as RpcResponse;
    waiting.get(response.id)?.(response);
  };
  await server.connect(serverSide);
  await client.start();
  closeAll.push(() => server.close());

  let nextId = 1;
  const request = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<RpcResponse>((resolve) => {
      const id = nextId++;
      waiting.set(id, resolve);
      void client.send({ jsonrpc: '2.0', id, method, params });
    });
  const callTool = async (name: string, args: unknown) => {
    const response = await request('tools/call', { name, arguments: args });
    return response.result as unknown as ToolResult;
  };

  const init = await request('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'server-test', version: '0.0.0' },
  });
  await client.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  return { init, request, callTool };
}

const structured = (result: ToolResult) => {
  expect(result.isError).toBeFalsy();
  // The text block repeats the structured content as JSON (spec: SHOULD for structured results).
  expect(JSON.parse(result.content[0]?.text ?? '')).toEqual(result.structuredContent);
  return result.structuredContent ?? {};
};

describe('MCP server over an in-memory transport', () => {
  it('answers initialize with the requested protocol version and its info', async () => {
    const { init } = await connect();
    expect(init.result).toMatchObject({
      protocolVersion: '2025-11-25',
      serverInfo: SERVER_INFO,
      capabilities: { tools: {} },
    });
  });

  it('lists four tools with bounded input schemas and honest annotations', async () => {
    const { request } = await connect();
    const { result } = await request('tools/list');
    const tools = (result?.tools ?? []) as {
      name: string;
      inputSchema: Record<string, unknown>;
      annotations: Record<string, unknown>;
    }[];
    expect(tools.map((t) => t.name)).toEqual([
      'list_decks',
      'due_summary',
      'weak_words',
      'propose_words',
    ]);
    for (const tool of tools) {
      // The rule of docs/mcp-security.md, checked on the schema as it goes over the wire.
      expect(unboundedPaths(tool.inputSchema), tool.name).toEqual([]);
      expect(maxInputElements(tool.inputSchema)).toBeLessThan(MAX_TOOL_INPUT_ELEMENTS);
      expect(tool.annotations.readOnlyHint).toBe(tool.name !== 'propose_words');
      expect(tool.annotations.openWorldHint).toBe(false);
    }
  });

  it('runs the read tools on the newest backup', async () => {
    await tmp.writeBackup('backup.json', syntheticBackup());
    const { callTool } = await connect();
    expect(structured(await callTool('list_decks', {}))).toMatchObject({
      backupFile: 'backup.json',
      decks: [{ name: 'Food' }, { name: 'HSK 1' }],
    });
    expect(structured(await callTool('due_summary', { deckId: 'd-hsk1' }))).toMatchObject({
      counts: { learning: 0, review: 1, new: 1 },
    });
    expect(structured(await callTool('weak_words', { days: 7 }))).toMatchObject({
      words: [{ hanzi: '面条' }],
    });
  });

  it('returns tool errors as isError results', async () => {
    const { callTool } = await connect();
    const noBackup = await callTool('list_decks', {});
    expect(noBackup).toMatchObject({ isError: true });
    expect(noBackup.content[0]?.text).toContain('No backup found');

    await tmp.writeBackup('backup.json', syntheticBackup());
    const unknownDeck = await callTool('due_summary', { deckId: 'nope' });
    expect(unknownDeck).toMatchObject({ isError: true });
    expect(unknownDeck.content[0]?.text).toContain('list_decks');
  });

  it('rejects invalid arguments before any handler runs', async () => {
    const { callTool } = await connect();
    for (const args of [
      { deckName: 'Deck', words: [] },
      { deckName: 'Deck', words: [{ hanzi: 'abc' }] },
      { deckName: 'Deck', words: [{ hanzi: '你', extra: 1 }] },
      { deckName: 'Deck', words: [{ hanzi: '你' }], path: '../x' },
    ]) {
      const result = await callTool('propose_words', args);
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toContain('Input validation error');
    }
    expect(await readdir(tmp.outbox)).toEqual([]);
  });

  it('writes a proposal to the outbox, with or without a backup', async () => {
    const { callTool } = await connect();
    const first = structured(
      await callTool('propose_words', { deckName: 'HSK 1', words: [{ hanzi: '你好' }] }),
    );
    expect(first).toMatchObject({ file: 'outbox/HSK 1.csv', duplicatesChecked: false });

    await tmp.writeBackup('backup.json', syntheticBackup());
    const second = structured(
      await callTool('propose_words', {
        deckName: 'HSK 1',
        words: [{ hanzi: '你好' }, { hanzi: '老师', meaning: 'teacher' }],
      }),
    );
    expect(second).toMatchObject({
      file: 'outbox/HSK 1-2.csv',
      duplicatesChecked: true,
      summary: { new: 1, duplicate: 1 },
    });
    const csv = await readFile(path.join(tmp.outbox, 'HSK 1-2.csv'), 'utf8');
    expect(csv.split('\r\n')[1]).toBe('"老师","","teacher",""');
  });

  describe('maxToolInputElements', () => {
    it('accepts the largest valid input', async () => {
      await tmp.writeBackup('backup.json', syntheticBackup());
      const { callTool } = await connect();
      const words = Array.from({ length: MAX_PROPOSED_WORDS }, (_, i) => ({
        hanzi: String.fromCodePoint(0x4e00 + i),
        pinyin: 'zi',
        meaning: 'synthetic',
        tags: Array.from({ length: MAX_TAGS_PER_WORD }, (_, j) => `t${String(j)}`),
      }));
      const result = await callTool('propose_words', { deckName: 'Big', deckId: 'd-hsk1', words });
      expect(structured(result)).toMatchObject({ summary: { new: MAX_PROPOSED_WORDS } });
    });

    it('rejects a payload over the limit before validating it', async () => {
      const { callTool } = await connect();
      const over = await callTool('list_decks', {
        junk: Array.from({ length: MAX_TOOL_INPUT_ELEMENTS }, () => 0),
      });
      expect(over.isError).toBe(true);
      expect(over.content[0]?.text).toContain(
        `more than the maximum of ${String(MAX_TOOL_INPUT_ELEMENTS)} elements`,
      );

      // One element fewer reaches schema validation (and fails there: unknown property).
      const atLimit = await callTool('list_decks', {
        junk: Array.from({ length: MAX_TOOL_INPUT_ELEMENTS - 1 }, () => 0),
      });
      expect(atLimit.content[0]?.text).toContain('Input validation error');
    });
  });
});
