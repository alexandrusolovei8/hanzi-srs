/**
 * Name of the third-party licences file the build writes (scripts/licenses/). Must match
 * LICENSES_FILE there (checked by a test in scripts/); kept in its own file so that Node code can
 * import it without the browser-only `import.meta.env`.
 */
export const LICENSES_FILE_NAME = 'THIRD_PARTY_LICENSES.txt';
