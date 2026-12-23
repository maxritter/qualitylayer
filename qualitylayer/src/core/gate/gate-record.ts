import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { changeCount } from "../items.ts"
import type { Task } from "../task/store.ts"
import { decidedPage } from "./decided-page.ts"
import { applyAppDraftSideEffects, validateApprovalGuards } from "./gate-record-guards.ts"
import { persistRecordedDecision } from "./gate-record-persist.ts"
import { checkGateIdentity, resolveRecordableGate } from "./gate-record-resolve.ts"
import { settle } from "./gate-settle.ts"
import { unsentAnswers } from "./gate-standing.ts"
import { FINAL, type Recorded, type RecordOptions, readGate } from "./gate-types.ts"
import { lockPath } from "./lock.ts"

async function recordUnlocked(
  ctx: Ctx,
  initialTask: Task,
  initialDecision: "approved" | "changes",
  options: RecordOptions,
): Promise<Result<Recorded>> {
  const resolved = await resolveRecordableGate(ctx, initialTask, initialDecision, options)
  if ("done" in resolved) return resolved.done
  const { task, gate } = resolved
  const personsFinal = initialDecision === "approved" && gate.target === FINAL
  const identity = checkGateIdentity(gate, personsFinal, options)
  if (!identity.ok || identity.data === "already_approved")
    return identity.ok ? ok({ target: FINAL, decision: initialDecision }) : identity

  const fromApp = options.by === "cockpit" || options.carryAnswers === true
  const { covered, unsent } = await unsentAnswers(ctx, task, gate, fromApp)
  const pendingNonFinal = fromApp && gate.target !== FINAL && gate.decision === "pending"
  if (pendingNonFinal) await applyAppDraftSideEffects(ctx, task, unsent, covered)

  const asking =
    pendingNonFinal && initialDecision === "approved"
      ? changeCount(unsent.flatMap((c) => (c.kind !== undefined ? [{ kind: c.kind }] : [])))
      : 0
  const decision: "approved" | "changes" = asking > 0 ? "changes" : initialDecision

  const guarded =
    decision === "approved" && gate.decision === "pending"
      ? await validateApprovalGuards(ctx, task, gate, options)
      : ok(undefined)
  if (!guarded.ok) return guarded
  if (gate.decision !== "pending") {
    return err({
      code: "no_gate",
      message: `this was already decided (${gate.decision}, by ${gate.by ?? "chat"})`,
    })
  }
  const page = await decidedPage(ctx, task, gate, decision, options)
  if (!page.ok) return page
  return persistRecordedDecision({
    ctx,
    task,
    gate,
    decision,
    options,
    approvedRevision: guarded.data,
    page: page.data,
    answers: decision === "changes" || fromApp ? unsent : [],
    covered,
    turned: asking > 0,
  })
}

/**
 * Save a decision and nothing more: the first half of `record`. Single writer of gate.json
 * decisions. Every route a person decides by goes through `record`; this is exported for what
 * comes after a save that was cut off before it was applied (`settle` takes it up).
 */
export async function saveDecision(
  ctx: Ctx,
  task: Task,
  decision: "approved" | "changes",
  options: RecordOptions = {},
): Promise<Result<Recorded>> {
  return ctx.fs.withLock(lockPath(task), () => recordUnlocked(ctx, task, decision, options))
}

/**
 * Record a decision. Approvals (Plan or final Review) and final Review change requests settle at
 * once, here, so no route can differ: the App's button and question card, the agent's picker,
 * their words in the chat, their own terminal, in Plan, Review or during a recheck. It waits for
 * no agent. A settle that cannot run now is taken up by the next move (`settle` again); the
 * decision is saved either way.
 */
export async function record(
  ctx: Ctx,
  task: Task,
  decision: "approved" | "changes",
  options: RecordOptions = {},
): Promise<Result<Recorded>> {
  const recorded = await saveDecision(ctx, task, decision, options)
  if (recorded.ok && (recorded.data.decision === "approved" || recorded.data.target === FINAL)) {
    const saved = await readGate(ctx, task)
    if (saved && saved.decision !== "pending" && !saved.settled)
      await settle(ctx, task, saved, {
        app: options.by === "cockpit",
        force: options.force === true,
      }).catch(() => undefined)
  }
  return recorded
}
