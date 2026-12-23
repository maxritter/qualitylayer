// The place question: the first task started in an agent, with nothing chosen yet, asks once
// where the person answers questions and approves. The pick is saved as both Workflow rows, so no
// later task asks again, and this task moves to match. Its words are here; it is asked and recorded
// like any other question, through the agent's picker, typed words or the App.

import type { Ctx } from "../../ctx.ts"
import { AGENT_NAMES, isNativeAgent } from "../agents/ids.ts"
import { writeConfig } from "../config.ts"
import type { Answers } from "../config-values.ts"
import { PLACE_QUESTION, PLACE_QUESTION_ID } from "./place-question.ts"
import { patchReadme, type Task } from "./store.ts"

export { PLACE_QUESTION_ID }

/** Each choice's two sides, in the order the question lists them. */
const SIDES: readonly { answers: Answers; approvals: Answers }[] = [
  { answers: "terminal", approvals: "terminal" },
  { answers: "app", approvals: "app" },
  { answers: "terminal", approvals: "app" },
]

/** The question as `question show` takes it, naming the agent that asks. */
export function placeQuestion(agent: string): Record<string, unknown> {
  const here = isNativeAgent(agent) ? `Here in ${AGENT_NAMES[agent]}` : "Here in your agent"
  return {
    id: PLACE_QUESTION_ID,
    question: PLACE_QUESTION,
    choices: [
      { label: here, detail: "Questions and approvals stay in this chat." },
      { label: "In the App", detail: "Questions and approvals open in the QualityLayer App." },
      {
        label: "Questions here, approvals in the App",
        detail: "Answer in this chat; approve the Plan and the final Review in the App.",
      },
    ],
    recommended: 0,
    grade: 1,
    why: "Saved for every task you start in your agent; change it in Settings › General.",
  }
}

/** Save the picked choice as both Workflow rows and move the task's two sides with it. */
export async function applyPlacePick(
  ctx: Ctx,
  task: Pick<Task, "dir">,
  choices: readonly string[],
  choice: string,
): Promise<void> {
  const sides = SIDES[choices.indexOf(choice)]
  if (sides === undefined) return
  // Approvals on the questions' side are left to follow it (null), so either can move both later.
  const approvals = sides.approvals === sides.answers ? null : sides.approvals
  await writeConfig(ctx, { answers: sides.answers, approvals, answerPlaceChosen: true })
  await patchReadme(ctx, task, { answers: sides.answers, approvals }, "place_pick")
}
