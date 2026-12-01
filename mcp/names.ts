// Deck and file names the server accepts. An allowlist, not a blocklist: letters, digits, space,
// "_" and "-" only, so a name can never hold a path separator, "..", a drive letter, a stream
// (":"), a wildcard or a control character. Pure.
import { err, ok, type Result } from '../src/domain/result.ts';

/** Longest name, in code points. Leaves room for "-NN.csv" well under any path limit. */
export const NAME_MAX_LENGTH = 60;

/** Starts and ends with a letter, digit, "_" or "-"; spaces only inside. */
const ALLOWED = /^[\p{L}\p{N}_-](?:[\p{L}\p{N} _-]*[\p{L}\p{N}_-])?$/u;

/**
 * Device names Windows reserves in every folder, with or without an extension ("CON.csv" is the
 * console). Superscript digits count too.
 */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/iu;

export type NameError =
  | { readonly kind: 'empty' }
  | { readonly kind: 'too-long'; readonly max: number }
  | { readonly kind: 'invalid-characters' }
  | { readonly kind: 'reserved'; readonly name: string };

/** NFC-normalized, trimmed name, or why it is not allowed. */
export function validateName(raw: string): Result<string, NameError> {
  const name = raw.normalize('NFC').trim();
  if (name === '') return err({ kind: 'empty' });
  if (Array.from(name).length > NAME_MAX_LENGTH) {
    return err({ kind: 'too-long', max: NAME_MAX_LENGTH });
  }
  if (!ALLOWED.test(name)) return err({ kind: 'invalid-characters' });
  if (WINDOWS_RESERVED.test(name)) return err({ kind: 'reserved', name });
  return ok(name);
}

export function describeNameError(error: NameError): string {
  switch (error.kind) {
    case 'empty':
      return 'The name is empty.';
    case 'too-long':
      return `The name is longer than ${String(error.max)} characters.`;
    case 'invalid-characters':
      return 'Use only letters, digits, spaces, "_" and "-" (no leading or trailing space).';
    case 'reserved':
      return `"${error.name}" is a reserved device name on Windows.`;
  }
}
