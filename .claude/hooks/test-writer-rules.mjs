// Pure rules for the test-writer guard (test-writer-guard.mjs). Kept apart so they can be tested
// without stdin: `npm run test:hooks`.
//
// A barrier, not a sandbox: these rules stop the agent from editing production files or running
// other commands through its tools, but `npx vitest run` executes the test files the same agent
// writes, and a test is arbitrary Node code (it could write to src/ when it runs). The guard keeps
// an honest agent on its contract and makes mistakes visible; it does not contain a hostile one.
// Review the tests it writes before running them outside the agent.

const SEGMENT = /^[\w@-][\w.@-]*$/;

/** True for a project-relative path src/**\/*.test.ts(x) with no `.`/`..` segments. */
export function isTestFile(relPath) {
  if (typeof relPath !== 'string') return false;
  const segments = relPath.split('/');
  if (segments.length < 2 || segments[0] !== 'src') return false;
  if (!segments.every((segment) => SEGMENT.test(segment))) return false;
  return /\.test\.tsx?$/.test(segments[segments.length - 1]);
}

const PREFIX = 'npx vitest run';
// -t followed by a quoted name. Single quotes are literal in a shell; double quotes must not
// contain anything the shell would expand or escape.
const NAME_FILTER = /^-t (?:'[^']*'|"[^"$`\\!]*")(?= |$)/;
const TOKEN = /^\S+/;

/**
 * Allows only `npx vitest run <test paths...> [-t "name"]`, with at least one path under src/
 * ending in .test.ts(x). Any other flag, shell operator or line break is rejected.
 * Returns null when allowed, or the reason it is not.
 */
export function checkVitestCommand(command) {
  if (typeof command !== 'string') return 'missing command';
  if (/[\r\n]/.test(command)) return 'line breaks are not allowed';
  const trimmed = command.trim();
  if (trimmed !== PREFIX && !trimmed.startsWith(`${PREFIX} `)) {
    return `only "${PREFIX}" may run`;
  }
  let rest = trimmed.slice(PREFIX.length);
  let paths = 0;
  while (rest !== '') {
    if (!rest.startsWith(' ')) return 'arguments must be separated by spaces';
    rest = rest.replace(/^ +/, '');
    if (rest === '') break;
    const filter = NAME_FILTER.exec(rest);
    if (filter !== null) {
      rest = rest.slice(filter[0].length);
      continue;
    }
    const token = TOKEN.exec(rest)[0];
    if (token.startsWith('-')) return `flag ${token} is not allowed (only -t "name")`;
    if (!isTestFile(token)) return `${token} is not a src/**/*.test.ts(x) path`;
    paths += 1;
    rest = rest.slice(token.length);
  }
  return paths === 0 ? 'name at least one src/**/*.test.ts(x) file' : null;
}
