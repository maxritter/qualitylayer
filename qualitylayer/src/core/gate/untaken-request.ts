// What the person sent the final review back for, while nobody took it up: their comments have no
// answer and the code and the Plan are still the ones they refused. No check or judgement of that
// same version turns the page to them again, or the request could be approved away.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { verificationContextRevision } from "../verification-receipt.ts"
import { lineOf } from "./comment-listing.ts"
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

/** What the agent does about them, each way out named. */
export function requestMoves(asked: readonly Comment[]): string {
  // Their own words, so an instruction: never inside the block that marks foreign text.
  const said = asked.map(lineOf).join("\n")
  return [
    "The person sent the review back, and the code and the Plan are still the ones they refused. They asked:",
    said,
    "Change what they ask for, then run `qualitylayer verify recheck`. When nothing has to change, say why with " +
      `\`qualitylayer comments resolve <id> --answer "<why>"\`, then run \`qualitylayer verify judge\`.`,
  ].join("\n")
}
