import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { detectAgent } from "../agents/detect.ts"
import { hasReviewCandidate, selectedReviewCandidate } from "../review-candidate.ts"
import { currentTaskRecordOwner } from "../task/answer-migration.ts"
import { appendEvent, loadTask, type Task, touchSession } from "../task/store.ts"
import { asComment, takenSince } from "../team/comments.ts"
import { recoverRound } from "./comment-round.ts"
import { delivered, takeImmediate } from "./comments.ts"
import { planApprovalLock } from "./gate-late.ts"
import { applyApprovedDecision, applyChangesDecision } from "./gate-settle-apply.ts"
import {
  FINAL,
  type GateFile,
  type GateOutcome,
  gateKey,
  gateOpenCommand,
  gateStageConverged,
  PLAN_APPROVED_RULE,
  PLAN_TARGET,
  readGate,
  replaced,
  writeGate,
} from "./gate-types.ts"
import { lockPath } from "./lock.ts"
import { reviewTargets } from "./revision.ts"

/** How long applying a decision waits for another process that is applying it already. */
const SETTLE_WAIT_MS = 180_000

/** What a comment with an `item` is: the person's answer to one thing they were shown. */
const ITEM_NOTE =
  "A comment with an `item` and a `kind` is the user's answer to that one item; its `quote` names the item and its `remark` is what they wrote."

/** After an approval that carried answers. */
const NOTES_THEN = `The user approved and sent these notes along: answer each with \`qualitylayer comments resolve <id> --answer "<one line>"\`, then run \`qualitylayer next\`. ${ITEM_NOTE}`

async function buildSettledOutcome(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
): Promise<Result<GateOutcome>> {
  const targets = reviewTargets(gate.target, task)
  const owner = await currentTaskRecordOwner(ctx, task)
  const open = (owner ? await takeImmediate(ctx, task) : await delivered(ctx, task)).filter(
    (c) =>
      (c.round ? c.round.id === gateKey(gate) : targets.includes(c.doc)) &&
      c.answer === undefined &&
      c.resolved === undefined,
  )
  if (gate.decision === "approved") {
    return ok({
      decision: "approved",
      next: "qualitylayer next",
      ...(gate.target === PLAN_TARGET ? { afterApproval: PLAN_APPROVED_RULE } : {}),
      ...(open.length > 0 ? { notes: open, then: NOTES_THEN } : {}), // NOSONAR — JSON CLI protocol string field, not a thenable
    })
  }
  return ok({
    decision: "changes",
    ...(gate.requestChanges ? { requestChanges: gate.requestChanges } : {}),
    comments: [...open, ...(await takenSince(ctx, task, targets, gate.opened)).map(asComment)],
    then:
      gate.target === FINAL
        ? `Apply each comment, answer each with \`qualitylayer comments resolve <id> --answer "<one line on what changed>"\`, then run \`qualitylayer next\`. ${ITEM_NOTE}`
        : `Apply every comment, answer each with \`qualitylayer comments resolve <id> --answer "<one line on what changed>"\`, then run \`${gateOpenCommand(gate.target)}\`. ${ITEM_NOTE}`,
  })
}

async function commitAndApplyGate(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  input: { app: boolean; needsCommit: boolean; converged: boolean; force?: boolean },
): Promise<Result<GateFile>> {
  const { app, needsCommit, converged, force = false } = input
  if (needsCommit && gate.decision === "approved" && !converged && !force) {
    const locked = await planApprovalLock(ctx, task, gate)
    if (locked !== null) return err({ code: "review_pending", message: locked })
  }
  const planUnheard = app && gate.target === PLAN_TARGET && gate.decision === "approved"
  const committed: GateFile = needsCommit
    ? {
        ...gate,
        settled: true,
        settledAt: gate.settledAt ?? ctx.clock.now(),
        ...(planUnheard ? { settledByApp: true as const } : {}),
      }
    : gate
  // A request for changes is applied first, and can be applied again: a task cut off on its way back
  // to the stage that fixes it still has its decision to take up.
  if (needsCommit && committed.decision === "changes")
    await applyChangesDecision(ctx, task, committed)
  // Atomic single-file commit in gate.json BEFORE derived document/stage projections.
  if (needsCommit) await writeGate(ctx, task, committed)
  if (committed.decision === "approved") {
    const applied = await applyApprovedDecision(ctx, task, committed, { alreadyCommitted: true })
    if (!applied.ok) return applied
  }
  if (committed.target === FINAL) await ctx.fs.remove(join(task.runtimeDir, "closing-pending"))
  if (needsCommit) {
    if (!app) await touchSession(ctx, task, detectAgent(ctx.env), "busy")
    await appendEvent(ctx, task, {
      event: "gate_settled",
      target: committed.target,
      decision: committed.decision,
    })
  }
  return ok(committed)
}

async function settleUnlocked(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  app = false,
  force = false,
): Promise<Result<GateOutcome>> {
  if (gate.decision === "pending")
    return err({ code: "no_gate", message: "the gate has no decision to settle" })
  await recoverRound(ctx, task, gate)
  const converged = gate.decision === "approved" && gateStageConverged(task, gate)
  const needsCommit = gate.settled !== true
  const needsConverge = gate.decision === "approved" && !converged
  if (needsCommit || needsConverge) {
    const committed = await commitAndApplyGate(ctx, task, gate, {
      app,
      needsCommit,
      converged,
      force,
    })
    return committed.ok ? buildSettledOutcome(ctx, task, committed.data) : committed
  }
  if (!app && gate.settledByApp === true) {
    const { settledByApp: _, ...announced } = gate
    await writeGate(ctx, task, announced)
  }
  return buildSettledOutcome(ctx, task, gate)
}

/**
 * Apply a recorded decision exactly once and return the outcome. Whoever comes first applies it:
 * the agent's `wait`, a verb such as `build start` or `ship`, or the App's *Approve and open a pull request* (`app`), which needs
 * the closing record written before it pushes. The App is no agent session, so it leaves the
 * session's state alone. Concurrent callers wait for the same closing transaction.
 */
export async function settle(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  options: { app?: boolean; force?: boolean } = {},
): Promise<Result<GateOutcome>> {
  let shipping = task
  const settled = await ctx.fs.withLock(
    lockPath(task),
    async () => {
      const current = await readGate(ctx, task)
      if (current === null || current.id !== gate.id) return replaced(gate.target)
      const saved = await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)
      if (saved === null)
        return err({ code: "no_gate", message: "The task is no longer available" })
      if (
        current.target === FINAL &&
        current.decision === "approved" &&
        (await hasReviewCandidate(ctx, saved))
      ) {
        const selected = await selectedReviewCandidate(ctx, saved).catch(() => null)
        if (!selected || current.approvedHead !== selected.choice.head) {
          return err({
            code: "no_gate",
            message: "The approved candidate moved. Its approval remains in the record.",
          })
        }
        shipping = { ...saved, repoRoot: selected.choice.checkout }
      } else {
        shipping = saved
      }
      return settleUnlocked(ctx, shipping, current, options.app === true, options.force === true)
    },
    { waitMs: SETTLE_WAIT_MS },
  )
  if (settled.ok && gate.target === FINAL && options.app !== true) {
    const { openChosenPullRequest } = await import("../../server/api.ts")
    await openChosenPullRequest(ctx, shipping).catch(() => null)
  }
  return settled
}
