// What `next` says beside the Plan step's own line: the questions that still wait for the person, and
// a Plan with no Done means step. Read only, like the rest of the compass.

import type { Ctx } from "../../ctx.ts"
import { wasDrafted } from "../gate/draft.ts"
import { planHasNoStep, STEP_SHAPE } from "../plan-proof.ts"
import { questionsBeforeApproval, waitWords } from "../task/question-waiting.ts"
import type { Task } from "../task/store.ts"
import type { Move, MoveState } from "./moves.ts"

const POLL: Move = {
  command: "qualitylayer question poll",
  does: "take the answers the person gave",
  by: "agent",
}

const waitingNote = (count: number): string =>
  `${waitWords(count)}: go on with what does not depend on ${count === 1 ? "it" : "them"}. The Plan cannot be approved before that.`

const NO_STEP_NOTE = `The Plan has no Done means step, so nothing will prove the change. Write one ${STEP_SHAPE}, then run \`qualitylayer plan draft\`.`

/**
 * The Plan step's extra lines and move: what waits for the person, and the step the Plan lacks.
 * `questionNamed`: the step's own line already names the question that waits.
 */
export async function planNotes(
  ctx: Ctx,
  task: Task,
  state: MoveState,
  questionNamed: boolean,
): Promise<{ notes: string[]; moves: Move[] }> {
  if (state.stage !== "plan" || state.gate === "approved") return { notes: [], moves: [] }
  const waiting = questionNamed ? 0 : await questionsBeforeApproval(ctx, task)
  // Before its first draft the Plan is still being written: a missing step is no news.
  const written = state.gate !== "none" || (await wasDrafted(ctx, task))
  const noStep = written && (await planHasNoStep(ctx, task))
  return {
    notes: [...(waiting > 0 ? [waitingNote(waiting)] : []), ...(noStep ? [NO_STEP_NOTE] : [])],
    moves: waiting > 0 ? [POLL] : [],
  }
}
