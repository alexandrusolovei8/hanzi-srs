// PreToolUse hook for the test-writer subagent (.claude/agents/test-writer.md).
// Enforces its contract in code instead of trusting the prompt (a barrier, not a sandbox: see
// test-writer-rules.mjs):
// - Edit/Write only on test files under src/ (*.test.ts, *.test.tsx).
// - Bash only `npx vitest run <test paths> [-t "name"]` (rules in test-writer-rules.mjs).
// Exit 0 = allow. Exit 2 = block; stderr is shown to the subagent.
import { readHookInput, toProjectRelative } from './lib.mjs';
import { checkVitestCommand, isTestFile } from './test-writer-rules.mjs';

const input = await readHookInput();
const tool = input.tool_name;

function block(reason) {
  process.stderr.write(`test-writer guard: ${reason}\n`);
  process.exit(2);
}

if (tool === 'Edit' || tool === 'Write') {
  const file = toProjectRelative(input.tool_input?.file_path);
  if (!isTestFile(file)) {
    block(
      `${String(input.tool_input?.file_path)} is not a test file under src/. ` +
        'You may only create or edit src/**/*.test.ts(x). Report the need instead.',
    );
  }
  process.exit(0);
}

if (tool === 'Bash') {
  const reason = checkVitestCommand(input.tool_input?.command);
  if (reason !== null) block(`command rejected: ${reason}.`);
  process.exit(0);
}

process.exit(0);
