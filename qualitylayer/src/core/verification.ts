// The pass `done` records: the change as it found nothing missing in it. It stands while neither the
// code nor what was agreed moves; a page, a note or QualityLayer's own files move neither.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { folderDoc } from "./docs/names.ts"
import { taskConfig } from "./factory/task-settings.ts"
import { FINAL, readGate } from "./gate/gate.ts"
import { buildRevision, gateRevision } from "./gate/revision.ts"
import { type SecondCode, secondCode, secondMoved } from "./git/second-code.ts"
import type { ReviewSkip } from "./scaling.ts"
import { PAGE_FIELD, readPageStamp } from "./stop/page-stamp.ts"
import { readmeFrontmatter, type Task } from "./task/store.ts"
import { reviewSkipOf } from "./task-flow.ts"

export type PassStanding = { stands: true } | { stands: false; moved: string[] }

export const withoutJudgePath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "checked-without-independent-judge.json")
/** Until version 17: the reviewer 16.0 handed out last. */
export const receiptPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "verification.json")

/**
 * The change as `done` found nothing missing in it: the code, the Plan, and whether a fresh reviewer
 * read it or why none was due. The pass stands while neither moves.
 */
export async function recordProven(ctx: Ctx, task: Task, reviewed: boolean): Promise<void> {
  const revision = await buildRevision(ctx, task)
  const why = reviewed ? {} : { why: reviewSkipOf(await taskConfig(ctx, task)) }
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(
    withoutJudgePath(task),
    `${JSON.stringify({ revision, context: await verificationContextRevision(ctx, task), secondCode: await secondCode(ctx, task), reviewed, ...why, at: ctx.clock.now() })}\n`,
  )
}

/** The code the task stands for: the approved one once it shipped, whatever was committed since. */
export async function standingCode(ctx: Ctx, task: Task): Promise<string> {
  const gate = task.stage === "shipped" ? await readGate(ctx, task) : null
  const approved = gate?.target === FINAL ? gate.finalReview?.code : undefined
  return approved ?? (await buildRevision(ctx, task))
}

/** The checks' pass as recorded: why no reviewer was due, and what moved since; null without one. */
async function checksPass(
  ctx: Ctx,
  task: Task,
): Promise<{ why: ReviewSkip; reviewed: boolean; moved: string | null } | null> {
  try {
    const record = JSON.parse(await ctx.fs.readFile(withoutJudgePath(task))) as {
      revision: string
      context: string
      secondCode?: SecondCode
      why?: ReviewSkip
      reviewed?: boolean
    }
    const why = record.why ?? "off"
    const reviewed = record.reviewed === true
    const moved =
      record.revision !== (await standingCode(ctx, task)) ||
      (task.stage !== "shipped" && (await secondMoved(ctx, task, record.secondCode)).length > 0)
    if (moved) return { why, reviewed, moved: "The code changed after its checks passed" }
    const same = record.context === (await verificationContextRevision(ctx, task))
    return {
      why,
      reviewed,
      moved: same ? null : "The Plan changed after the checks passed",
    }
  } catch {
    return null
  }
}

/** Why the change as it stands was checked without a fresh reviewer; null when one was due, or it moved. */
export async function withoutIndependentJudge(ctx: Ctx, task: Task): Promise<ReviewSkip | null> {
  const pass = await checksPass(ctx, task)
  return pass?.moved === null && !pass.reviewed ? pass.why : null
}

/** What moved since `done` found nothing missing; null while its pass stands, and without one. */
export const movedSinceChecksPassed = async (ctx: Ctx, task: Task): Promise<string | null> =>
  (await checksPass(ctx, task))?.moved ?? null

/**
 * The one answer to "is this what was checked": `done` found nothing missing in the change, and
 * neither the code nor the Plan moved since. `moved` says what did.
 */
export async function passStanding(ctx: Ctx, task: Task): Promise<PassStanding> {
  const pass = await checksPass(ctx, task)
  if (pass?.moved === null) return { stands: true }
  return { stands: false, moved: [pass?.moved ?? "The change has not been checked as it is"] }
}

/**
 * The whole Plan as it stands, with the page its approval names: one drawn again since shows the same
 * Plan to a person and changes nothing the code was built and checked against.
 */
export async function verificationContextRevision(ctx: Ctx, task: Task): Promise<string> {
  const { approved, [PAGE_FIELD]: page } = await readmeFrontmatter(ctx, task)
  const named = approved === true ? readPageStamp(page) : null
  return gateRevision(ctx, task, folderDoc("plan"), named === null ? {} : { page: named })
}

/** Until version 17: what 16.0 handed its reviewer, as its receipt says. */
export type Assignment = {
  revision: string
  head?: string
  source?: unknown
  note?: string
  result?: "pass" | "fail"
}

export async function readAssignment(ctx: Ctx, task: Task): Promise<Assignment | null> {
  try {
    const record: unknown = JSON.parse(await ctx.fs.readFile(receiptPath(task)))
    return record === null || typeof record !== "object" || Array.isArray(record)
      ? null
      : (record as Assignment)
  } catch {
    return null
  }
}
