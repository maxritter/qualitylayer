// The documents of a valid task, for the suites about the build on its cards (cards, briefs,
// amendments, a task walked to shipped). A task has three steps and two files each: the Plan
// (`01-plan.md` and `agents/01-plan.md`), Implement (`02-implement.md` and `agents/02-implement.md`,
// whose *Task cards* are the build's) and Verify (`03-verify.md` and `agents/03-verify.md`).
// The Plan holds the problem, the Done means points with their steps and the approach; its agents'
// file holds the request, the contracts between components and the patterns to imitate; the cards
// hold the slices and the program design.

/**
 * A document's text with the frontmatter of `current` and the body of `text`: the CLI wrote the
 * Plan's frontmatter (the task's identity: layout, type, stage, approvals), the suite writes the words.
 */
export function replaceBody(current: string, text: string): string {
  const closing = current.startsWith("---\n") ? current.indexOf("\n---", 4) : -1
  const head = closing < 0 ? "" : `${current.slice(0, closing + 4)}\n\n`
  const own = text.startsWith("---\n") ? text.indexOf("\n---", 4) : -1
  const body = own < 0 ? text : text.slice(own + 4).replace(/^\n+/, "")
  return `${head}${body}`
}

/**
 * The agents' Plan file `text` with the request section of `current` (the words the person gave,
 * quoted by `task start`); a text with no request section is returned as it is.
 */
export function keepRequest(current: string, text: string): string {
  const request = current.match(/^## Your request\n[\s\S]*?(?=\n## |$)/m)?.[0]
  return request === undefined
    ? text
    : text.replace(/^## Your request\n[\s\S]*?(?=\n## |$)/m, request.trimEnd())
}

/** The contract the Plan's agents' file holds and the cards name. */
export const PLAN_CONTRACT = "The build embeds one version constant"
/** A line only the Plan holds: a brief that carries the Plan whole would show it. */
export const PLAN_ONLY_LINE = "- The flag is also accepted as `-v` — every comparable CLI does."
/** The pattern the Plan's agents' file holds for the build to follow. */
export const PATTERN_LINE =
  "- `src/main.ts:1` — flags are matched by plain string comparison; keep it."

/** The Plan of the feature: the problem, two Done means points with their steps, the approach. */
export const TASK_PLAN = `---
title: Add a --version flag
type: feature
stage: plan
layout: three
---

# Plan: a root-level --version flag fed by a build-time constant

## Summary

The build passes the package version into the binary as a constant, and the CLI prints it for \`--version\`. Then the help text names the flag. Each step is checked from the shell.

**Size:** about 2 slices and 3 tasks

**Trust boundary:** none

## Problem

- The CLI has no way to print its own version.
- Users cannot tell which build they are running.

## Done means

Runs as: a script on the built binary

### 1. The binary prints its version.

\`app --version\` prints the semantic version from package.json and exits 0.

| Step | Action | Expected |
|---|---|---|
| A1 | Run the built binary with \`--version\` | it prints exactly the version in package.json and exits 0 |

### 2. An unknown flag still fails.

An unknown flag keeps its exit code.

| Step | Action | Expected |
|---|---|---|
| A2 | Run the built binary with an unknown flag | it exits 1 |

## Scope

### In scope

- The \`--version\` flag.
- One help line.

### Out of scope

- No per-subcommand version output.

## Approach

**Chosen:** The build passes the package version in as one constant; the CLI reads that constant and nothing else.
**Gives:** Users and scripts can tell which build runs.
**Costs:** One more define in the build script.

- **The build carries the version.** \`scripts/build.ts\` passes it in as a define.
- **The CLI prints it.** \`src/main.ts\` answers \`--version\` before any subcommand.

## Decisions made for you

${PLAN_ONLY_LINE}

## Decided with you

<!-- ql:decided-by-you -->
<!-- /ql:decided-by-you -->

## Reviews

<!-- ql:reviews -->
<!-- /ql:reviews -->
`

/** The words the person gave, for the agents' Plan file `task start` writes. */
export const TASK_REQUEST = "add a --version flag"

/**
 * The Plan's agents' file: the request, the contracts between components, the code to imitate, how to
 * start and test, and the project checks the build and Verify run.
 */
export const TASK_PLAN_AGENTS = `# For agents: a root-level --version flag

## Your request

> ${TASK_REQUEST}

## Contracts

### ${PLAN_CONTRACT}

The build passes the package version in as one constant; the CLI reads that constant and nothing else.

## Code to imitate

${PATTERN_LINE}

## Start and test

Run \`bun test\` for the suite and \`bun test tests/version.test.ts\` for one file.

## Checks

**Project checks:** \`bun test\`

## Proven before the gate

Nothing new: everything this design uses already runs in this repository.
`

/** The numbered questions a Plan hands its research helpers, in the agents' file. */
export const TASK_QUESTIONS = `## Questions for helpers

1. **How does the CLI parse its arguments today?** Start at the entry point.
2. **Where is version information available at build time today?** Look at the build script.

**Key context pointers:**

- \`src/main.ts\`
- \`scripts/build.ts\`
`

/** The program design the build session adds to Implement's file: the H3s the first card names. */
export const TASK_PROGRAM_DESIGN = `## Program design

### The build passes the version in as a define

\`\`\`ts
declare const APP_VERSION: string
\`\`\`

### One constant, one branch in the dispatch

\`\`\`ts
export function version(): string
\`\`\`
`

/**
 * The cards of the feature, as the build session writes them in Implement's agents' file: two
 * slices of three tasks, each slice with its file tree and Validation, then one card per task; the
 * *Proof order* names the slice after which each Done means step can first run.
 */
export const TASK_CARDS = `# For agents: a root-level --version flag · the build

## Task cards

### Slice 1: The binary prints its version

After this slice \`app --version\` prints the package version and exits 0.

\`\`\`diff
 scripts/build.ts        ~ passes the version as a define
+src/version.ts          + version()
 src/main.ts             ~ --version branch
\`\`\`

- [ ] T1 Embed the version at build time
- [ ] T2 Print it on --version

**Validation:** automated: \`bun test\` · manual: run the built binary with --version

### Slice 2: The help text lists the flag

After this slice \`app --help\` documents --version.

\`\`\`diff
 src/main.ts             ~ one usage line
\`\`\`

**Depends on:** Slice 1

- [ ] T3 Document the flag

**Validation:** automated: \`bun test\` · manual: read the help output once

#### T1
- **Objective:** Pass the package version into the binary as a constant.
- **Design:** "The build passes the version in as a define", "${PLAN_CONTRACT}"
- **Files:** \`scripts/build.ts\`, \`src/version.ts\`, \`tests/version.test.ts\`
- **Test first:** \`tests/version.test.ts\` expects \`version()\` to equal the package version; fails because the module does not exist.
- **Done when:**
  - \`version()\` returns the package version
  - verify: \`bun test tests/version.test.ts\`

#### T2
- **Objective:** Add the branch to the dispatch.
- **Design:** "One constant, one branch in the dispatch"
- **Files:** \`src/main.ts\`, \`tests/cli.test.ts\`
- **Test first:** \`tests/cli.test.ts\` runs the CLI with --version and expects the version on stdout; fails with "unknown command".
- **Done when:**
  - the flag prints the version and exits 0
  - verify: \`bun test tests/cli.test.ts\`

#### T3
- **Objective:** Add one usage line.
- **Files:** \`src/main.ts\`
- **Trivial:** \`tests/cli.test.ts\` already snapshots the help text.
- **Done when:**
  - the help text names --version
  - verify: \`bun test tests/cli.test.ts\`

## Proof order

- A1 · after slice 1
- A2 · after slice 2

## Notes
`

// ---------------------------------------------------------------- a bug-fix task
// A bug's Plan and cards: What breaks and Why in the Plan, Done means steps with the column of what
// shows the bug before the fix, the fix as its Approach, and the reproduce, fix and gate cards.

/**
 * A feature Plan whose Done means are these outcomes, numbered in order, one step each (A1, A2 …).
 * The words are the point's heading; the step runs the point on the built binary.
 */
export function planWithDoneMeans(points: string[], plan: string = TASK_PLAN): string {
  const written = points
    .map(
      (point, i) =>
        `### ${i + 1}. ${point}\n\n| Step | Action | Expected |\n|---|---|---|\n| A${i + 1} | Run the built binary for point ${i + 1} | ${point.replace(/\.$/, "")} |\n`,
    )
    .join("\n")
  return plan.replace(
    /(## Done means\n\nRuns as: [^\n]*\n\n)[\s\S]*?(?=## Scope)/,
    `$1${written}\n`,
  )
}

// ---------------------------------------------------------------- a small change

/** The Plan of a small change: one slice and two tasks. */
export const TASK_PLAN_SMALL = TASK_PLAN.replace(
  "about 2 slices and 3 tasks",
  "about 1 slice and 2 tasks",
)

/** A first look of two files in one area, as the Findings of the Plan's agents' file hold it. */
export const TASK_FIRST_LOOK = `## Findings

| Where | Why |
|---|---|
| src/main.ts:12 | the dispatch |
| src/version.ts:3 | the version |
`

/** The cards of a small change: the first slice alone, and the second step after it. */
export const TASK_CARDS_SMALL = TASK_CARDS.replace(/### Slice 2:[\s\S]*?(?=#### T1)/, "")
  .replace(/#### T3[\s\S]*?(?=## Proof order)/, "")
  .replace("- A2 · after slice 2", "- A2 · after slice 1")
