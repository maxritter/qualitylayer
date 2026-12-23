import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { takeTeam } from "../team/comments.ts"
import { gateStop, withCommentRound } from "./comment-round.ts"
import type { Comment } from "./comments.ts"
import { type GateFile, gateKey, writeGate } from "./gate-types.ts"
import { reviewTargets } from "./revision.ts"

export async function recordGateRound(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  answers: Comment[] = [],
) {
  if (gate.decision === "pending") throw new Error("Cannot deliver comments before the decision")
  const stop = await gateStop(ctx, task, gate.target)
  const count = await withCommentRound(ctx, task, {
    stop,
    round: { id: gateKey(gate), decision: gate.decision },
    save: async (commentIds) => {
      await writeGate(ctx, task, { ...gate, commentIds })
      return commentIds.length
    },
    accepted: () => true,
    answers,
  })
  const team =
    gate.decision === "changes" ? await takeTeam(ctx, task, reviewTargets(gate.target, task)) : []
  return count + team.length || undefined
}
