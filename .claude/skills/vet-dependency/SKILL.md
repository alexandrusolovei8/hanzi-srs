---
description: Vet an npm package before adding it as a dependency. Read-only report with a recommendation (install, wait or reject).
argument-hint: <npm-package-name>
disable-model-invocation: true
allowed-tools: Bash(npm view *) WebSearch
---

# Vet npm dependency: `$0`

Produce a read-only vetting report for the npm package `$0` so the user can decide whether to add it.
You inform; the user decides.

## Hard rules

- **Read-only.** Run only `npm view` and web search/fetch. Never run `npm install`, `npm i`, `npx`,
  `npm audit`, `npm pack` or any other command, and never create, edit or delete files.
- **Validate the argument first.** If `$0` is empty, or does not match
  `^(@[a-z0-9-~][a-z0-9-._~]*/)?[a-z0-9-~][a-z0-9-._~]*$`, stop and ask for a valid package name.
  Never put an unvalidated argument into a shell command.
- **Cite every fact** with its source (`npm view` field or URL). If you cannot find something, write
  "unknown" — never guess.

## 1. Project context (read, don't modify)

Read `package.json` (`engines`, `dependencies`, `devDependencies`) and `.nvmrc` to get the project's
Node, TypeScript, React and Vite versions. Read the "Dependencies" section of `CLAUDE.md` for known pins.

## 2. Registry data

```sh
npm view $0 version license dependencies peerDependencies peerDependenciesMeta engines deprecated dist.unpackedSize repository.url homepage --json
npm view $0 scripts --json
npm view $0 time --json
npm view $0 maintainers --json
```

From `scripts`, report `preinstall`, `install` and `postinstall` (all three run on install).
From `time`, take the publish date of the latest version and the dates of recent releases.

## 3. Web research

- **Security advisories:** GitHub Advisory Database / OSV / Snyk for `$0` — known CVEs and whether the
  latest version is affected.
- **Bundle size:** min + gzip from bundlephobia or pkg-size.dev, and whether it is tree-shakeable / ESM.
- **Maintenance:** repository last commit, release cadence, open issues, number of maintainers,
  deprecation or archive notices.

## 4. Checks and warnings

- **Fresh release:** warn if the latest version was published less than 14 days ago (compare with
  today's date) and name the newest version that is at least 14 days old.
- **Compatibility:** warn if `engines` or `peerDependencies` exclude the project's Node, TypeScript,
  React or Vite versions, or conflict with the pins in `CLAUDE.md`.
- **Install scripts:** warn on any `preinstall` / `install` / `postinstall`.
- **License:** flag anything that is not permissive (MIT, ISC, BSD, Apache-2.0) or is missing.

## 5. Output

Answer in the user's conversation language.

1. A table: field · value · source · status (OK / ⚠ / ✕) for latest version, publish date, license,
   dependencies (count + names), peerDependencies, engines, install scripts, advisories, bundle size,
   maintenance.
2. **Recommendation:** exactly one of **install**, **wait** or **reject**, with the reason in 1–3 lines,
   and the best alternative (another package, a native API or writing it in-house).
3. If the recommendation is install, give the exact-version command **for the user to run**
   (`npm install --save-exact $0@<version>`, add `-D` for dev tools; never run it yourself) and a
   draft "Why:" paragraph for the commit body (CLAUDE.md requires justifying every new runtime
   dependency).
