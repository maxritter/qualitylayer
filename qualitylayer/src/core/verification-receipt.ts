// Verification receipt persistence, context hashing, staleness and commit checks.

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { proofOf } from "./acceptance.ts"
import { type Iteration, implementAgentsPath, parseNotes } from "./docs/build-log.ts"
import { folderDoc } from "./docs/names.ts"
import { evidenceIn } from "./docs/outline.ts"
import { taskConfig } from "./factory/task-settings.ts"
import { FINAL, readGate } from "./gate/gate.ts"
import { buildOwnPaths, buildRevision, evidenceRevision, gateRevision } from "./gate/revision.ts"
import { revisionPaths } from "./git/revision-paths.ts"
import { type SecondCode, secondCode, secondMoved } from "./git/second-code.ts"
import { selectedReviewCandidate } from "./review-candidate.ts"
import type { ReviewSkip } from "./scaling-line.ts"
import { PAGE_FIELD, readPageStamp } from "./stop/page-stamp.ts"
import { readmeFrontmatter, type Task } from "./task/store.ts"
import { reviewSkipOf } from "./task-flow.ts"
import {
  type Assignment,
  codeDiffCode,
  OBJECT_ID,
  receiptPath,
  withoutJudgePath,
} from "./verification-types.ts"

/**
 * A recorded quality pass without a fresh reviewer, off in Settings or not due for a small change; no
 * verdict is invented. The Checks section says which on the Independent review's line.
 */
export async function recordWithoutIndependentJudge(ctx: Ctx, task: Task): Promise<void> {
  const revision = await buildRevision(ctx, task)
  const why = reviewSkipOf(await taskConfig(ctx, task))
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.writeFile(
    withoutJudgePath(task),
    `${JSON.stringify({ revision, context: await verificationContextRevision(ctx, task), secondCode: await secondCode(ctx, task), why, at: ctx.clock.now() })}\n`,
  )
}

export async function checkedWithoutIndependentJudge(ctx: Ctx, task: Task): Promise<boolean> {
  return (await withoutIndependentJudge(ctx, task)) !== null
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
): Promise<{ why: ReviewSkip; moved: string | null } | null> {
  try {
    const record = JSON.parse(await ctx.fs.readFile(withoutJudgePath(task))) as {
      revision: string
      context: string
      secondCode?: SecondCode
      why?: ReviewSkip
    }
    const why = record.why ?? "off"
    const moved =
      record.revision !== (await standingCode(ctx, task)) ||
      (task.stage !== "shipped" && (await secondMoved(ctx, task, record.secondCode)).length > 0)
    if (moved) return { why, moved: "The code changed after its checks passed" }
    const same = record.context === (await verificationContextRevision(ctx, task))
    return { why, moved: same ? null : "The Plan or a deviation changed after the checks passed" }
  } catch {
    return null
  }
}

/** Why the change as it stands was checked without a fresh reviewer; null when one was due, or it moved. */
export async function withoutIndependentJudge(ctx: Ctx, task: Task): Promise<ReviewSkip | null> {
  const pass = await checksPass(ctx, task)
  return pass?.moved === null ? pass.why : null
}

/** What moved since the checks alone passed the change; null while they stand, and without such a pass. */
export const movedSinceChecksPassed = async (ctx: Ctx, task: Task): Promise<string | null> =>
  (await checksPass(ctx, task))?.moved ?? null

/**
 * The deviations that change the code or the requirements, one string each: `T2 (tactical): …`.
 * A note of the judge's own (`judged`) and every line that is no note (an attestation, a remark)
 * say nothing new about the build, so a record of them never makes a judgement stale.
 */
async function deviationInputs(ctx: Ctx, task: Task): Promise<string[]> {
  const path = implementAgentsPath(task)
  if (!(await ctx.fs.exists(path))) return []
  return parseNotes(await ctx.fs.readFile(path))
    .filter((note) => note.kind !== "judged")
    .map((note) => {
      const who = note.task ?? "Plan"
      return note.kind === "baseline"
        ? `Baseline: ${note.text}`
        : `${who} (${note.kind}): ${note.text}`
    })
}

export async function contextInputs(
  ctx: Ctx,
  task: Task,
): Promise<{ plan: string; deviations: string[] }> {
  return {
    plan: await requirementsRevision(ctx, task),
    deviations: await deviationInputs(ctx, task),
  }
}

export async function verificationContextRevision(ctx: Ctx, task: Task): Promise<string> {
  const { plan, deviations } = await contextInputs(ctx, task)
  return `${plan}:${deviations.join("\n")}`
}

/**
 * The whole Plan as it stands, with the page its approval names: one drawn again since shows the same
 * Plan to a person and changes nothing the code was built and checked against.
 */
export async function requirementsRevision(ctx: Ctx, task: Task): Promise<string> {
  const { approved, [PAGE_FIELD]: page } = await readmeFrontmatter(ctx, task)
  const named = approved === true ? readPageStamp(page) : null
  return gateRevision(ctx, task, folderDoc("plan"), named === null ? {} : { page: named })
}

/**
 * What the judge proves: the Plan's Done means, points and steps as they read. An amendment that
 * leaves them alone (an attached artifact, the Approach) does not start the review again.
 */
export async function doneMeansRevision(ctx: Ctx, task: Task): Promise<string> {
  return createHash("sha256")
    .update(JSON.stringify(await proofOf(ctx, task)))
    .digest("hex")
}

/** The Plan and the deviations that changed since an assignment was handed out, in words. */
export async function staleContext(
  ctx: Ctx,
  task: Task,
  assignment: Assignment,
): Promise<string[]> {
  const out: string[] = []
  if (assignment.inputs === undefined) return out
  const now = await contextInputs(ctx, task)
  if (now.plan !== assignment.inputs.plan) out.push(`The Plan (${folderDoc("plan")}) changed`)
  for (const line of now.deviations)
    if (!assignment.inputs.deviations.includes(line)) out.push(`A deviation was added: ${line}`)
  for (const line of assignment.inputs.deviations)
    if (!now.deviations.includes(line)) out.push(`A deviation was taken out: ${line}`)
  return out
}

/**
 * What changed since an assignment was handed out, in words: the Plan, a deviation that was added
 * or taken out, or the code. Empty while the assignment still stands. An attestation or a remark in
 * the build log is not among them.
 */
export async function staleInputs(ctx: Ctx, task: Task, assignment: Assignment): Promise<string[]> {
  const out = await staleContext(ctx, task, assignment)
  if (assignment.recovery) {
    const selected = await selectedReviewCandidate(ctx, task).catch(() => null)
    if (selected?.id !== assignment.recovery || selected.choice.head !== assignment.head) {
      out.push("The selected review candidate changed")
      return out
    }
  }
  try {
    if (assignment.revision !== (await buildRevision(ctx, task))) out.push("The code changed")
  } catch {
    // No recorded base: nothing to compare the code with.
  }
  return out
}

const isNonEmptyString = (v: unknown): v is string => typeof v === "string" && v.length > 0

function isValidNullSourceAssignment(a: Assignment): boolean {
  const validId = typeof a.id === "string" && /^[A-Za-z0-9-]{1,128}$/.test(a.id)
  const validIter = Number.isSafeInteger(a.iteration) && a.iteration >= 1
  const validHead = typeof a.head === "string" && OBJECT_ID.test(a.head)
  const validNote = isNonEmptyString(a.note) && a.note.length <= 8192
  const validFields = isNonEmptyString(a.revision) && isNonEmptyString(a.context)
  return [validId, validIter, validHead, validNote, validFields].every(Boolean)
}

export async function readAssignment(ctx: Ctx, task: Task): Promise<Assignment | null> {
  try {
    const record: unknown = JSON.parse(await ctx.fs.readFile(receiptPath(task)))
    if (record === null || typeof record !== "object" || Array.isArray(record)) return null
    const assignment = record as Assignment
    if (assignment.source === null && !isValidNullSourceAssignment(assignment)) return null
    return assignment
  } catch {
    return null
  }
}

export async function finishVerification(
  ctx: Ctx,
  task: Task,
  iteration: Iteration,
): Promise<void> {
  const assignment = await readAssignment(ctx, task)
  if (!assignment) throw new Error("Verification assignment disappeared")
  const proof: Record<string, string> = {}
  for (const verdict of iteration.verdicts) {
    for (const path of evidenceIn(verdict.text))
      proof[path] = await evidenceRevision(ctx, join(task.dir, path))
  }
  await ctx.fs.atomicWrite(
    receiptPath(task),
    `${JSON.stringify({ ...assignment, result: iteration.result, proof, counted: ctx.clock.now() })}\n`,
  )
}

/**
 * After a failed judge round: the build session committed code since the commit that round judged,
 * so its fix is in and the next round can judge it. The plan folder does not count.
 */
export async function fixCommittedSinceFailedRound(ctx: Ctx, task: Task): Promise<boolean> {
  const receipt = await readAssignment(ctx, task)
  // A failed round with no receipt names no commit to compare with: the next round judges the
  // build as it stands, so its gaps never hold the session in a loop it cannot leave.
  if (receipt === null || receipt.result !== "fail") return true
  const head = receipt.source?.commit ?? receipt.head
  if (head === undefined) return true
  return (
    (await codeDiffCode(ctx, task, head, "HEAD", { combined: receipt.combined === true })) === 1
  )
}

/** Code was committed since the commit the judge ruled on (a fix in Review); the plan folder does not count. */
export async function codeCommittedSinceJudged(ctx: Ctx, task: Task): Promise<boolean> {
  const receipt = await readAssignment(ctx, task)
  const head = receipt?.head
  if (receipt?.result !== "pass" || head === undefined) return false
  // Only the build's own files: in a shared checkout other sessions commit all day, and their
  // commits elsewhere do not change what the judge passed.
  const own = await buildOwnPaths(ctx, task).catch(() => null)
  // Git takes only paths inside the checkout; a plan may also name inputs outside it.
  const local = own === null ? null : revisionPaths(task.repoRoot, own).local
  if (local !== null && local.length === 0) return false
  return (
    (await codeDiffCode(ctx, task, head, "HEAD", {
      combined: receipt?.combined === true,
      only: local,
    })) === 1
  )
}
