# For agents: a root-level --version flag · the build

## Task cards

### Slice 1: The binary prints its version

After this slice `app --version` prints the package version and exits 0.

```diff
 scripts/build.ts        ~ passes the version as a define
+src/version.ts          + version()
 src/main.ts             ~ --version branch
```

- [ ] T1 Embed the version at build time
- [ ] T2 Print it on --version

**Validation:** automated: `bun test` · manual: run the built binary with --version

### Slice 2: The help text lists the flag

After this slice `app --help` documents --version.

```diff
 src/main.ts             ~ one usage line
```

**Depends on:** Slice 1

- [ ] T3 Document the flag

**Validation:** automated: `bun test` · manual: read the help output once

#### T1
- **Objective:** Pass the package version into the binary as a constant.
- **Design:** "The build passes the version in as a define", "The build embeds one version constant"
- **Files:** `scripts/build.ts`, `src/version.ts`, `tests/version.test.ts`
- **Test first:** `tests/version.test.ts` expects `version()` to equal the package version; fails because the module does not exist.
- **Done when:**
  - `version()` returns the package version
  - verify: `bun test tests/version.test.ts`

#### T2
- **Objective:** Add the branch to the dispatch.
- **Design:** "One constant, one branch in the dispatch"
- **Files:** `src/main.ts`, `tests/cli.test.ts`
- **Test first:** `tests/cli.test.ts` runs the CLI with --version and expects the version on stdout; fails with "unknown command".
- **Done when:**
  - the flag prints the version and exits 0
  - verify: `bun test tests/cli.test.ts`

#### T3
- **Objective:** Add one usage line.
- **Files:** `src/main.ts`
- **Trivial:** `tests/cli.test.ts` already snapshots the help text.
- **Done when:**
  - the help text names --version
  - verify: `bun test tests/cli.test.ts`

## Proof order

- A1 · after slice 1
- A2 · after slice 2

## Notes
