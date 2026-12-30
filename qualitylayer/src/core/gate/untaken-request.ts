// What the person sent the final review back for, while nobody took it up: their comments have no
// answer and the code and the Plan are still the ones they refused. No check or judgement of that
// same version turns the page to them again, or the request could be approved away.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { verificationContextRevision } from "../verification.ts"
import { resolveComments } from "./comment-resolve.ts"
import { openFeedback } from "./comment-round.ts"
import { type Comment, readComments } from "./comment-types.ts"
import { freshFinalContext } from "./gate-phase.ts"
import { FINAL, gateKey, readGate } from "./gate-types.ts"
import { buildRevision } from "./revision.ts"

/** The comments that hold the final review back; none once a change, an amendment or an answer took them up. */
export async function untakenRequest(ctx: Ctx, task: Task): Promise<Comment[]> {
  const gate = await readGate(ctx, task)
  if (gate?.target !== FINAL || gate.decision !== "changes" || !gate.finalReview) return []
  const asked = (await readComments(ctx, task)).filter(
    (c) =>
      (c.round ? c.round.id === gateKey(gate) : c.doc === FINAL) &&
      c.delivered === true &&
      c.answer === undefined &&
      c.resolved === undefined,
  )
  if (asked.length === 0) return []
  const reading = freshFinalContext(ctx)
  const same =
    (await buildRevision(reading, task)) === gate.finalReview.code &&
    (await verificationContextRevision(reading, task)) === gate.finalReview.basis
  return same ? asked : []
}

/** Said in words to the whole change: no place on a page or in the code where an answer would stand. */
const inWords = ({ quote, anchor, build, spot, item }: Comment): boolean =>
  quote === "" && [anchor, build, spot, item].every((place) => place === undefined)

/**
 * A wish they sent the review back with, in words, is dealt with once the code moved on from what they
 * refused: the next review shows it, and nobody has to answer it beside.
 */
export async function closeWorkedWishes(ctx: Ctx, task: Task): Promise<void> {
  const gate = await readGate(ctx, task)
  if (gate?.target !== FINAL || gate.decision !== "changes" || !gate.finalReview) return
  const wishes = (await readComments(ctx, task)).filter(
    (c) => c.round?.id === gateKey(gate) && openFeedback(c) && inWords(c),
  )
  if (wishes.length === 0) return
  if ((await buildRevision(freshFinalContext(ctx), task)) === gate.finalReview.code) return
  await resolveComments(
    ctx,
    task,
    wishes.map(({ id }) => id),
  )
}
