---
title: Add a --version flag
type: feature
stage: plan
layout: three
---

# Plan: a root-level --version flag fed by a build-time constant

## Summary

The build passes the package version into the binary as a constant, and the CLI prints it for `--version`. Then the help text names the flag. Each step is checked from the shell.

**Size:** about 2 slices and 3 tasks

**Trust boundary:** none

## Problem

- The CLI has no way to print its own version.
- Users cannot tell which build they are running.

## Done means

Runs as: a script on the built binary

### 1. The binary prints its version.

`app --version` prints the semantic version from package.json and exits 0.

| Step | Action | Expected |
|---|---|---|
| A1 | Run the built binary with `--version` | it prints exactly the version in package.json and exits 0 |

### 2. An unknown flag still fails.

An unknown flag keeps its exit code.

| Step | Action | Expected |
|---|---|---|
| A2 | Run the built binary with an unknown flag | it exits 1 |

## Scope

### In scope

- The `--version` flag.
- One help line.

### Out of scope

- No per-subcommand version output.

## Approach

**Chosen:** The build passes the package version in as one constant; the CLI reads that constant and nothing else.
**Gives:** Users and scripts can tell which build runs.
**Costs:** One more define in the build script.

- **The build carries the version.** `scripts/build.ts` passes it in as a define.
- **The CLI prints it.** `src/main.ts` answers `--version` before any subcommand.

## Decisions made for you

- The flag is also accepted as `-v` — every comparable CLI does.

## Decided with you

<!-- ql:decided-by-you -->
<!-- /ql:decided-by-you -->

## Reviews

<!-- ql:reviews -->
<!-- /ql:reviews -->
