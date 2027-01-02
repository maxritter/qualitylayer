// What the agents found in the change, on the lines it is about, for the Review workspace's threads.
// The reviewers cite `path:line` where they can. A finding that names no line of a changed file stays where it is today, on
// the Review page. Each says how it was settled: fixed by the fix helper, kept by the build against
// its reviewer (a disagreement), open, or noted without stopping anything; and what the person did with
// it: made it their change request, or dismissed it with a reason, which becomes a project lesson.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { readCheckRecords } from "../checks.ts"
import { leftNow, saidFixed } from "../done/left-open.ts"
import { foundNow } from "../done/reviewers.ts"
import { filesNow, findingsOf, type Review, readEnded, readReviews } from "../done/reviews.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { changedSinceRead } from "../factory-runtime/stage-review-since.ts"
import { provenSince } from "../pages/reader-lanes.ts"
import { reviewFindings } from "../task/items.ts"
import type { Task } from "../task/store.ts"
import { readAllVerdictEntries } from "../verdicts-read.ts"
import { reviewFile } from "./cross.ts"
import { anchorIn, type FindingDisposition, type LineFinding } from "./line-finding.ts"
import { stageFindings } from "./stage-findings.ts"

export {
  anchorIn,
  type FindingDisposition,
  type LineFinding,
} from "./line-finding.ts"

/** One finding a reviewer asked from the workspace reported (review/another.ts). */
export type AskedFinding = { n: number; file: string; line: number; what: string }

/** A reviewer asked from the workspace: who, on what, how far, and what it found. */
export type AnotherRun = {
  id: string
  by: string
  model: string
  /** The file it was asked about; none for the whole change. */
  file?: string
  state: "running" | "done" | "failed"
  started: number
  ended?: number
  line?: string
  reason?: string
  pid?: number
  findings: AskedFinding[]
  /** What it said that stands on no line of the change, in its words, and why. */
  leftOut?: { what: string; why: string }[]
}

const dispositionsPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "finding-dispositions.json")
export const anotherRunsPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "another-reviews.json")

async function readJson<T>(ctx: Ctx, path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await ctx.fs.readFile(path)) as T
  } catch {
    return fallback
  }
}

export const readAnotherRuns = (ctx: Ctx, task: Pick<Task, "runtimeDir">) =>
  readJson<AnotherRun[]>(ctx, anotherRunsPath(task), [])

const SEATS = { independent: "Independent review", security: "Security review" } as const

/** What of a seat's last answer the agent fixed since, by id: none until the checks passed on the fix. */
async function fixedSince(ctx: Ctx, task: Task, review: Review): Promise<string[]> {
  const ended = await readEnded(ctx, task, review.id)
  if (ended === null) return []
  if (task.stage === "verify" && !provenSince(await readCheckRecords(ctx, task), ended.at))
    return []
  const { fixed } = await foundNow(ctx, task, review, ended, {
    files: await filesNow(ctx, task),
    left: await leftNow(ctx, task),
    fixed: await saidFixed(ctx, task),
  })
  return fixed.map(({ id }) => id)
}

/** What one review wants changed, by id: open while it stands in its seat's last answer, else fixed. */
async function findingsIn(ctx: Ctx, task: Task, review: Review, last: boolean) {
  const { seat } = review
  const wanted = findingsOf(seat, await readAllVerdictEntries(ctx, task, review.id)).filter(
    ({ point }) => point === undefined,
  )
  const open = last && wanted.length > 0
  const fixed = open ? await fixedSince(ctx, task, review) : wanted.map(({ id }) => id)
  return wanted.map(({ id, text }) => ({
    id,
    text,
    seat,
    state: fixed.includes(id) ? ("fixed" as const) : ("open" as const),
  }))
}

/**
 * What QualityLayer's own reviewers want changed, where it names a line of a changed file, the last word
 * on each; kept where the build left it with a reason.
 */
async function reviewerFindings(ctx: Ctx, task: Task, files: readonly string[]) {
  const reviews = await readReviews(ctx, task)
  const left = await leftNow(ctx, task)
  const found = new Map<string, LineFinding>()
  for (const review of reviews) {
    const last = reviews.findLast(({ seat }) => seat === review.seat) === review
    for (const { id, text, seat, state } of await findingsIn(ctx, task, review, last)) {
      const at = anchorIn(text, files)
      if (at === null) continue
      const reason = left.get(id)?.why
      found.set(id, {
        id: `${seat}:${id}`,
        by: SEATS[seat],
        ...at,
        what: text,
        ...(reason === undefined ? { state } : { state: "kept", reason }),
      })
    }
  }
  return [...found.values()]
}

/** The Second opinion's findings on the change that name a line of a changed file. */
async function secondOpinionFindings(ctx: Ctx, task: Task, files: readonly string[]) {
  const text = await ctx.fs.readFile(reviewFile(task, "verify")).catch(() => "")
  if (text === "") return []
  const name = text.match(/^# Verification review by (.+?) \(/m)?.[1] ?? "another agent"
  return reviewFindings(text).flatMap((f, i): LineFinding[] => {
    const at = anchorIn(`${f.what} ${f.detail}`, files)
    if (at === null) return []
    return [
      {
        id: `second-opinion:${i + 1}`,
        by: `Second opinion · ${name}`,
        ...at,
        what: f.what,
        state: f.stance === "taken" ? "fixed" : f.stance === "kept" ? "kept" : "open",
        ...(f.stance === "kept" && f.answer !== undefined ? { reason: f.answer } : {}),
      },
    ]
  })
}

/** What reviewers asked from the workspace found. */
async function askedFindings(ctx: Ctx, task: Task): Promise<LineFinding[]> {
  return (await readAnotherRuns(ctx, task)).flatMap((run) =>
    run.findings.map((f) => ({
      id: `another:${run.id}:${f.n}`,
      by: `Another reviewer · ${run.by}`,
      file: f.file,
      line: f.line,
      what: f.what,
      state: "open" as const,
    })),
  )
}

/** What the factory's own checks and reviews found, where the task runs by a factory. */
async function factoryFindings(ctx: Ctx, task: Task, files: readonly string[]) {
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  if (run === null) return []
  return stageFindings(run, files, {
    left: await leftNow(ctx, task),
    fixed: await saidFixed(ctx, task),
    changed: await changedSinceRead(ctx, task, files),
  })
}

/** Every finding on a line of the change, with what the person did with it. */
export async function lineFindings(
  ctx: Ctx,
  task: Task,
  files: readonly string[],
): Promise<LineFinding[]> {
  const dispositions = await readJson<Record<string, FindingDisposition>>(
    ctx,
    dispositionsPath(task),
    {},
  )
  const found = [
    ...(await reviewerFindings(ctx, task, files)),
    ...(await secondOpinionFindings(ctx, task, files)),
    ...(await askedFindings(ctx, task)),
    ...(await factoryFindings(ctx, task, files)),
  ]
  return found.map((f) => {
    const disposition = dispositions[f.id]
    return disposition !== undefined ? { ...f, disposition } : f
  })
}

/** Record what the person did with a finding. */
export async function disposeFinding(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  id: string,
  disposition: Omit<FindingDisposition, "at">,
): Promise<void> {
  await ctx.fs.withLock(`${dispositionsPath(task)}.lock`, async () => {
    const all = await readJson<Record<string, FindingDisposition>>(ctx, dispositionsPath(task), {})
    all[id] = { ...disposition, at: ctx.clock.now() }
    await ctx.fs.writeFile(dispositionsPath(task), `${JSON.stringify(all)}\n`)
  })
}
