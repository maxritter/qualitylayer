// `done` while a factory's own stage holds the task: the stage ends, and QualityLayer goes on through
// the stages it runs itself until there is work for the agent, a review to start or a decision of the
// person. One call never ends two stages of the agent's work.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import {
  type ComponentCheckRecord,
  isSwitchedOff,
  type ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import { fileBriefs, stageAtWork } from "../done/handout.ts"
import { NO_ANSWER } from "../done/left-open.ts"
import type { DoneOptions, DoneReply } from "../done/types.ts"
import { GATE_WAIT } from "../gate/outside-wait.ts"
import { startHelpers } from "../helpers.ts"
import { stageWords } from "../integrations/ticket-file.ts"
import type { Task } from "../task/store.ts"
import { backgroundEnd, runIsOver } from "./background.ts"
import { changedSinceRound, foundBlock } from "./found-block.ts"
import { personRequest } from "./person-request.ts"
import { sentBack, stageCompassOf, waitOf } from "./stage-compass.ts"
import { type CompletedStage, completeStage } from "./stage-complete.ts"
import { ownStageRunning } from "./stage-hold.ts"
import { handOutReviews } from "./stage-review-handout.ts"
import { outsideWait } from "./stage-review-outside.ts"
import { pinnedRunOf, runsItself } from "./stage-text.ts"
import { doneCommand, saysResult } from "./stage-work.ts"

type OwnStage = NonNullable<ReturnType<typeof ownStageRunning>>
type Reply = Promise<Result<DoneReply> | null>

const DONE = "qualitylayer done"

const WORD: Record<ComponentCheckRecord["outcome"], string> = {
  passed: "passed",
  failed: "failed",
  "not-needed": "not needed",
  unavailable: "not run",
  unverified: "not run",
}

/** What holds nothing up still says so: nobody may read "passed" as "nothing found". */
function heldNothing(records: readonly ComponentCheckRecord[], back: boolean): string {
  const count = records
    .filter(({ outcome }) => outcome === "passed" || (outcome === "failed" && !back))
    .reduce((sum, { findings }) => sum + findings.length, 0)
  if (count === 0) return ""
  return count === 1
    ? "1 finding does not block: fix it or name it in the result."
    : `${count} findings do not block: fix them or name them in the result.`
}

/** Whether the stage's own result sent the change back: that reply names what failed itself (`sentBack`). */
function wentBack({ run, stage }: CompletedStage): boolean {
  const fact = run.attempts.findLast(({ stageId }) => stageId === stage.id)?.transitionTaken?.fact
  return fact === "suite.failed" || fact === "reviews.blocking"
}

/** `Pre-PR Checks: 2 passed, 1 not run.`, with one line per result that is not a pass. */
export function resultLine(done: CompletedStage): string {
  const { stage, records, page = "" } = done
  if (records.length === 0) return [`${stage.displayName} is done.`, page].filter(Boolean).join(" ")
  const counts = new Map<string, number>()
  for (const record of records) {
    const word = isSwitchedOff(record) ? "not run" : WORD[record.outcome]
    counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  const back = wentBack(done)
  const open = records.filter(
    ({ outcome }) =>
      outcome !== "passed" && outcome !== "not-needed" && !(back && outcome === "failed"),
  )
  return [
    `${stage.displayName}: ${[...counts].map(([word, n]) => `${n} ${word}`).join(", ")}.`,
    heldNothing(records, back),
    foundBlock(open),
    page,
  ]
    .filter(Boolean)
    .join("\n")
}

const said = (...parts: readonly (string | null | undefined)[]): string =>
  parts.filter(Boolean).join("\n\n")

/** The stage's words for the agent, and the command that ends it. */
async function stageReply(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  { stage, attempt }: OwnStage,
  lead: readonly string[],
): Reply {
  return ok({
    task: task.slug,
    kind: "stage",
    stage: stage.displayName,
    say: said(...lead, await personRequest(ctx, task, run), stageCompassOf(run)?.message),
    instructions: await stageWords(ctx, task, run),
    then_do: doneCommand(stage, attempt.attemptId),
  })
}

/** The run is over; null where nothing was said on the way there. */
async function overReply(
  task: Task,
  run: ResolvedFactoryRun,
  lead: readonly string[],
): Promise<DoneReply | null> {
  if (lead.length === 0) return null
  const end = run.pinnedSpec.background ? await backgroundEnd(task, said(...lead)) : null
  const say = end?.message ?? said(...lead, "The task is over.")
  return { task: task.slug, kind: "ready", say }
}

/** What the factory's own compass says: the person decides, or a stage has moves of its own. */
function compassReply(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  lead: readonly string[],
): DoneReply | null {
  const wait = waitOf(ctx, task)
  const own = stageCompassOf(run, wait)
  if (own === null) return null
  const base = { task: task.slug, say: said(...lead, own.message) }
  if (own.waiting_for)
    return {
      ...base,
      kind: "waiting",
      for: [own.waiting_for],
      ...(wait ? { wait: GATE_WAIT } : {}),
    }
  return {
    ...base,
    kind: "stage",
    stage: run.pinnedSpec.blueprint.stages[run.executingStageId ?? ""]?.displayName ?? "",
    instructions: own.moves.map(({ command, does }) => `- \`${command}\`: ${does}`).join("\n"),
    then_do: own.moves[0]?.command ?? "qualitylayer next",
  }
}

/** The Plan or the build comes next; null for Verify, which is the rest of this very call. */
async function stepReply(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  lead: readonly string[],
): Promise<DoneReply | null> {
  const stage = run.pinnedSpec.blueprint.stages[run.executingStageId ?? ""]
  if (lead.length === 0 || !stage || stage.surface === "verify") return null
  return {
    task: task.slug,
    kind: "stage",
    stage: stage.displayName,
    say: said(...lead, (await personRequest(ctx, task, run)) ?? sentBack(run)),
    instructions: await stageWords(ctx, task, run),
    then_do: stage.surface === "plan" ? "qualitylayer gate open plan" : DONE,
  }
}

/** No stage of the factory's own is at work: the person decides, the run is over, or a Standard step goes on. */
async function noStageReply(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  lead: readonly string[],
): Reply {
  const reply = runIsOver(run)
    ? await overReply(task, run, lead)
    : (compassReply(ctx, task, run, lead) ?? (await stepReply(ctx, task, run, lead)))
  return reply && ok(reply)
}

const TRY_AGAIN =
  "`qualitylayer environment up` tries it again, and once it runs the reviews are handed out with the next `done`."

/** The product did not start: the agent may mend that, or go on with the reviews on record as not run. */
const withoutReply = (
  task: Task,
  { stage, attempt }: OwnStage,
  lead: readonly string[],
  without: readonly ComponentCheckRecord[],
): Result<DoneReply> =>
  ok({
    task: task.slug,
    kind: "stage",
    stage: stage.displayName,
    say: said(
      ...lead,
      `${stage.displayName}: the running product did not start, so ${without.length === 1 ? "one review is" : `${without.length} reviews are`} not run.`,
      foundBlock(without),
    ),
    instructions: `Fix what stops it, in the change or on this computer. ${TRY_AGAIN} Where it cannot run here, go on without it: the person then sees the reviews as not run.`,
    then_do: doneCommand(stage, attempt.attemptId),
  })

/** The reviews the stage still waits for, handed to fresh reviewers; null when nobody can take one. */
async function reviewsReply(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  own: OwnStage,
  lead: readonly string[],
): Reply {
  const { helpers, running, notes, without, moved, earlier } = await handOutReviews(ctx, task, {
    run,
    ...own,
  })
  if (helpers.length === 0 && running.length === 0)
    return without.length > 0 ? withoutReply(task, own, lead, without) : null
  const filed = await fileBriefs(ctx, task, helpers)
  await startHelpers(ctx, task, filed.helpers)
  const fresh = new Set(filed.start.map(({ id }) => id))
  const known = helpers.flatMap((helper) =>
    fresh.has(helper.id ?? "") ? [] : [stageAtWork(ctx, task, helper)],
  )
  const names = filed.start.map(({ name }) => name).join(", ")
  const one = filed.start.length === 1
  return ok({
    task: task.slug,
    kind: "review",
    say: said(
      ...lead,
      filed.start.length > 0
        ? `${own.stage.displayName}: the change is reviewed. Start ${one ? "this one" : "all of these side by side"}: ${names}. ${filed.how}`
        : `${own.stage.displayName}: still reading. ${NO_ANSWER}`,
      changedSinceRound(moved),
      earlier.length > 0
        ? `The code changed under these reviews. What they found then may still hold, so look at it before you start them again:\n${foundBlock(earlier)}`
        : "",
      ...notes,
      without.length > 0
        ? `The running product did not start, so these are not run:\n${foundBlock(without)}\n${TRY_AGAIN}`
        : "",
      running.length > 0
        ? `Reviews by another agent run in the background: ${outsideWait(ctx)}`
        : "",
      `Leave the code alone meanwhile, and run \`${DONE}\` again once they have ended.`,
    ),
    start: filed.start,
    atWork: [...known, ...running],
    then_do: DONE,
  })
}

/** Whether this call may end the stage at work: its agent worked on it, or there is nothing for one to do. */
function mayEnd(own: OwnStage, given: DoneOptions, passed: ReadonlySet<string>): boolean {
  const { stage, attempt } = own
  if (runsItself(stage)) return !passed.has(stage.id)
  if (given.entered || passed.size > 0) return false
  // What only the agent can say is done takes its attempt, so a repeated or early call skips nothing.
  return given.attemptId === attempt.attemptId || (!given.attemptId && !saysResult(stage))
}

/** What this call did so far: what it says, the stages it ended, and those whose reviews were asked for. */
type Went = { lead: string[]; passed: Set<string>; asked: Set<string> }

/** Ends the stage at work, or says what it still waits for. */
async function endStage(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  own: OwnStage,
  { given, went }: { given: DoneOptions; went: Went },
): Promise<Awaited<Reply> | "ended"> {
  const { attemptId } = own.attempt
  const { output, notRun } = went.passed.size === 0 ? given : {}
  const done = await completeStage(ctx, task, { attemptId, output, notRun })
  if (done.ok) {
    went.lead.push(resultLine(done.data))
    went.passed.add(own.stage.id)
    return "ended"
  }
  const { error } = done
  if (error.code !== "review_pending" || went.asked.has(attemptId))
    return err({ ...error, message: said(...went.lead, error.message) })
  went.asked.add(attemptId)
  // Where nobody can take what is left, that is on record now: the stage ends without it.
  return (await reviewsReply(ctx, task, run, own, went.lead)) ?? "ended"
}

/** Ends the stage at work and goes on to the next one with work; null when a Standard step holds the task. */
export async function doneOwnStage(ctx: Ctx, task: Task, given: DoneOptions): Reply {
  if (given.notRun !== undefined && given.notRun.trim() === "")
    return err({ code: "bad_args", message: 'Say why the check could not run: --not-run "<why>".' })
  const went: Went = { lead: [], passed: new Set(), asked: new Set() }
  for (;;) {
    const run = await pinnedRunOf(ctx, task)
    if (run === null) return null
    const own = ownStageRunning(run)
    if (own === null) return noStageReply(ctx, task, run, went.lead)
    const reply = mayEnd(own, given, went.passed)
      ? await endStage(ctx, task, run, own, { given, went })
      : await stageReply(ctx, task, run, own, went.lead)
    if (reply !== "ended") return reply
  }
}
