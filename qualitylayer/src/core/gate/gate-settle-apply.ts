import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { parseDoc, patchFrontmatter } from "../docs/frontmatter.ts"
import { recordApprovedBuild } from "../done/build.ts"
import { refreshPages } from "../pages/refresh.ts"
import { hasReviewCandidate, selectedReviewCandidate } from "../review-candidate.ts"
import { readShipRecord, writeShipRecord } from "../ship/choice.ts"
import { closeTask, publishClosingRecord } from "../ship/closing-record.ts"
import { advance } from "../task/machine.ts"
import { returnForChanges } from "../task/return-for-changes.ts"
import { loadTask, patchReadme, type Task } from "../task/store.ts"
import { recordRequestComment } from "./comment-round.ts"
import { planApprovalLock } from "./gate-late.ts"
import { approvalPhase, pendingDecision } from "./gate-phase.ts"
import { stampApprovedDocuments } from "./gate-settle-stamp.ts"
import { passAtClosing } from "./gate-standing.ts"
import {
  approvedCommit,
  FINAL,
  type GateFile,
  gateKey,
  gateStageConverged,
  isDocument,
} from "./gate-types.ts"
import { reviewTargets } from "./revision.ts"

/**
 * The person's words with Request changes become a comment on the document they decided on, once:
 * the agent takes, applies and answers it like any other (a picker's "Other", a typed reply).
 */
async function requestAsComment(ctx: Ctx, task: Task, gate: GateFile): Promise<void> {
  const text = gate.requestChanges?.text.trim()
  if (!text) return
  const doc = reviewTargets(gate.target, task)[0] ?? gate.target
  await recordRequestComment(ctx, task, gateKey(gate), doc, text)
}

async function prepareFinalApprovalClosing(ctx: Ctx, task: Task, gate: GateFile): Promise<void> {
  const chosen = gate.ship
  const shipping = await readShipRecord(ctx, task)
  if (chosen !== undefined && (shipping?.choice !== chosen || shipping.state === undefined)) {
    await writeShipRecord(ctx, task, {
      choice: chosen,
      ...(chosen === "pull-request" ? { state: "opening" as const } : {}),
    })
  } else if (shipping === null) {
    await writeShipRecord(ctx, task, { choice: "only" })
  }
  await refreshPages(ctx, { ...task, stage: "verify" }, { review: true })
  await ctx.fs.atomicWrite(join(task.runtimeDir, "closing-pending"), `${gate.id}\n`)
}

async function advanceGateStage(ctx: Ctx, task: Task, gate: GateFile): Promise<Result<Task>> {
  const unfinished =
    gate.approvedDuring !== undefined || (await approvalPhase(ctx, task)) !== "review"
  const pass = gate.target === FINAL ? await passAtClosing(ctx, task, unfinished) : undefined
  if (gate.target === FINAL) await prepareFinalApprovalClosing(ctx, task, gate)
  const effect =
    gate.target === FINAL
      ? {
          effect: (updated: Task) =>
            closeTask(ctx, updated, {
              ...(pass !== undefined
                ? { pass, passNow: () => passAtClosing(ctx, task, unfinished) }
                : {}),
              approved: { head: approvedCommit(gate), change: gate.approvedChange ?? null },
            }),
        }
      : {}
  const advanced = await advance(ctx, task, "gate_approved", {
    ...effect,
    decidedBy: gate.by === "cockpit" ? "app" : "cli",
  })
  if (advanced.ok || advanced.error.code !== "illegal_transition") return advanced
  const fresh = await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)
  return fresh !== null && gateStageConverged(fresh, gate) ? ok(fresh) : advanced
}

async function publishFinalClosing(ctx: Ctx, task: Task): Promise<Result<void>> {
  try {
    await publishClosingRecord(ctx, task)
    return ok(undefined)
  } catch (cause) {
    return err({
      code: "bad_args",
      message: `The approved closing record is ready but publication failed: ${String(cause)}. Run qualitylayer ship to retry without asking for approval again.`,
    })
  }
}

export async function applyApprovedDecision(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  options: { alreadyCommitted?: boolean } = {},
): Promise<Result<void>> {
  if (gateStageConverged(task, gate)) {
    await patchReadme(ctx, task, { gate: null })
    return ok(undefined)
  }
  if (!options.alreadyCommitted) {
    const locked = await planApprovalLock(ctx, task, gate)
    if (locked !== null) return err({ code: "review_pending", message: locked })
  }
  await stampApprovedDocuments(ctx, task, gate)
  const advanced = await advanceGateStage(ctx, task, gate)
  if (!advanced.ok) return advanced
  await patchReadme(ctx, advanced.data, { gate: null })
  if (gate.target === FINAL) return publishFinalClosing(ctx, advanced.data)
  // The approval stands without it: `done` records the build's start where Git could not answer now.
  await recordApprovedBuild(ctx, advanced.data).catch(() => undefined)
  return ok(undefined)
}

/** The person's request, applied: their words are a comment and the task is where the factory fixes it. */
export async function applyChangesDecision(ctx: Ctx, task: Task, gate: GateFile): Promise<void> {
  await patchReadme(ctx, task, { gate: null })
  if (isDocument(gate.target)) {
    const docPath = join(task.dir, gate.target)
    if (await ctx.fs.exists(docPath)) {
      const text = await ctx.fs.readFile(docPath)
      if (parseDoc(text).frontmatter?.status !== "draft") {
        await ctx.fs.writeFile(docPath, patchFrontmatter(text, { status: "draft" }))
      }
    }
  }
  await requestAsComment(ctx, task, gate)
  await returnForChanges(ctx, task, gate)
}

/** A settled approval the task has left behind: it was applied and never moves the task again. */
async function appliedBefore(ctx: Ctx, task: Task, gate: GateFile): Promise<boolean> {
  if (gate.settled !== true || gate.decision !== "approved") return false
  return !gateStageConverged(task, gate) && (await pendingDecision(ctx, task)) === null
}

/** The task a decision is applied to: as it is saved, in the checkout whose change was approved. */
export async function taskToSettle(ctx: Ctx, task: Task, gate: GateFile): Promise<Result<Task>> {
  const refused = (message: string) => err({ code: "no_gate" as const, message })
  const saved = await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)
  if (saved === null) return refused("The task is no longer available")
  if (await appliedBefore(ctx, saved, gate))
    return refused("This approval was applied already, and the task went on since.")
  const final = gate.target === FINAL && gate.decision === "approved"
  if (!final || !(await hasReviewCandidate(ctx, saved))) return ok(saved)
  const selected = await selectedReviewCandidate(ctx, saved).catch(() => null)
  return selected && approvedCommit(gate) === selected.choice.head
    ? ok({ ...saved, repoRoot: selected.choice.checkout })
    : refused("The approved candidate moved. Its approval remains in the record.")
}
