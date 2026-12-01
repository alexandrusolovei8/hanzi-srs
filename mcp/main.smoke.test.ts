// @vitest-environment node
// Smoke test: the real entry point as a child process, spoken to over stdio by hand.
// Format (MCP spec 2025-11-25, basic/transports and basic/lifecycle): one JSON-RPC message per
// line, no embedded newlines, UTF-8; the server writes nothing to stdout that is not an MCP
// message; the client opens with `initialize`, then sends `notifications/initialized`; it shuts
// down by closing the server's stdin.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { unboundedPaths } from './limits.ts';
import { SERVER_INFO } from './server.ts';
import { syntheticBackup, tempDataDir, type TempDataDir } from './test-utils/backup.ts';

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));
const TIMEOUT_MS = 20_000;

interface Message {
  readonly jsonrpc: string;
  readonly id?: number;
  readonly result?: Record<string, unknown>;
}

interface Server {
  readonly child: ChildProcessWithoutNullStreams;
  /** Every stdout line so far. */
  readonly lines: string[];
  readonly stderr: () => string;
  send(message: object): void;
  response(id: number): Promise<Message>;
  exit(): Promise<number | null>;
}

/** Starts `node mcp/main.ts` without a shell, on a synthetic data folder only. */
function start(env: Record<string, string | undefined>): Server {
  const child = spawn(process.execPath, [MAIN], {
    env: { ...process.env, HANZI_DATA_DIR: undefined, HANZI_TIME_ZONE: 'UTC', ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
    shell: false,
  });
  const lines: string[] = [];
  let partial = '';
  let stderr = '';
  const listeners: (() => void)[] = [];
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    const parts = (partial + chunk).split('\n');
    partial = parts.pop() ?? '';
    lines.push(...parts);
    listeners.forEach((l) => {
      l();
    });
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
  });
  const exited = new Promise<number | null>((resolve) => {
    child.on('exit', (code) => {
      resolve(code);
    });
  });

  const find = (id: number) => lines.map((l) => JSON.parse(l) as Message).find((m) => m.id === id);

  return {
    child,
    lines,
    stderr: () => stderr,
    send(message) {
      const line = JSON.stringify(message);
      expect(line).not.toContain('\n');
      child.stdin.write(`${line}\n`);
    },
    response(id) {
      return new Promise((resolve) => {
        const check = () => {
          const found = find(id);
          if (found) resolve(found);
        };
        listeners.push(check);
        check();
      });
    },
    exit() {
      child.stdin.end();
      return exited;
    },
  };
}

let tmp: TempDataDir;
let running: Server[] = [];
beforeEach(async () => {
  tmp = await tempDataDir();
});
afterEach(async () => {
  for (const server of running) if (server.child.exitCode === null) server.child.kill();
  running = [];
  await tmp.cleanup();
});

describe('node mcp/main.ts over stdio', () => {
  it(
    'answers initialize and tools/list, writes only MCP messages, exits when stdin closes',
    async () => {
      await tmp.writeBackup('backup.json', syntheticBackup());
      const server = start({ HANZI_DATA_DIR: tmp.root });
      running.push(server);

      server.send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'smoke-test', version: '0.0.0' },
        },
      });
      const init = await server.response(1);
      expect(init.result).toMatchObject({ protocolVersion: '2025-11-25', serverInfo: SERVER_INFO });

      server.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      server.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
      const list = await server.response(2);
      const tools = (list.result?.tools ?? []) as {
        name: string;
        inputSchema: Record<string, unknown>;
      }[];
      expect(tools.map((t) => t.name).sort()).toEqual([
        'due_summary',
        'list_decks',
        'propose_words',
        'weak_words',
      ]);
      for (const tool of tools) expect(unboundedPaths(tool.inputSchema), tool.name).toEqual([]);

      server.send({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'list_decks', arguments: {} },
      });
      const call = await server.response(3);
      expect(call.result).toMatchObject({
        structuredContent: {
          backupFile: 'backup.json',
          decks: [{ name: 'Food' }, { name: 'HSK 1' }],
        },
      });

      expect(await server.exit()).toBe(0);
      // Every stdout line is a JSON-RPC message: no logs or banners on the protocol channel.
      expect(server.lines.length).toBeGreaterThanOrEqual(3);
      for (const line of server.lines) {
        expect((JSON.parse(line) as Message).jsonrpc).toBe('2.0');
      }
    },
    TIMEOUT_MS,
  );

  it(
    'exits with an error on stderr and nothing on stdout when HANZI_DATA_DIR is missing',
    async () => {
      const server = start({});
      running.push(server);
      expect(await server.exit()).toBe(1);
      expect(server.stderr()).toContain('HANZI_DATA_DIR is not set');
      expect(server.lines).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
