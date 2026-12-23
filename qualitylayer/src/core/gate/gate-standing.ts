import type { Ctx } from "../../ctx.ts"
import { changeCount, type DecidedItem, flattenItems, targetOf } from "../items.ts"
import { openItemsOf } from "../open-items.ts"
import { fixesBuilt } from "../review/triage.ts"
import { type ClosingPass, judgedOn } from "../ship/closing-record.ts"
import { taskItems } from "../task/items.ts"
import type { Task } from "../task/store.ts"
import { passStanding } from "../verification.ts"
import { type Comment, readComments } from "./comments.ts"
import { freshFinalContext } from "./gate-phase.ts"
import { FINAL, type GateFile, type ReviewStanding, readGate } from "./gate-types.ts"
import { reviewTargets } from "./revision.ts"

const OPEN_SHOWN = 3

/**
 * Every item the gate covers, flat, with the answer this decision gives it; null when they cannot
 * be read. A decision made outside the App delivers no answer: one picked and never sent is not
 * an answer to this decision, so it is recorded as none.
 */
export async function coveredItems(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  fromApp: boolean,
): Promise<Record<string, DecidedItem> | null> {
  try {
    const covered: Record<string, DecidedItem> = {}
    for (const item of flattenItems(await taskItems(ctx, task, gate))) {
      if (targetOf(item.step) !== gate.target) continue
      const unsentPick = item.state === "chosen"
      covered[item.id] = {
        answer: unsentPick && !fromApp ? null : (item.answer?.kind ?? null),
        digest: item.digest ?? "",
      }
    }
    return covered
  } catch {
    return null
  }
}

function matchesCoveredItem(c: Comment, covered: Record<string, DecidedItem> | null): boolean {
  const authorityOk =
    c.authorityDigest === undefined ||
    (c.item !== undefined && covered?.[c.item]?.digest === c.authorityDigest)
  const itemKnown =
    c.kind === undefined || c.item === undefined || covered === null || c.item in covered
  return authorityOk && itemKnown
}

/** The covered items and the answers still drafts at an open gate. */
export async function unsentAnswers(ctx: Ctx, task: Task, gate: GateFile, fromApp: boolean) {
  const targets = reviewTargets(gate.target, task)
  const covered = await coveredItems(ctx, task, gate, fromApp)
  // An answer to an item that no longer exists (its words changed, so its id did) counts for nothing.
  const unsent = (await readComments(ctx, task)).filter(
    (c) =>
      c.delivered !== true &&
      targets.includes(c.doc) &&
      c.build === undefined &&
      matchesCoveredItem(c, covered),
  )
  return { covered, unsent }
}

/** Whether an approval sent from the App now would be recorded as changes: an unsent answer asks for one. */
export async function approvalWouldAskChanges(ctx: Ctx, task: Task): Promise<boolean> {
  const gate = await readGate(ctx, task)
  if (gate === null || gate.settled === true || gate.decision !== "pending") return false
  if (gate.target === FINAL) return false
  const { unsent } = await unsentAnswers(ctx, task, gate, true)
  return changeCount(unsent.flatMap((c) => (c.kind !== undefined ? [{ kind: c.kind }] : []))) > 0
}

async function judgedPass(ctx: Ctx, task: Task) {
  const pass = await passStanding(ctx, task)
  // Agreed fixes committed since the author decided are a fresh look at changed code.
  return { pass, fixes: pass.stands && (await fixesBuilt(ctx, task)) }
}

/** `reviewStanding`'s pass alone: a page that polls it does not read every open item again. */
export async function passStandsNow(ctx: Ctx, task: Task): Promise<boolean> {
  const { pass, fixes } = await judgedPass(ctx, task)
  return pass.stands && !fixes
}

/**
 * Whether Review stands, and if not, what holds it. Verify's "the pass stands" (next/verify.ts),
 * Review's `next` (next.ts) and the final approval (`record`) all ask this one function, so a task
 * is never sent to Review that Review would send back, or the other way round.
 */
export async function reviewStanding(ctx: Ctx, task: Task): Promise<ReviewStanding> {
  const { pass, fixes } = await judgedPass(ctx, task)
  const open = await openItemsOf(ctx, task)
  const people = open.some((item) => item.source === "need" || item.source === "question")
  const passStands = pass.stands && !fixes
  const settled = passStands && open.length === 0
  const moved = pass.stands
    ? fixes
      ? ["The fixes the author agreed to are committed"]
      : []
    : pass.moved
  const listed = open
    .slice(0, OPEN_SHOWN)
    .map((item) => item.said?.lead.replace(/:$/, "") ?? item.text)
    .join("; ")
  const still =
    open.length === 0
      ? []
      : [
          `Still open: ${listed}${open.length > OPEN_SHOWN ? ` and ${open.length - OPEN_SHOWN} more` : ""}`,
        ]
  return {
    passStands,
    settled,
    recheck: !passStands || (!settled && !people),
    open,
    why: [...moved, ...still].join(". "),
    codeMoved: fixes || (!pass.stands && pass.moved.some((words) => /^The code\b/.test(words))),
  }
}

/**
 * What the closing record says of the judge's pass when the approval is applied: it covers the
 * approved code, or it was given on an earlier commit. The approval closes the task either way; a
 * pass that cannot be read now is not claimed, and neither is one whose recheck was `unfinished`
 * when the person approved (the task was back in Verify or Implement).
 */
export async function passAtClosing(
  ctx: Ctx,
  task: Task,
  unfinished = false,
): Promise<ClosingPass> {
  try {
    const standing = await reviewStanding(freshFinalContext(ctx), task)
    if (standing.passStands && !unfinished) return { stands: true }
    // What the last judgement that passed was given on, not a judge handed out since.
    return { stands: false, ...(await judgedOn(ctx, task, standing.codeMoved)) }
  } catch {
    return { stands: false, commit: null, code: true }
  }
}

/** The passing review covers the code and scope as they are, and nothing is left open. */
export async function reviewSettled(ctx: Ctx, task: Task): Promise<boolean> {
  return (await reviewStanding(ctx, task)).settled
}
