// What `next` says beside the Plan step's own line: the questions that still wait for the person.
// Read only, like the rest of the compass.

import type { Ctx } from "../../ctx.ts"
import { questionsBeforeApproval, waitWords } from "../task/question-waiting.ts"
import { asksInAgent } from "../task/sides.ts"
import type { Task } from "../task/store.ts"
import type { Move, MoveState } from "./moves.ts"

const POLL: Move = {
  command: "qualitylayer question poll",
  does: "take the answers the person gave",
  by: "agent",
}

/** A question asked in the agent's own dialog is answered there and not in the App until it is moved. */
const TO_APP: Move = {
  command: "qualitylayer task set answers=app",
  does: "the person would rather answer in the App: this task's open and later questions move there at once",
  by: "agent",
}

const waitingNote = (count: number): string =>
  `${waitWords(count)}: go on with what does not depend on ${count === 1 ? "it" : "them"}. The Plan cannot be approved before that.`

/**
 * The Plan step's extra lines and move: what waits for the person.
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
  if (waiting === 0) return { notes: [], moves: [] }
  return { notes: [waitingNote(waiting)], moves: asksInAgent(task) ? [POLL, TO_APP] : [POLL] }
}
