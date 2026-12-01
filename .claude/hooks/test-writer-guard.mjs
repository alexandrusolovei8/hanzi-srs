// PreToolUse hook for the test-writer subagent (.claude/agents/test-writer.md).
// Enforces its contract in code instead of trusting the prompt:
// - Edit/Write only on test files under src/ (*.test.ts, *.test.tsx).
// - Bash only `npx vitest run [args]`, with no shell operators.
// Exit 0 = allow. Exit 2 = block; stderr is shown to the subagent.
import { readHookInput, toProjectRelative } from './lib.mjs';

const TEST_FILE = /^src\/(?:[^/]+\/)*[^/]+\.test\.tsx?$/;
const VITEST_RUN = /^npx vitest run(?: [\w./@:=-]+)*$/;

const input = await readHookInput();
const tool = input.tool_name;

function block(reason) {
  process.stderr.write(`test-writer guard: ${reason}\n`);
  process.exit(2);
}

if (tool === 'Edit' || tool === 'Write') {
  const file = toProjectRelative(input.tool_input?.file_path);
  if (file === null || !TEST_FILE.test(file)) {
    block(
      `${String(input.tool_input?.file_path)} is not a test file under src/. ` +
        'You may only create or edit src/**/*.test.ts(x). Report the need instead.',
    );
  }
  process.exit(0);
}

if (tool === 'Bash') {
  const command = String(input.tool_input?.command ?? '').trim();
  if (!VITEST_RUN.test(command)) {
    block(`"${command}" is not allowed. Only "npx vitest run [paths or flags]" may run.`);
  }
  process.exit(0);
}

process.exit(0);
