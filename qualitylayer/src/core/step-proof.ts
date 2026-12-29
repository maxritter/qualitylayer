// The build's own runs of the Done means steps (`check step A<n>`), and what they prove. Where a fresh
// reviewer is due only its verdict proves a point. Where none is due (Settings say Off, or the change
// is small), a step's latest run proves it: green, on the code as it stands, for the step as it reads.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { proofOf } from "./acceptance.ts"
import { byCode } from "./code-order.ts"
import { lastIteration, readBuildRecord } from "./docs/build-log.ts"
import { type ProofList, type ProofStep, stepsOfPoint } from "./docs/proof-list.ts"
import type { ReviewSkip } from "./scaling-line.ts"
import type { Task } from "./task/store.ts"
import {
  movedSinceChecksPassed,
  standingCode,
  withoutIndependentJudge,
} from "./verification-receipt.ts"

/** One recorded run of a Done means step. */
export type StepRun = {
  step: string
  command: string
  exit: number | null
  at: number
  /** The build as it was when the step ran; null before a build base is recorded. */
  revision: string | null
  /** Every file the run rests on (`codeNow` in next/steps.ts): more than the build's revision covers. */
  code?: string | null
  /** The same whatever folder, commit or branch the files are in: every one of them, and the toolchain. */
  content?: string | null
  /** The output, from the task folder (`records/step-A1.txt`). */
  log: string
  /** The step as the Plan wrote it then: a run proves nothing of a step amended since. */
  asked?: string
}

/** What a green run says of the step it proves. */
export type StepCheck = Pick<StepRun, "command" | "at" | "log">

export const stepRunsPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "step-runs.json")

export async function readStepRuns(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<StepRun[]> {
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(stepRunsPath(task))) as unknown
    return Array.isArray(parsed) ? (parsed as StepRun[]) : []
  } catch {
    return []
  }
}

/** The records of the checkouts a moved build left (`build_moved`): they name the commands that ran there. */
export async function recordsBeforeMove<T>(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  name: "checks.json" | "step-runs.json",
): Promise<T[]> {
  const kept = join(task.runtimeDir, "judgements")
  const folders = (await ctx.fs.exists(kept)) ? await ctx.fs.readdir(kept) : []
  const records: T[] = []
  for (const folder of folders.filter((each) => each.startsWith("before-move-")).sort(byCode)) {
    const text = await ctx.fs.readFile(join(kept, folder, name)).catch(() => "[]")
    records.push(...(JSON.parse(text) as T[]))
  }
  return records
}

/** One run may prove several steps, and several runs may end at once. */
export async function saveStepRuns(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  runs: readonly StepRun[],
): Promise<void> {
  const path = stepRunsPath(task)
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.withLock(`${path}.lock`, async () => {
    const kept = await readStepRuns(ctx, task)
    await ctx.fs.atomicWrite(path, `${JSON.stringify([...kept, ...runs])}\n`)
  })
}

/** The steps whose latest run proves them on `revision`, by id. A red or an outdated run proves none. */
export function greenChecks(
  steps: readonly ProofStep[],
  runs: readonly StepRun[],
  revision: string,
): Map<string, StepCheck> {
  const latest = new Map(runs.map((run) => [run.step, run]))
  const proven = new Map<string, StepCheck>()
  for (const step of steps) {
    const run = latest.get(step.id)
    if (run === undefined || run.exit !== 0 || run.revision !== revision) continue
    if (run.asked !== undefined && run.asked !== step.text) continue
    proven.set(step.id, { command: run.command, at: run.at, log: run.log })
  }
  return proven
}

export type ProofByChecks = {
  why: ReviewSkip
  list: ProofList
  checks: ReadonlyMap<string, StepCheck>
  /** The steps no check proves on this code, in the Plan's order; the person's own are not among them. */
  open: string[]
  /** The points the Plan leaves to the person alone (`By you:`): no check is due for one. */
  yours: number[]
}

/** The Done means points only the person can prove, as the Plan promises them. */
export const personPoints = (list: ProofList): number[] =>
  list.points
    .filter(({ promised }) => promised.length > 0 && promised.every((kind) => kind === "you"))
    .map(({ n }) => n)

/** The steps a check can prove: all but those of points the Plan leaves to the person. */
export function checkedSteps(list: ProofList): ProofStep[] {
  const yours = personPoints(list)
  return list.steps.filter(
    ({ points }) => points.length === 0 || !points.every((point) => yours.includes(point)),
  )
}

/** The recorded checks as the change's proof; null where a fresh reviewer was due. */
export async function proofByChecks(ctx: Ctx, task: Task): Promise<ProofByChecks | null> {
  const why = await withoutIndependentJudge(ctx, task)
  if (why === null) return null
  const list = await proofOf(ctx, task)
  const runs = await readStepRuns(ctx, task)
  const checks = greenChecks(list.steps, runs, await standingCode(ctx, task))
  const open = checkedSteps(list).flatMap(({ id }) => (checks.has(id) ? [] : [id]))
  return { why, list, checks, open, yours: personPoints(list) }
}

/** Whether the change reached the person by its checks alone and moved since they passed. */
export async function movedSinceChecks(ctx: Ctx, task: Task): Promise<boolean> {
  if ((await movedSinceChecksPassed(ctx, task)) === null) return false
  return lastIteration(await readBuildRecord(ctx, task)) === null
}

/** What proves a Done means point: the checks of all its steps; null while one lacks its own. */
export function checkedPointWords(proof: ProofByChecks, point: number): string | null {
  const commands = stepsOfPoint(proof.list, point).map((step) => proof.checks.get(step.id)?.command)
  if (commands.length === 0 || commands.includes(undefined)) return null
  return `Proven by ${commands.map((command) => `\`${command}\``).join(", ")}.`
}

/** Proves every card and step whose pass is missing or older than the code. */
export const CHECK_STEPS = "qualitylayer check steps"

/** The one move that proves the steps a change without a reviewer still lacks; null when none does. */
export function openStepsMove(open: readonly string[]): string | null {
  if (open.length === 0) return null
  const which = open.length === 1 ? open[0] : `${open.slice(0, -1).join(", ")} and ${open.at(-1)}`
  return `No green check proves ${which} on this code: run \`${CHECK_STEPS}\`.`
}
