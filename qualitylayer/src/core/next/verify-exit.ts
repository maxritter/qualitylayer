// Verify's one exit: everything the agents can do is done, and a need only the person can meet is
// still open. The task stays in Verify and one question goes to the person. Everything else, a red
// check above all, is the agent's to settle (verify-final.ts). The exit is a record in the task's
// runtime folder (`verify-exit.json`); it ends once the need is met or the person changes the result.

import { exitQuestion, pendingExit } from "#engine"
import type { Ctx } from "../../ctx.ts"
import { EXIT_DONE, EXIT_STOP, type VerifyExit } from "../engine-client/contract.ts"
import { ANSWER_WAIT, outsideApp, waitWords } from "../gate/outside-wait.ts"
import {
  markSet,
  type Need,
  needKey,
  needThenDo,
  personNeeds,
  readNeeds,
  takeSetNeeds,
} from "../need/need.ts"
import { type AnsweredQuestion, answeredQuestions } from "../task/question.ts"
import { askedInAgent } from "../task/sides.ts"
import { appendEvent, readEvents, type Task } from "../task/store.ts"
import { typedChoice } from "../task/typed-choice.ts"
import { base, type NextPayload } from "./shared.ts"
import { exitPath, openExitQuestion } from "./verify-exit-file.ts"

export { openExitQuestion, readVerifyExit } from "./verify-exit-file.ts"
export { exitQuestion, type VerifyExit }

/**
 * What still waits once an agent has nothing left to do: the exit for the needs only the person can
 * meet, or the check of one they said is set. Null when no need is open.
 */
export async function needsExit(ctx: Ctx, task: Task): Promise<NextPayload | null> {
  const needs = await readNeeds(ctx, task)
  if (personNeeds(needs).length > 0) return openExit(ctx, task)
  const set = needs.filter((need) => need.state === "set")
  return set.length === 0
    ? null
    : base(task, {
        phase: "verify",
        instructions: set.map(needThenDo).join("\n"),
        then_do: "qualitylayer verify judge",
      })
}

/** Records the exit once for the same needs, and says what to do. */
async function openExit(ctx: Ctx, task: Task): Promise<NextPayload> {
  const known = await pendingExit(ctx, task)
  if (known !== null) return exitReply(ctx, task, known)
  const events = await readEvents(ctx, task)
  const needs = personNeeds(await readNeeds(ctx, task)).map(needKey)
  const nth = events.filter((e) => e.event === "verify_exit").length + 1
  const record: VerifyExit = {
    schema: 2,
    id: `verify-exit-${task.iterations}-${nth}`,
    at: ctx.clock.now(),
    seen: events.length + 1,
    needs,
  }
  await appendEvent(ctx, task, {
    event: "verify_exit",
    iteration: task.iterations,
    open: needs.length,
  })
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(exitPath(task), `${JSON.stringify(record)}\n`)
  return exitReply(ctx, task, record)
}

const LEFT = "Everything else is done; only the person can do what is left."
const MET =
  "A need that is met or no longer needed closes with `qualitylayer need resolved T<n>`, and Verify goes on."

const AMEND =
  'qualitylayer plan amend --by user --note "<what changes>" --asked "<their exact words>"'

/** What the person's answer calls for. Words that name no choice are read by the agent, never guessed here. */
async function answeredReply(
  ctx: Ctx,
  task: Task,
  needs: readonly Need[],
  { answer, choices }: { answer: AnsweredQuestion; choices: { label: string; words?: true }[] },
): Promise<NextPayload> {
  const named = answer.words === true ? typedChoice(answer.choice, choices) : null
  const label = named?.kind === "choice" ? choices[named.index]?.label : answer.choice
  const reply = (fields: NextPayload) =>
    base(task, { phase: "verify", answer: { choice: label ?? answer.choice }, ...fields })
  if (label === EXIT_DONE) {
    for (const need of needs) await markSet(ctx, task, need.for, "")
    const set = await takeSetNeeds(ctx, task)
    return reply({
      message: "The person says it is done.",
      instructions: set.map(needThenDo).join("\n"),
      then_do: "qualitylayer verify judge",
    })
  }
  if (label === EXIT_STOP)
    return reply({
      instructions: "The person chose to stop the task: run it.",
      then_do: "qualitylayer task abandon",
    })
  return reply({
    instructions: `Act on what the person said. When it changes what finished means, write it into the Plan's Done means and amend; when they gave no words for that, ask what should change with \`qualitylayer question ask\`. When it says that what they had to do is done, check it. ${MET} A point passes only when a judgement passes it.`,
    then_do: AMEND,
  })
}

/** The reply while an exit waits: the question to ask, the wait once it is asked, or what the answer calls for. */
export async function exitReply(ctx: Ctx, task: Task, exit: VerifyExit): Promise<NextPayload> {
  const needs = personNeeds(await readNeeds(ctx, task))
  const question = exitQuestion(exit, needs)
  const choices = question.choices as { label: string; words?: true }[]
  const answer = (await answeredQuestions(ctx, task)).findLast((a) => a.id === exit.id)
  if (answer !== undefined && !answer.reopened)
    return answeredReply(ctx, task, needs, { answer, choices })
  const shared = {
    phase: "verify",
    exit: { needs: needs.map(({ for: id, what, why }) => ({ for: id, what, why })) },
  }
  // The question is with the person already: nothing to ask again, and a move the agent can take.
  const waiting = await openExitQuestion(ctx, task, exit.id)
  if (waiting === null)
    return base(task, {
      ...shared,
      question,
      instructions: `${LEFT} Ask this reply's \`question\` once, exactly as given. ${MET}`,
      then_do: "qualitylayer question ask '<question as JSON>'",
    })
  const since = new Date(waiting.asked).toISOString()
  const waits = outsideApp(ctx, task) && !askedInAgent(task, [waiting])
  return base(task, {
    ...shared,
    asked: { id: waiting.id, number: waiting.number, since },
    instructions: `${LEFT} The question is with the person since ${since}: it is asked once, so do not send it again. ${MET} Otherwise ${waits ? waitWords(ctx, ANSWER_WAIT, "the person answers") : "end your turn cleanly until they reply."}`,
    then_do: waits ? ANSWER_WAIT : "qualitylayer verify judge",
  })
}
