// Entry point: `node mcp/main.ts` with HANZI_DATA_DIR set (docs/mcp.md). stdout carries only MCP
// messages; diagnostics go to stderr.
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { pinyinProTool } from '../src/importers/enrich/pinyinTool.ts';
import { systemClock, systemTimeZone } from '../src/platform/system.ts';
import { readConfig } from './config.ts';
import { createServer } from './server.ts';

const config = readConfig(process.env, systemTimeZone());
if (!config.ok) {
  process.stderr.write(`hanzi-srs-decks: ${config.error}\n`);
  process.exit(1);
}

// One connection per process. 2025-era clients open with `initialize` (served by default).
serveStdio(
  () => createServer({ config: config.value, clock: systemClock, pinyin: pinyinProTool }),
  {
    legacy: 'serve',
    onerror: (error) => process.stderr.write(`hanzi-srs-decks: ${error.message}\n`),
  },
);
