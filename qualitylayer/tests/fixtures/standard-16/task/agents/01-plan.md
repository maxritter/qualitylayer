# For agents: a root-level --version flag

## Your request

> add a --version flag

## Contracts

### The build embeds one version constant

The build passes the package version in as one constant; the CLI reads that constant and nothing else.

## Code to imitate

- `src/main.ts:1` — flags are matched by plain string comparison; keep it.

## Start and test

Run `bun test` for the suite and `bun test tests/version.test.ts` for one file.

## Checks

**Project checks:** `bun test`

## Proven before the gate

Nothing new: everything this design uses already runs in this repository.
