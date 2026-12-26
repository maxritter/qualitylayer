// What the person's answer to Verify's exit question does (verify-exit.ts asks it): one more fix round,
// or red project checks kept red for their review. Each is recorded with the answer that asked for it.

import { answerMove, currentFacts, exitPick, explicitKeep, keepHolds, pendingExit } from "#engine"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { EXIT_KEEP, EXIT_ROUND } from "../engine-client/contract.ts"
import { projectRedState } from "../red-checks.ts"
import { type AnsweredQuestion, answeredQuestions } from "../task/question.ts"
import { appendEvent, readEvents, type Task } from "../task/store.ts"
import { refused } from "./refusal.ts"
import { exitPath, openExitQuestion } from "./verify-exit-file.ts"

async function missingExitAnswer(ctx: Ctx, task: Task, id: string): Promise<Result<never>> {
  return (await openExitQuestion(ctx, task, id))
    ? refused(`The person has not answered the exit question (id ${id}) yet.`, [
        { what: "their answer", move: "qualitylayer next" },
      ])
    : refused(`Verify's exit question (id ${id}) has not been asked.`, [
        { what: "the exit question to ask", move: "qualitylayer brief verify" },
      ])
}

/**
 * `verify fix` on an exit: the person's answer asks for one more fix round. It is recorded with
 * their answer and raises the cap by one; the task stays in Verify, in its fix round.
 */
export async function takeAskedRound(ctx: Ctx, task: Task): Promise<Result<Task>> {
  const exit = await pendingExit(ctx, task)
  if (exit === null)
    return refused("No Verify exit waits for an answer, so there is no round to take.", [
      { what: "Verify going on", move: "qualitylayer verify judge" },
    ])
  const answer = (await answeredQuestions(ctx, task)).findLast((a) => a.id === exit.id)
  if (answer === undefined) return missingExitAnswer(ctx, task, exit.id)
  if (exitPick(exit, answer)?.label !== EXIT_ROUND)
    return refused(`The person answered "${answer.choice}", not "${EXIT_ROUND}".`, [
      { what: "act on their answer", move: answerMove(exitPick(exit, answer)?.label) },
    ])
  if (!exit.fixable)
    return refused("The last judgement passed: there is nothing for a fix round to fix.", [
      { what: "the person's answer, acted on", move: answerMove(exitPick(exit, answer)?.label) },
    ])
  await appendEvent(ctx, task, {
    event: "fix_round_asked",
    by: "user",
    exit: exit.id,
    answer: { id: answer.id, choice: EXIT_ROUND, at: answer.at, via: answer.via ?? null },
  })
  await ctx.fs.remove(exitPath(task))
  return ok(task)
}

function isDirectKeepLabel(text: string): boolean {
  const lower = text.trim().toLowerCase()
  return (
    lower === EXIT_KEEP.toLowerCase() ||
    /\bkeep\s+(?:it\s+)?red\b/.test(lower) ||
    /\bhand\s*over\s+red\b/.test(lower)
  )
}

function isDirectKeepChoice(answer: AnsweredQuestion): boolean {
  return [answer.choice, ...(answer.pickedLabels ?? [])].some(isDirectKeepLabel)
}

function isEligibleDirectKeep(
  answer: AnsweredQuestion,
  spentAts: ReadonlySet<number>,
  latestRedAt: number,
): boolean {
  if (answer.reopened || spentAts.has(answer.at) || answer.at < latestRedAt) return false
  if (typeof answer.id === "string" && answer.id.startsWith("verify-exit-")) return false
  return isDirectKeepChoice(answer)
}

async function takeDirectKeptRed(ctx: Ctx, task: Task): Promise<Result<Task>> {
  const { red } = await projectRedState(ctx, task)
  const facts = red.length > 0 ? await currentFacts(ctx, task) : null
  if (facts === null)
    return refused("No red project check waits for a Keep answer.", [
      { what: "the project checks and Verify state", move: "qualitylayer verify judge" },
    ])
  const latestRedAt = Math.max(0, ...red.map((check) => check.at))
  const events = await readEvents(ctx, task)
  const spentAts = new Set(
    events
      .filter((e) => e.event === "check_kept_red" && e.revision !== facts.revision)
      .map((e) => (e.answer as { at?: unknown } | undefined)?.at)
      .filter((at): at is number => typeof at === "number"),
  )
  const answers = await answeredQuestions(ctx, task)
  const direct = answers.findLast((a) => isEligibleDirectKeep(a, spentAts, latestRedAt))
  if (direct?.kind === "unsure")
    return refused(
      "The person answered Not sure, which cannot keep a red check red: only they can choose Keep.",
      [
        {
          what: "the person's own explicit Keep choice",
          move: 'qualitylayer question ask \'{"question":"Keep the failing project checks red and open your review?","choices":["Keep it red and review it","One more fix round","Stop the task"],"recommended":0}\'',
        },
      ],
    )
  if (direct !== undefined) {
    await appendEvent(ctx, task, {
      event: "check_kept_red",
      by: "user",
      exit: direct.id ?? `question-${direct.number}`,
      revision: facts.revision,
      commands: facts.checks.map((check) => check.command),
      answer: {
        id: direct.id ?? null,
        choice: EXIT_KEEP,
        at: direct.at,
        via: direct.via ?? null,
      },
    })
    return ok(task)
  }
  const hadSpentExit = answers.some(
    (a) =>
      typeof a.id === "string" &&
      a.id.startsWith("verify-exit-") &&
      a.kind !== "unsure" &&
      isDirectKeepChoice(a),
  )
  if (hadSpentExit)
    return refused(
      "No Verify exit waits for a Keep answer: it was answered for code that has changed since, or it ended.",
      [{ what: "Verify going on", move: "qualitylayer verify judge" }],
    )
  return refused("The person has not chosen to keep the red check red for the current checks.", [
    {
      what: "the person's explicit Keep choice",
      move: 'qualitylayer question ask \'{"question":"Keep the failing project checks red and open your review?","choices":["Keep it red and review it","One more fix round","Stop the task"],"recommended":0}\'',
    },
  ])
}

/**
 * `verify keep-red`: the person's answer keeps the red project checks red and opens their review. It is their
 * authority, so it must be theirs: an explicit Keep (Not sure picks the agent's recommendation and
 * never counts), given for the code and the failures that are red now — whether to Verify's exit
 * question or to a direct Verify question (`question ask` or `question answered`). Both are recorded
 * with their answer; a later change to the code, or a check that goes red again or differently, is a
 * new decision. Their review shows the check red with their choice.
 */
export async function takeKeptRed(ctx: Ctx, task: Task): Promise<Result<Task>> {
  const exit = await pendingExit(ctx, task)
  if (exit === null) return takeDirectKeptRed(ctx, task)
  const answer = (await answeredQuestions(ctx, task)).findLast((a) => a.id === exit.id)
  if (answer === undefined) return missingExitAnswer(ctx, task, exit.id)
  if (!explicitKeep(exit, answer))
    return refused(
      answer.kind === "unsure"
        ? "The person answered Not sure, which cannot keep a red check red: only they can choose Keep."
        : `The person answered "${answer.choice}", not "${EXIT_KEEP}".`,
      [
        answer.kind === "unsure"
          ? { what: "the question asked again", move: "qualitylayer verify judge" }
          : { what: "act on their answer", move: answerMove(exitPick(exit, answer)?.label) },
      ],
    )
  if (exit.red === undefined || !(await keepHolds(ctx, task, exit))) {
    await ctx.fs.remove(exitPath(task))
    return refused(
      "The red checks or the code changed since the person chose Keep, so that answer is spent: what is red now is a new decision.",
      [{ what: "the new decision", move: "qualitylayer verify judge" }],
    )
  }
  await appendEvent(ctx, task, {
    event: "check_kept_red",
    by: "user",
    exit: exit.id,
    revision: exit.red.revision,
    commands: exit.red.checks.map((check) => check.command),
    answer: { id: answer.id, choice: EXIT_KEEP, at: answer.at, via: answer.via ?? null },
  })
  await ctx.fs.remove(exitPath(task))
  return ok(task)
}
