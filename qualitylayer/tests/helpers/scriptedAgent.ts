// The scripted agent: the test double for a real coding agent in every e2e suite. It obeys the
// replies of the three steps: starts the task at Plan, writes the Plan and its agents' file, drafts
// it and opens its gate, waits for the person's approval, stops where the planning session stops
// (`stop: implement`), takes the build as the user would (`build start`), writes the cards there,
// ticks their boxes, proves the Done means steps on the built tree, declares the build ready, runs
// the checks, records the security pass and the judge's iterations, and fills the Verify document
// before the final approval.

import { appendFile, mkdir } from "node:fs/promises"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import { agentFileOf, NAMES } from "../../src/core/docs/names.ts"
import { keepOwnChanges, recordEdits } from "../../src/core/git/session-edits.ts"
import { resolveRepo, taskRuntimeDir } from "../../src/core/paths.ts"
import { realCtx } from "../../src/ctx.ts"
import { readCardsParsed, writeCardsFile } from "./cardFiles.ts"
import { approveInCockpit } from "./cockpit.ts"
import { iterationBlock } from "./fixtures.ts"
import { completeResearchFixture } from "./researchFixture.ts"
import {
  keepRequest,
  planWithDoneMeans,
  replaceBody,
  TASK_CARDS,
  TASK_PLAN,
  TASK_PLAN_AGENTS,
} from "./taskDocs.ts"
import type { RunResult, TmpRepo } from "./tmpRepo.ts"

export { planWithDoneMeans }

export type AgentStep = { command: string[]; result: RunResult }

/** Output handoffs must stay within the fixture that owns this scripted run. */
export function fixtureOutputPath(
  repo: Pick<TmpRepo, "root">,
  value: unknown,
  label: string,
): string {
  if (typeof value !== "string" || !isAbsolute(value))
    throw new Error(`Missing absolute fixture ${label}`)
  const path = resolve(value)
  const within = relative(resolve(repo.root), path)
  if (within === ".." || within.startsWith(`..${sep}`) || isAbsolute(within))
    throw new Error(`Fixture ${label} escapes its owned root`)
  return path
}

export type AgentTrace = {
  steps: AgentStep[]
  taskSlug: string
  final: RunResult
  /** Phases seen, in order, without repeats of the same phase in a row. */
  phases: string[]
}

/** `leave`: the agent walks away from the open gate, as after a wait timeout. */
export type GateAnswer = "approve" | { changes: string } | "external" | "leave"

/** Walk away from the Plan gate: a task waiting for its review. */
export const leaveAtPlan = (target: string): GateAnswer =>
  target === NAMES.plan ? "leave" : "approve"

export type ScriptedAgentOptions = {
  /**
   * The answer surface; the App unless a scenario picks the terminal, or `saved` to start with no
   * flag and follow what Settings saved. A start with nothing chosen would first ask where to
   * answer, which a scripted agent does not answer.
   */
  answers?: "app" | "terminal" | "saved"
  type?: "feature" | "bugfix"
  /** The task ends at its Plan with a ready prompt (`task handback`). */
  handback?: string
  /** Classify the task as one with a user interface, while the Plan is written. */
  ui?: boolean
  /** Decide a gate (`01-plan.md` or `final`): called with the target and how often it was opened before. Default: approve. */
  gate?: (target: string, nth: number) => GateAnswer
  /** For `external` gates: someone else (the App) decides while `wait` blocks. */
  onExternalGate?: (target: string) => Promise<void>
  /** Continue through the Implement stop into the build, as the user's `build start`. */
  build?: boolean
  /** Verification results per iteration; default: pass. */
  verify?: boolean[]
  /** A note the judge adds to a failing round, beside its failed item. */
  judgeNote?: string
  /** A real environment blocker in the recorded acceptance evidence instead of a code failure. */
  environmentBlocker?: string
  /** How many items each failing round fails, in order (1 to 3; default 1). */
  judgeFailures?: number[]
  /** The judge records Done means step A1 as one only the person can confirm (`[USER]`), not a pass. */
  onlyYou?: boolean
  /**
   * The judge adds a missing test, as the independent reviewer does: `tests/judge-added-<n>.test.ts`,
   * written beside its verdicts and left for the round to commit.
   */
  judgeAddsTest?: boolean
  /** Legacy fixture option: the final App approval itself accepts the displayed open items. */
  cap?: "accept"
  /** Run the build from this checkout instead of the repo root. */
  buildCwd?: string
  /** Stop once this label is reached (before acting on it); "quality" is the pass before the judge. */
  stopAt?: string
  /**
   * Called each time the walk stands at a label, before it acts on it, with the label `stopAt`
   * names (`stop:implement` for the stop before the build, `done` once the task is shipped) and the
   * trace so far. A caller that wants the state at several stops keeps a copy there, instead of
   * stopping at each and resuming with a bare `next`.
   */
  onLabel?: (label: string, trace: AgentTrace) => Promise<void>
  /** The numbered questions for helpers (under *Questions for helpers* in the Plan's agents' file) instead of none. */
  researchQuestions?: string
  /** The cards the build session writes instead of the fixture's two slices. */
  cards?: string
  /** The Plan the agent writes instead of the fixture's (its steps and approach live there). */
  plan?: string
  /** The Plan's agents' file the agent writes instead of the fixture's (its project checks and contracts live there). */
  planAgents?: string
  /** The `task override` words the user said while the Plan was written, such as `+security`. */
  overrides?: string[]
  /** What the security helper finds: nothing (default), or one High and one Medium finding. */
  security?: "clean" | "severe"
  /** The answer the agent gives each of the person's comments with a decision for changes. */
  commentAnswer?: string
  /** What the agent edits for changes asked at the final review; by default it only answers them. */
  onChanges?: (root: string, slug: string) => Promise<void>
  /** The size the agent states while the Plan is written; `full` by default. */
  profile?: "small" | "full"
  /** The Plan's agents' file accepts a new dependency under Risks, which calls the second opinion on the change. */
  risky?: boolean
  maxSteps?: number
  /** More arguments for the task's start, such as `--terminal`. */
  startArgs?: string[]
  /** Extra environment for every command, such as the agent's own session id. */
  env?: Record<string, string>
  /** What the agent runs once the build is declared ready, instead of the reply's `then_do` (such as `verify judge`). */
  afterBuild?: string[]
}

export const SECURITY_CLEAN = "### Security\n\n**Result:** done · nothing severe in the change\n"
export const SECURITY_SEVERE = [
  "### Security",
  "",
  "**Result:** fixes needed · 1 high, 1 medium",
  "**Boundaries:** the version flag (CLI argument to the binary)",
  "- [ ] S1 high · src/main.ts:4 · an unknown flag is written unchecked · reach: any caller · fix: refuse it",
  "- S2 medium · src/main.ts:9 · the version line keeps a local path · listed",
  "",
].join("\n")
export const SECURITY_RECHECK =
  "### Security re-check\n\n**Result:** done · S1 is fixed\n- S1 fixed · the flag is refused now\n"

/** The commands a Verify reply names to record the project checks before a judge is assigned. */
export const CHECK_COMMANDS: readonly string[] = [
  "qualitylayer verify --json",
  "qualitylayer check all",
  "qualitylayer check all --recorded-tree",
]

/** Turn a `then_do` command line into binary args (drops the leading "qualitylayer"). */
export function commandArgs(line: string): string[] {
  const tokens = line.match(/"[^"]*"|\S+/g) ?? []
  const parts = tokens.map((t) => (t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t))
  return parts[0] === "qualitylayer" ? parts.slice(1) : parts
}

/**
 * The command a reply points to: its `then_do`, else its `next`. A `then_do` that is prose (a reply that
 * hands over notes to answer) is no command, so the scripted agent takes the reply's `next`.
 */
export function replyCommand(reply: Record<string, unknown>): string | undefined {
  return [reply.then_do, reply.next].find(
    (line): line is string => typeof line === "string" && line.startsWith("qualitylayer "),
  )
}

/** Consume the gate's decision in its exact fixture task without legacy `wait` polling. */
const isPendingGateMessage = (message: string): boolean =>
  message.includes("the gate is open") ||
  message.includes("reviewers are at work") ||
  message.includes("the person reviews and approves")

export async function waitForGateDecision(
  run: (args: string[]) => Promise<RunResult>,
  taskSlug: string,
  waiting: RunResult,
  externalDone?: () => boolean,
): Promise<RunResult> {
  if (!taskSlug || typeof waiting.json.then_do !== "string")
    throw new Error("The fixture gate supplied no task-bound wait command")
  const args = commandArgs(waiting.json.then_do)
  if (args[0] === "wait" || args[0] === "next" || (args[0] === "gate" && args[1] === "wait")) {
    const deadline = Date.now() + 30_000
    let settleBy: number | undefined
    let askedGate = false
    for (;;) {
      const next = await run(["next", "--task", taskSlug])
      const stage = String(next.json.step ?? "")
      const message = String(next.json.message ?? "")
      const moves = ((next.json.moves as { command?: string }[] | undefined) ?? []).map((m) =>
        String(m.command ?? ""),
      )
      if (stage === "implement" || moves.some((c) => c.includes("build start"))) {
        return {
          ...next,
          json: {
            ...next.json,
            decision: "approved",
            stop: "implement",
            next: "qualitylayer next",
          },
        }
      }
      if (stage === "shipped" || moves.some((c) => c.includes("qualitylayer ship"))) {
        return {
          ...next,
          json: { ...next.json, decision: "approved", done: true, next: "qualitylayer ship" },
        }
      }
      const pending = Boolean(next.json.waiting_for) || isPendingGateMessage(message)
      // Approval can clear the pending gate before the next read shows Implement.
      // A Plan read during that handoff says nothing about the person's decision.
      const actionRunning = externalDone !== undefined && externalDone() !== true
      if (actionRunning || (pending && externalDone === undefined && Date.now() < deadline)) {
        await Bun.sleep(100)
        continue
      }
      // The App's action has finished: the agent asks `gate wait` for the decision, as a real agent
      // does, rather than inferring it from `next` (which can lag a recorded decision under load).
      if (externalDone?.() === true && !askedGate) {
        askedGate = true
        const decided = await run(["gate", "wait", "--wait-seconds", "30", "--json"])
        const decision = String(decided.json.decision ?? "")
        // The final approval closed the task: the wait names its closing step.
        if (decision === "approved" && decided.json.target === "final")
          return { ...decided, json: { ...decided.json, done: true, next: "qualitylayer ship" } }
        if (decision === "approved")
          return {
            ...decided,
            json: {
              ...decided.json,
              decision: "approved",
              stop: "implement",
              next: "qualitylayer next",
            },
          }
        if (decision === "changes" || decision === "comments")
          return { ...decided, json: { ...decided.json, next: "qualitylayer next" } }
      }
      // Still undecided after the App's action: `next` once more applies whatever it recorded.
      if (pending && externalDone?.() === true) {
        settleBy ??= Date.now() + 10_000
        if (Date.now() < settleBy) {
          await Bun.sleep(100)
          continue
        }
      }
      return {
        ...next,
        json: { ...next.json, decision: "changes", next: "qualitylayer next" },
      }
    }
  }
  return run([...args, "--task", taskSlug])
}

export async function waitForExternalGate(
  run: (args: string[]) => Promise<RunResult>,
  taskSlug: string,
  waitingReply: RunResult,
  externalAction: () => Promise<void> | undefined,
): Promise<RunResult> {
  let aborted = false
  const waiting = waitForGateDecision(run, taskSlug, waitingReply, () => aborted)
  // Observe a failed spawn while the App's action is pending. The original wait still rejects below.
  void waiting.catch(() => {})
  try {
    const action = externalAction()
    if (action) {
      await action
      aborted = true
    }
  } catch (cause) {
    aborted = true
    throw cause
  }
  return waiting
}

/** Flat frontmatter of a document, values as raw strings. */
export function frontmatterOf(markdown: string): Record<string, string> {
  const fields: Record<string, string> = {}
  const lines = markdown.split("\n")
  if (lines[0] !== "---") return fields
  for (const line of lines.slice(1)) {
    if (line === "---") break
    const match = line.match(/^([A-Za-z0-9_-]+): ?(.*)$/)
    if (match?.[1] !== undefined) fields[match[1]] = match[2] ?? ""
  }
  return fields
}

export function taskFolder(root: string, slug: string): string {
  return join(root, "docs", "plans", slug)
}

/** A task's Plan file, its identity file. */
export function planPath(root: string, slug: string): string {
  return join(taskFolder(root, slug), NAMES.plan)
}

// ---------------------------------------------------------------------------- the feature's documents

/** What a risky scripted Plan accepts, in its agents' file under Risks: a risk factor the flow reads. */
export const SCRIPTED_RISK = "A new dependency on the tokenizer crate"

/** The Plan the scripted agent writes for a feature. */
export const SCRIPTED_PLAN = TASK_PLAN

/** The cards the scripted agent writes for a feature: the fixture's two slices. */
export const SCRIPTED_CARDS = TASK_CARDS

// ---------------------------------------------------------------------------- the bug's documents

/** A bug's Plan: what breaks, why, the one Done means step with its before and after, and the fix. */
export const BUG_PLAN = `---
title: Unknown flags exit 0
type: bugfix
stage: plan
layout: three
---

# Plan: propagate the exit code

## Summary

An unknown flag prints an error but exits 0, because the dispatch drops the handler's result. The fix returns that result to the process.

**Size:** about 1 slice and 3 tasks

**Trust boundary:** none

## What breaks

| | |
|---|---|
| When | the CLI runs with a flag it does not know |
| Today | it prints an error and exits 0 |
| Expected | it exits 1 |
| Must keep working | known flags still exit 0 |

## Why

The dispatch ignores what the handler returns, so the process exits 0 whatever happened.

\`\`\`mermaid
flowchart LR
  Flag[unknown flag] --> Handler[handler returns 1] --> Dispatch[result dropped] --> Exit[exit 0]
\`\`\`

## Done means

Runs as: a script on the built binary

### 1. The shell sees the failure.

\`app --nope\` exits 1 and known flags still exit 0.

| Step | Action | Before the fix | After the fix |
|---|---|---|---|
| A1 | Run \`app --nope\` and read the exit code | it exits 0 | it exits 1, and known flags still exit 0 |

## Scope

### In scope

- The exit code of the dispatch.

### Out of scope

- No change to the error text.

## Approach

**Chosen:** Return the handler's exit code from the dispatch and pass it to the process.
**Gives:** The shell sees the failure.
**Costs:** Nothing else changes.

## Decided with you

<!-- ql:decided-by-you -->
<!-- /ql:decided-by-you -->

## Reviews

<!-- ql:reviews -->
<!-- /ql:reviews -->
`

/** A bug's Plan, the agents' file: the request, the cause in code and how it was traced, the checks. */
export const BUG_PLAN_AGENTS = `# For agents: propagate the exit code

## Your request

> unknown flags exit 0

## Root cause in code

\`src/main.ts:1\` ignores the handler's result, high confidence:

\`\`\`ts
handler(args) // result ignored, process exits 0
\`\`\`

## Investigation

Traced from the shell's \`$?\` back through the entry point; \`scripts/build.ts:1\` propagates its exit code correctly, which is the working example this was compared with.

## Code to imitate

- \`scripts/build.ts:1\` — propagates its exit code; the dispatch follows it.

## Start and test

Run \`bun test\` for the suite and \`bun test tests/exit.test.ts\` for the reproducing test.

## Checks

**Project checks:** \`bun test\`
`

/** A bug's cards: three roles, reproduce, fix and the quality gate. */
export const BUG_CARDS = `# For agents: propagate the exit code · the build

## Task cards

### Slice 1: An unknown flag exits 1

After this slice the shell sees the failure.

\`\`\`diff
 src/main.ts             ~ returns the handler's code
+tests/exit.test.ts      + the reproducing test
\`\`\`

- [ ] T1 Reproduce the lost exit code
- [ ] T2 Return the handler's code
- [ ] T3 Quality gate

**Validation:** automated: \`bun test\` · manual: check \`$?\` in a shell

#### T1
- **Role:** reproduce
- **Objective:** A test that runs the CLI with an unknown flag and expects exit 1.
- **Files:** \`tests/exit.test.ts\`
- **Test first:** this task is the failing test; it fails today with exit 0.
- **Done when:**
  - the test fails with the symptom
  - verify: \`bun test tests/exit.test.ts\`

#### T2
- **Role:** fix
- **Objective:** Pass the handler result to the process exit code.
- **Files:** \`src/main.ts\`
- **Test first:** T1's reproducing test turns green.
- **Done when:**
  - the unknown flag exits 1
  - verify: \`bun test tests/exit.test.ts\`

#### T3
- **Role:** quality-gate
- **Objective:** Known flags still exit 0; the full suite passes.
- **Files:** \`tests/exit.test.ts\`
- **Trivial:** \`tests/exit.test.ts\` covers the anti-regression case.
- **Done when:**
  - the full suite passes
  - verify: \`bun test\`

## Proof order

- A1 · after slice 1

## Notes
`

// ---------------------------------------------------------------------------- the documents' helpers

/** The questions section of a Plan's agents' file: the numbered questions and the pointers. */
const questionsBlock = (questions: string) =>
  `## Questions for helpers\n\n${questions.trim()}\n\n**Key context pointers:**\n\n- \`src/main.ts\`\n- \`scripts/build.ts\`\n`

/**
 * Replace the Plan's body, keeping the frontmatter the CLI wrote (the task's identity), and, when
 * `agents` is given, the Plan's agents' file with the request the person gave kept.
 */
export async function writePlanBody(
  root: string,
  slug: string,
  template = SCRIPTED_PLAN,
  agents?: string,
): Promise<void> {
  const path = planPath(root, slug)
  await Bun.write(path, replaceBody(await Bun.file(path).text(), template))
  if (agents !== undefined) {
    const agentsPath = join(taskFolder(root, slug), agentFileOf("plan"))
    const current = (await Bun.file(agentsPath).exists()) ? await Bun.file(agentsPath).text() : ""
    await Bun.write(agentsPath, keepRequest(current, agents))
  }
}

/** A trivial passing test, so the Plan's `bun test` project check is green in the fixture repo. */
const PASSING_TEST = 'import { test } from "bun:test"\n\ntest("built", () => {})\n'

/** Verify's people's file with the agent's sections written over the template's guidance. */
function writeVerifyBody(template: string): string {
  const sections: Record<string, string> = {
    // One sentence, then a release-note line per change the user sees, as the template asks.
    Why: "The CLI could not say which build runs, so users could not report one.\n\n- `app --version` prints the version.",
  }
  let text = template
  for (const [heading, body] of Object.entries(sections))
    text = text.replace(
      new RegExp(`<!-- optional section "${heading}"[^\\n]*-->`),
      () => `## ${heading}\n\n${body}`,
    )
  return text
}

/** The agents' file of Verify, from the template the reply carries: what ships. */
async function writeVerifyAgents(reply: Record<string, unknown>): Promise<void> {
  if (typeof reply.agents_document !== "string" || typeof reply.agents_template !== "string") return
  await Bun.write(
    reply.agents_document,
    reply.agents_template.replace(
      /(## Ship steps\n\n)<!-- fill:[\s\S]*?-->/,
      "$1The branch goes to main. The push and the merge stay with the release session.",
    ),
  )
}

/**
 * The Verify files a `final` reply names, with the agent's sections written over the template's
 * guidance: what a person's agent does before the person approves the change.
 */
export async function fillVerify(reply: Record<string, unknown>): Promise<void> {
  if (reply.phase !== "final" || typeof reply.description_file !== "string")
    throw new Error(`fillVerify needs a final reply: ${JSON.stringify(reply).slice(0, 300)}`)
  await Bun.write(
    reply.description_file,
    writeVerifyBody(await Bun.file(reply.description_file).text()),
  )
  await writeVerifyAgents(reply)
}

/** Whether a document still holds the template's guidance: the agent has not written it yet. */
const unwritten = (text: string): boolean => text.includes("<!-- fill:")

export async function runAgent(
  repo: TmpRepo,
  problem: string,
  options: ScriptedAgentOptions = {},
): Promise<AgentTrace> {
  if (typeof repo.home === "string") {
    const cfgPath = join(repo.home, ".qualitylayer", "config.json")
    const existingCfg = (await Bun.file(cfgPath).exists())
      ? ((await Bun.file(cfgPath).json()) as Record<string, unknown>)
      : {}
    if (existingCfg.independentReview === undefined || existingCfg.securityScans === undefined) {
      await mkdir(join(repo.home, ".qualitylayer"), { recursive: true })
      await Bun.write(
        cfgPath,
        JSON.stringify({
          ...existingCfg,
          ...(existingCfg.independentReview === undefined
            ? { independentReview: { enabled: true, mode: "always" } }
            : {}),
          ...(existingCfg.securityScans === undefined ? { securityScans: { enabled: true } } : {}),
        }),
      )
    }
  }
  const steps: AgentStep[] = []
  const phases: string[] = []
  const gateCounts = new Map<string, number>()
  let taskSlug = ""
  let cwd = repo.repo
  let verifyRuns = 0
  let failedRuns = 0
  let sliceCommits = 0
  let fixes = 0
  const bugfix = options.type === "bugfix"

  const run = async (args: string[]): Promise<RunResult> => {
    const result = await repo.run(args, {
      cwd,
      ...(options.env !== undefined ? { env: options.env } : {}),
    })
    steps.push({ command: args, result })
    return result
  }
  const done = (final: RunResult): AgentTrace => ({ steps, taskSlug, final, phases })
  const finishHelpers = async (data: Record<string, unknown>): Promise<void> => {
    for (const helper of (data.helpers ?? (data.helper ? [data.helper] : [])) as {
      id?: string
    }[]) {
      if (helper.id === undefined) continue
      const result = await run(["progress", "done", "--agent", helper.id])
      if (result.json.ok !== true)
        throw new Error(`Scripted helper completion was refused: ${result.stdout}`)
    }
  }

  const LEFT: RunResult = { code: 0, stdout: "", stderr: "", json: { ok: false, left: true } }

  const answerGate = async (target: string, waitingReply: RunResult): Promise<RunResult> => {
    const nth = gateCounts.get(target) ?? 0
    gateCounts.set(target, nth + 1)
    const answer = options.gate?.(target, nth) ?? "approve"
    if (answer === "leave") return LEFT
    if (answer === "external") {
      const outcome = await waitForExternalGate(run, taskSlug, waitingReply, () =>
        options.onExternalGate?.(target),
      )
      // A passage comment can wake the Plan wait before the App records its decision.
      // The external action has now finished, so wait for that decision before revising.
      if (target === NAMES.plan && outcome.json.decision === "comments")
        return waitForGateDecision(run, taskSlug, waitingReply)
      return outcome
    }
    // The user's Approve is the App's button; an agent's own command cannot press it.
    if (answer === "approve") {
      const approved = await approveInCockpit(repo, { slug: taskSlug || undefined })
      if (approved.status !== 200)
        throw new Error(
          `Scripted approval refused (${approved.status}): ${JSON.stringify(approved.json)}`,
        )
    } else await run(["gate", "decide", "changes", answer.changes])
    return waitForGateDecision(run, taskSlug, waitingReply)
  }

  /** The cards the build names: every file its tasks touch. */
  const approvedFiles = async (root: string): Promise<string[]> => {
    const cards = await readCardsParsed(join(taskFolder(root, taskSlug), agentFileOf("implement")))
    return cards.slices.flatMap((slice) => slice.tasks.flatMap((task) => task.files))
  }

  /** The real edits made by this fixture stand in for its native PostToolUse attribution. */
  const attributeWrites = async (root: string, files: string[]): Promise<void> => {
    const approved = new Set(await approvedFiles(root))
    if (files.some((file) => !approved.has(file)))
      throw new Error("Scripted fix wrote outside approved cards")
    const ctx = realCtx({ env: repo.env, cwd: root })
    const found = await resolveRepo(ctx)
    if (!found.ok) throw new Error("Missing scripted fixture repository")
    await recordEdits(ctx, {
      repo: found.data,
      key: "scripted-fixture-writer",
      task: taskSlug,
      cwd: root,
      paths: files,
    })
  }

  /** A fix changes an actual approved file, reports completion, and commits via git directly (no ql auto-commit). */
  const commitFix = async (
    data: Record<string, unknown>,
    root: string,
    label: string,
  ): Promise<void> => {
    fixes++
    const files = await approvedFiles(root)
    const file = files.includes("src/main.ts")
      ? "src/main.ts"
      : files.find((path) => path.startsWith("src/"))
    if (!file) throw new Error("The scripted fix has no approved source path")
    await appendFile(join(root, file), `// fixed ${fixes}: ${label}\n`)
    await attributeWrites(root, [file])
    await finishHelpers(data)
    await repo.git(["add", "--", file], root)
    await repo.git(["commit", "--quiet", "-m", `fix ${fixes}: ${label}`], root)
  }

  /** The quality pass: each helper records its block, or a fix helper fixes the open findings. */
  const qualityStep = async (data: Record<string, unknown>, root: string): Promise<void> => {
    const { appendToSection } = await import("../../src/core/docs/build-log.ts")
    const path = fixtureOutputPath(repo, data.record_in, "quality record_in")
    if (data.quality_step === "fix") {
      const items = (data.open_items as { id: string }[] | undefined) ?? []
      if (items.length === 0) throw new Error("Scripted quality fix has no actual open findings")
      for (const { id } of items) {
        await Bun.write(path, (await Bun.file(path).text()).replace(`- [ ] ${id} `, `- [x] ${id} `))
      }
      await commitFix(data, root, items.map(({ id }) => id).join(", "))
      return
    }
    const block =
      data.record_as === "### Security re-check"
        ? SECURITY_RECHECK
        : options.security === "severe"
          ? SECURITY_SEVERE
          : SECURITY_CLEAN
    await Bun.write(path, appendToSection(await Bun.file(path).text(), "Security", block))
    await finishHelpers(data)
  }

  /** The person's comments with a decision for changes: taken, and each answered, as the reply asks. */
  const answerComments = async (answer: string): Promise<void> => {
    await run(["comments", "take"])
    const listed = await run(["comments", "list"])
    const ids = ((listed.json.comments as { id?: string }[] | undefined) ?? [])
      .map((comment) => comment.id)
      .filter((id): id is string => typeof id === "string")
    if (ids.length > 0) await run(["comments", "resolve", ...ids, "--answer", answer])
  }

  /** A gate opened beside a running review: reopen once review settles (no legacy `wait` CLI). */
  const settleReviews = async (opened: RunResult, again: string[]): Promise<RunResult> => {
    const reviews = (opened.json.reviews as { point: string; state: string }[] | undefined) ?? []
    if (!reviews.some((review) => review.state === "running")) return opened
    return run(again)
  }

  /** Where an open compass stands, as the step's reply: the text and payload of the step. */
  const openStep = async (compass: Record<string, unknown>): Promise<RunResult> => {
    const moves = (compass.moves as { command: string }[] | undefined) ?? []
    const has = (part: string) => moves.some((move) => move.command.includes(part))
    // An approved Plan whose decision is not applied yet: the build starts it, as the moves say.
    if ((compass.step === "implement" || compass.step === "plan") && has("build start"))
      return options.build === true || compass.step === "implement" ? run(["build", "start"]) : LEFT
    if (typeof compass.step === "string") return run(["brief", compass.step])
    return run(["next"])
  }

  // An empty problem is a new session picking the open task up again: a bare `next`.
  let reply = await run(
    problem === ""
      ? ["next"]
      : [
          "task",
          "start",
          problem,
          "--title",
          problem.split(/\s+/).slice(0, 6).join(" "),
          ...(bugfix ? ["--type", "bug"] : []),
          ...(options.answers === "saved"
            ? []
            : [options.answers === "terminal" ? "--terminal" : "--app"]),
          ...(options.startArgs ?? []),
        ],
  )
  if (problem === "" && reply.json.ok === true && reply.json.task !== null)
    reply = await openStep(reply.json)
  // What the person said with the request: a visible change, and the scaling words.
  if (problem !== "" && reply.json.ok === true) {
    if (options.ui === true) await run(["task", "set", "ui=true"])
    if (options.overrides !== undefined) await run(["task", "override", ...options.overrides])
  }

  for (let i = 0; i < (options.maxSteps ?? 80); i++) {
    const data = reply.json
    if (data.ok !== true) return done(reply)
    if (typeof data.task === "string") taskSlug = data.task
    // A bare read (`next`) names no phase: the step's own reply stands in for it.
    if (data.phase === undefined && data.stop === undefined && data.done !== true) {
      // A read, or a verb that found its work done (`already`): the step's own reply says what is next.
      if (typeof data.step === "string") reply = await openStep(data)
      else if (Array.isArray(data.moves)) reply = await openStep((await run(["next"])).json)
      else return done(reply)
      continue
    }

    const phase = typeof data.stop === "string" ? `stop:${data.stop}` : String(data.phase ?? "")
    if (phases[phases.length - 1] !== phase) phases.push(phase)
    if (options.build === false && ["implement", "verify", "final", "ship"].includes(phase))
      return done(reply)
    // "verify" is the judge's turn; the quality pass before it is "quality"; "fix" is the build's
    // turn again after a failed judgement: the gaps come back to be fixed.
    // The build before its cards is "cards": the cards file still holds the template.
    const cardsUnwritten =
      phase === "implement" &&
      typeof data.record_in === "string" &&
      unwritten(await Bun.file(data.record_in).text())
    const label =
      data.quality_step !== undefined
        ? "quality"
        : cardsUnwritten
          ? "cards"
          : phase === "verify" && data.mode === "fixing" && data.gaps !== undefined
            ? "fix"
            : phase
    await options.onLabel?.(data.done === true ? "done" : label, done(reply))
    if (options.stopAt === label) {
      return done(reply)
    }
    // Verify ended at an exit: its one question is the person's, so the scripted run ends there.
    if (data.exit !== undefined) return done(reply)
    if (data.done === true) return done(reply)

    const command = replyCommand(data)
    const nextArgs = command !== undefined ? commandArgs(command) : ["next"]
    const root = cwd

    if (data.stop === "implement") {
      if (options.build !== true) return done(reply)
      // The user starts Implement in a fresh session: `build start`.
      if (options.buildCwd !== undefined) cwd = options.buildCwd
      reply = await run(["build", "start", "--task", taskSlug])
      continue
    }

    if (phase === "plan") {
      if (options.handback !== undefined) {
        reply = await run(["task", "handback", "scripted handback", "--prompt", options.handback])
        continue
      }
      const plan = String(data.document ?? planPath(root, taskSlug))
      const agents = String(data.agents_document ?? join(root, "docs", agentFileOf("plan")))
      // The Plan is written over the template the task started with, and its agents' file with the
      // request the person gave kept.
      if (unwritten(await Bun.file(plan).text())) {
        await Bun.write(
          plan,
          replaceBody(
            await Bun.file(plan).text(),
            options.plan ?? (bugfix ? BUG_PLAN : SCRIPTED_PLAN),
          ),
        )
        const questions =
          options.researchQuestions !== undefined
            ? `\n${questionsBlock(options.researchQuestions)}`
            : ""
        const agentsText =
          options.planAgents ??
          (bugfix
            ? BUG_PLAN_AGENTS
            : options.risky === true
              ? `${TASK_PLAN_AGENTS}\n## Risks\n\n- ${SCRIPTED_RISK}. Guarded by: \`tests/version.test.ts\`.\n`
              : TASK_PLAN_AGENTS)
        await Bun.write(
          agents,
          keepRequest(await Bun.file(agents).text(), `${agentsText}${questions}`),
        )
        // The scaling the Plan's text asks the agent to state.
        await run(["task", "set", `profile=${options.profile ?? "full"}`])
      }
      // The stop leaves the Plan written before optional research starts.
      await options.onLabel?.("plan-written", done(reply))
      if (options.stopAt === "plan-written") return done(reply)
      if (options.researchQuestions !== undefined) {
        const researched = await completeResearchFixture({
          run,
          sourceRoot: root,
          scratchRoot: repo.root,
          outputPath: (value, label) => fixtureOutputPath(repo, value, label),
        })
        if (researched.json.ok !== true) return done(researched)
      }
      // The Plan's draft starts its review; the gate opens after it.
      let opened = await run(["plan", "draft"])
      if (opened.json.ok !== true) return done(opened)
      const again = ["gate", "open", "plan"]
      opened = await run(again)
      if (opened.json.ok !== true) return done(opened)
      // The other agent's review started with the gate: fold it in, then open the gate again.
      opened = await settleReviews(opened, again)
      if (opened.json.ok !== true) return done(opened)
      let outcome = await answerGate(NAMES.plan, opened)
      // The person asked for changes: the agent revises the Plan, validates it and asks again.
      while (outcome.json.ok === true && outcome.json.decision === "changes") {
        await Bun.write(
          plan,
          `${(await Bun.file(plan).text()).trimEnd()}\n\n<!-- revised after review -->\n`,
        )
        await answerComments(options.commentAnswer ?? "revised the Plan as asked")
        const drafted = await run(["plan", "draft"])
        if (drafted.json.ok !== true) return done(drafted)
        const reopened = await settleReviews(await run(again), again)
        if (reopened.json.ok !== true) return done(reopened)
        outcome = await answerGate(NAMES.plan, reopened)
      }
      if (outcome.json.ok !== true) return done(outcome)
      reply = outcome
      continue
    }

    if (phase === "implement") {
      const cardsPath = fixtureOutputPath(repo, data.record_in, "cards record_in")
      // The build session cuts the cards from the approved Plan first, in the file the reply names.
      if (cardsUnwritten) {
        await writeCardsFile(cardsPath, options.cards ?? (bugfix ? BUG_CARDS : SCRIPTED_CARDS))
        reply = await run(["brief", "implement"])
        continue
      }
      // The build session builds every open task itself: tick its box in the cards, write a file
      // and a passing test, one commit per round.
      const text = await Bun.file(cardsPath).text()
      await Bun.write(cardsPath, text.replaceAll("- [ ] T", "- [x] T"))
      sliceCommits++
      await Bun.write(
        join(root, "src", `built-${sliceCommits}.ts`),
        `export const built = ${sliceCommits}\n`,
      )
      await mkdir(join(root, "tests"), { recursive: true })
      await Bun.write(join(root, "tests", `built-${sliceCommits}.test.ts`), PASSING_TEST)
      // The build's revision covers the files the cards name: the work touches each of them.
      const named = [
        ...[...text.matchAll(/\*\*Files:\*\*\s*(.+)/g)].flatMap((line) =>
          [...(line[1] ?? "").matchAll(/`([^`]+)`/g)].map((token) => token[1] as string),
        ),
        // A card's own check runs the test file it names when the slice is committed.
        ...[...text.matchAll(/verify: `bun test (\S+\.test\.ts)`/g)].map(
          (match) => match[1] as string,
        ),
      ]
      for (const file of new Set(named)) {
        await mkdir(join(root, file, ".."), { recursive: true })
        const there = await Bun.file(join(root, file)).exists()
        // A test file the cards name holds a test, so the project check runs it green.
        if (!there && file.endsWith(".test.ts")) await Bun.write(join(root, file), PASSING_TEST)
        await appendFile(join(root, file), `// built ${sliceCommits}\n`)
      }
      await repo.git(
        [
          "add",
          "--",
          `src/built-${sliceCommits}.ts`,
          `tests/built-${sliceCommits}.test.ts`,
          ...new Set(named),
        ],
        root,
      )
      await repo.git(["commit", "--quiet", "-m", `slice ${sliceCommits}: build`], root)
      // The build proves each Done means step once itself, on the built tree.
      const open = await run(["next"])
      for (const step of ((open.json.open as { steps?: string[] } | undefined)?.steps ?? []).map(
        String,
      )) {
        // The build's own test proves the step: a repository red on its base stays red elsewhere.
        const proved = await run([
          "check",
          "step",
          step,
          "--",
          "bun",
          "test",
          `tests/built-${sliceCommits}.test.ts`,
        ])
        if (proved.json.ok !== true)
          throw new Error(`Scripted step proof was refused: ${proved.stdout}`)
      }
      const ready = await run(["build", "done"])
      if (ready.json.ok !== true) return done(ready)
      reply = options.afterBuild !== undefined ? await run(options.afterBuild) : ready
      continue
    }

    if (phase === "verify") {
      if (data.quality_step !== undefined) {
        await qualityStep(data, root)
        reply = await run(nextArgs)
        continue
      }
      // A failed judgement stays in Verify: the gaps come back to be fixed, then a recheck.
      if (data.mode === "fixing" && data.gaps !== undefined) {
        await commitFix(data, root, `round ${fixes + 1}`)
        reply = await run(nextArgs)
        continue
      }
      // Without a reviewer the recorded checks are the proof: the reply names the steps still open.
      if (Array.isArray(data.unproven)) {
        for (const step of data.unproven.map(String)) {
          const proved = await run(["check", "step", step, "--", "bun", "test"])
          if (proved.json.passed !== true) return done(proved)
        }
        reply = await run(nextArgs)
        continue
      }
      if (typeof data.assignment !== "string") {
        const command = data.command
        if (typeof command !== "string" || !CHECK_COMMANDS.includes(command)) {
          reply = await run(nextArgs)
          continue
        }
        // The CLI records the project checks before it assigns the judge.
        const checked = await run(commandArgs(command))
        if (checked.json.ok !== true) return done(checked)
        reply = await run(nextArgs)
        continue
      }
      // The judge appends its iteration to the Verify document.
      const path = fixtureOutputPath(repo, data.record_in, "judge record_in")
      const evidenceDir = fixtureOutputPath(repo, data.evidence, "judge evidence")
      const pass = options.verify?.[verifyRuns] ?? true
      verifyRuns++
      const n = Number(data.iteration ?? verifyRuns)
      const log = await Bun.file(path).text()
      const evidenceName = `it${n}-runtime.txt`
      await mkdir(evidenceDir, { recursive: true })
      await Bun.write(
        join(evidenceDir, evidenceName),
        `Scripted agent observation for iteration ${n}: ${pass ? "expected output" : "failed output"}\n`,
      )
      const block = iterationBlock(n, pass, bugfix, evidenceName)
        .replaceAll("all steps as expected", `all steps as expected — \`evidence/${evidenceName}\``)
        .replace(
          "observed on the built binary",
          `observed on the built binary — \`evidence/${evidenceName}\``,
        )
        .replace("unknown flag exits 1", `unknown flag exits 1 — \`evidence/${evidenceName}\``)
        .replace(
          `### Iteration ${n}`,
          // A judge names its assignment and copies no hash: QualityLayer stamps the revision.
          `### Iteration ${n}\n\n**Assignment:** ${String(data.assignment)}`,
        )
      const failures = pass ? 1 : (options.judgeFailures?.[failedRuns] ?? 1)
      if (!pass) failedRuns++
      const widened = [
        ["- [PASS] dod T1: observed", "- [MISSING] dod T1: not observed"],
        ["- [PASS] dod T3: observed", "- [MISSING] dod T3: not observed"],
      ]
        .slice(0, Math.max(0, failures - 1))
        .reduce((text, [from, to]) => text.replace(from as string, to as string), block)
      const withNote =
        !pass && options.judgeNote !== undefined
          ? widened.replace(
              "- [PASS] review:",
              `- [NOTE] review: ${options.judgeNote}\n- [PASS] review:`,
            )
          : widened
      const recorded =
        options.environmentBlocker !== undefined && !pass
          ? block.replace(
              /- \[(?:FAIL|MISSING)\] ([^:]+):[^\n]*/g,
              (_line, subject: string) =>
                `- [FAIL] ${subject}: environment: ${options.environmentBlocker} — \x60evidence/${evidenceName}\x60`,
            )
          : options.onlyYou
            ? withNote.replace(
                /- \[PASS\] acceptance A1: .*/,
                "- [USER] acceptance A1: one live call to the trial service; only you can make it",
              )
            : withNote
      if (options.judgeAddsTest === true) {
        const added = `tests/judge-added-${n}.test.ts`
        await mkdir(join(root, "tests"), { recursive: true })
        await Bun.write(join(root, added), PASSING_TEST)
        // The hooks keep a reviewer's edit as the task's own change, as they do in a real session.
        const ctx = realCtx({ env: repo.env, cwd: root })
        const found = await resolveRepo(ctx)
        if (!found.ok) throw new Error("Missing scripted fixture repository")
        await recordEdits(ctx, {
          repo: found.data,
          key: "scripted-reviewer",
          task: taskSlug,
          cwd: root,
          paths: [added],
        })
        await keepOwnChanges(ctx, taskRuntimeDir(ctx, found.data.id, taskSlug), {
          files: [added],
        })
      }
      await Bun.write(path, `${log.trimEnd()}\n\n${recorded}`)
      await finishHelpers(data)
      reply = await run(nextArgs)
      continue
    }

    if (phase === "final") {
      // The Verify document is written before the person approves: the agent's sections over the
      // template's guidance.
      if (typeof data.description_file === "string") {
        const draft = await Bun.file(data.description_file).text()
        await Bun.write(data.description_file, writeVerifyBody(draft))
      }
      await writeVerifyAgents(data)
      const outcome = await answerGate("final", reply)
      if (outcome.json.ok !== true) return done(outcome)
      // Changes asked at the person's review: the comments are applied and answered, and the
      // agents recheck; the page turns to the person again.
      if (outcome.json.decision === "changes") {
        await run(["brief", "verify", "--task", taskSlug])
        await options.onChanges?.(root, taskSlug)
        await answerComments(options.commentAnswer ?? "applied as asked")
        reply = await run(["verify", "recheck"])
        if (reply.json.ok === true && reply.json.phase === "final") {
          const opened = await run(["gate", "open", "final", "--task", taskSlug])
          if (opened.json.ok !== true) return done(opened)
          reply = { ...opened, json: { ...opened.json, phase: "final" } }
        }
        continue
      }
      // The approved task is closed to a bare command: the ship verb names it.
      reply =
        outcome.json.done === true
          ? outcome
          : await run([
              ...commandArgs(replyCommand(outcome.json) ?? "qualitylayer ship"),
              "--task",
              taskSlug,
            ])
      continue
    }

    return done(reply)
  }
  return done(reply)
}
