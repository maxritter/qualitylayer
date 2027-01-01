// What the person decided, remembered so a later change to the Plan can tell whether it touches it:
// the parts of the Plan only they change (Done means, what stays out, the repositories) and its
// *Decided with you*. Recorded when the Plan is approved, and renewed by every answer the person
// gives. The rest is the agents' to amend.

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { includingAdded } from "../docs/added.ts"
import { sectionText } from "../docs/build-log.ts"
import { projectChecks } from "../docs/commands.ts"
import { parseDoc } from "../docs/frontmatter.ts"
import { withoutMarkerText } from "../docs/markers.ts"
import { planningQuestionAnswers } from "../task/planning-answers.ts"
import { planDetailsText, type Task, taskDocPath } from "../task/store.ts"
import { withoutAgentsList } from "./added-points.ts"
import { keepApprovedPage } from "./approved-page.ts"
import { keepApprovedPlan } from "./approved-plan.ts"

/** The Plan section that holds the person's own decisions. */
export const DECIDED_BY_YOU = "Decided with you"

const digest = (value: string) => createHash("sha256").update(value).digest("hex")
const baselinePath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "plan-baseline.json")

export type Baseline = {
  /** The person's parts of the Plan as approved (`agreedOf`), as a digest. */
  agreed: string
  /** The person's own text in Decided with you, without QualityLayer's marker text. */
  decided: string
  /** The planning answers as approved (`decisionAnswers`). */
  answers: [string, string][]
  /** The project checks the approval covers: `done` runs these and no others. */
  commands?: { all: string[] }
  /** The checks as the person approved them, once an amendment of the agent's changed them. */
  approvedChecks?: string[]
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * The person's parts of a Plan's body: its Done means, what stays out and the repositories it names.
 * QualityLayer's text between markers is left out, and the agent's own list. Until version 17 also Problem and Scope as a Plan
 * of 16.0 has them, and of its Done means no step tables, `also` lines or `Runs as:` line.
 */
export function agreedOf(body: string): string {
  const text = withoutMarkerText(includingAdded(withoutAgentsList(body)))
  const points = sectionText(text, "Done means")
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim()
      return (
        !trimmed.startsWith("|") &&
        !/^[*_]*also\b/i.test(trimmed) &&
        !/^(?:\*\*|__)?runs as\b/i.test(trimmed)
      )
    })
    .join("\n")
  const scope = sectionText(text, "Scope")
  const out = sectionText(text, "Out")
  const places = text
    .split(/\r?\n/)
    .filter((line) => /^\s*- \*\*Repository:\*\*/.test(line) && !scope.includes(line.trim()))
  return [
    sectionText(text, "Problem"),
    scope,
    points,
    ...(out === "" ? [] : [out]),
    ...places,
  ].join("\n\0\n")
}

async function planBody(ctx: Ctx, task: Task): Promise<string> {
  const path = taskDocPath(task, "plan")
  return (await ctx.fs.exists(path)) ? parseDoc(await ctx.fs.readFile(path)).body : ""
}

/** The planning answers standing now, by question and choice, as the Plan's approval binds them. */
export async function decisionAnswers(ctx: Ctx, task: Task): Promise<[string, string][]> {
  return (await planningQuestionAnswers(ctx, task))
    .filter((a) => a.reopened !== true && a.gate === undefined)
    .map((a): [string, string] => [a.id ?? String(a.number), a.choice])
}

/**
 * The person's parts of the Plan, the Decided with you text they own, and their answers. The rows
 * QualityLayer writes between its markers come from the answers and the calls, so the digests
 * leave them out, as the approval's digest does, and the answers are kept beside them.
 */
export async function userDecisions(
  ctx: Ctx,
  task: Task,
): Promise<{ agreed: string; decided: string; answers: [string, string][] }> {
  const body = await planBody(ctx, task)
  return {
    agreed: digest(agreedOf(body)),
    decided: digest(withoutMarkerText(sectionText(body, DECIDED_BY_YOU))),
    answers: await decisionAnswers(ctx, task),
  }
}

async function planCommands(ctx: Ctx, task: Task): Promise<Baseline["commands"]> {
  const details = await planDetailsText(ctx, task)
  return details === null ? undefined : { all: projectChecks(details) }
}

async function saveBaseline(ctx: Ctx, task: Task, baseline: Baseline): Promise<void> {
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(baselinePath(task), `${JSON.stringify(baseline)}\n`)
}

/**
 * Remember what the person decided, and the commands they approved with the Plan. `amended` is the
 * baseline before a change they asked for: checks the agent had changed stay named unless it was those.
 */
export async function writeBaseline(
  ctx: Ctx,
  task: Task,
  amended: Baseline | null = null,
): Promise<void> {
  const commands = await planCommands(ctx, task)
  const approvedChecks = same(amended?.commands, commands) ? amended?.approvedChecks : undefined
  await saveBaseline(ctx, task, {
    ...(await userDecisions(ctx, task)),
    ...(commands !== undefined ? { commands } : {}),
    ...(approvedChecks !== undefined ? { approvedChecks } : {}),
  })
  await keepApprovedPlan(ctx, task)
  await keepApprovedPage(ctx, task)
}

/**
 * Take the amended Plan's commands as the ones `done` runs, and keep what the person decided as it was.
 */
export async function rebaseCommands(ctx: Ctx, task: Task): Promise<void> {
  const before = await readBaseline(ctx, task)
  if (before === null) return writeBaseline(ctx, task)
  const commands = await planCommands(ctx, task)
  const approvedChecks = before.approvedChecks ?? before.commands?.all
  await saveBaseline(ctx, task, {
    ...before,
    ...(commands !== undefined ? { commands } : {}),
    ...(approvedChecks !== undefined ? { approvedChecks } : {}),
  })
  // The amendment is accepted: the copy a later refusal diffs against is the Plan as it stands.
  await keepApprovedPlan(ctx, task)
}

/** Whether the Plan names other project checks than the approval covers. */
export async function checksMoved(
  ctx: Ctx,
  task: Task,
  baseline: Baseline | null,
): Promise<boolean> {
  const before = baseline?.commands?.all
  const now = (await planCommands(ctx, task))?.all
  return before !== undefined && now !== undefined && !same(before, now)
}

/** The approved checks an amendment of the agent's took out, each with what stands in its place. */
export async function changedChecks(
  ctx: Ctx,
  task: Task,
): Promise<{ approved: string; now?: string }[]> {
  const { approvedChecks: approved = [], commands } = (await readBaseline(ctx, task)) ?? {}
  const now = commands?.all ?? []
  const instead = now.filter((command) => !approved.includes(command))
  return approved
    .filter((command) => !now.includes(command))
    .map((command, at) => ({ approved: command, ...(instead[at] ? { now: instead[at] } : {}) }))
}

export async function readBaseline(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<Baseline | null> {
  try {
    return JSON.parse(await ctx.fs.readFile(baselinePath(task))) as Baseline
  } catch {
    return null
  }
}
