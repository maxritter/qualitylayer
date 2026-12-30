// What a final approval stands on: the Review its page showed, and the work it covers.

import type { Ctx } from "../../ctx.ts"
import { approvedChange, reviewedChange } from "../ship/approved-change.ts"
import type { Task } from "../task/store.ts"
import { freshFinalContext, headNow } from "./gate-phase.ts"
import { FINAL, type GateFile, gateKey, type RecordOptions } from "./gate-types.ts"

/** Which earlier opening the approving page showed, when it was not the gate's own. */
export function approvedOnOf(
  gate: GateFile,
  decision: "approved" | "changes",
  options: RecordOptions,
): Pick<GateFile, "approvedOn" | "shownHead"> {
  if (decision !== "approved" || gate.target !== FINAL) return {}
  const named = options.gateId
  const earlier = named !== undefined && named !== gateKey(gate)
  const shown = earlier ? gate.earlierHeads?.[named] : gate.head
  return {
    ...(earlier ? { approvedOn: named } : {}),
    ...(shown !== undefined ? { shownHead: shown } : {}),
  }
}

/**
 * What the person's final approval covers: the commit and the files their review showed, as the last
 * passed `done` kept them; for a review given outside, the commit that review names and nothing else.
 * The closing record binds the approval to it, whenever the approval is applied; what came after the
 * review is a change since.
 */
export async function approvedWorkOf(
  ctx: Ctx,
  task: Task,
  { outside }: RecordOptions,
  rechecking = false,
): Promise<Pick<GateFile, "approvedHead" | "approvedChange">> {
  if (outside !== undefined)
    return { approvedHead: outside.revision, approvedChange: { committed: true, open: {} } }
  const seen = await reviewedChange(freshFinalContext(ctx), task).catch(() => null)
  if (seen !== null) return { approvedHead: seen.head, approvedChange: seen.change }
  // Until version 17: a review 16.0 opened kept nothing. It covers what is here as they approve, without
  // the files the agents were changing again (`rechecking`) beside committed work.
  const head = await headNow(ctx, task)
  if (head === null) return {}
  const work = await approvedChange(freshFinalContext(ctx), task, head).catch(() => null)
  if (work === null) return { approvedHead: head }
  return {
    approvedHead: head,
    approvedChange: rechecking && work.committed ? { committed: true, open: {} } : work,
  }
}
