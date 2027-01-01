// `done` while a factory's own stage holds the task: the stage ends, and QualityLayer goes on through
// the stages it runs itself until there is work for the agent, a review to start or a decision of the
// person. One call never ends two stages of the agent's work.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { ComponentCheckRecord, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { noteBuilder, recordApprovedBuild } from "../done/build.ts"
import { fileBriefs, stageAtWork } from "../done/handout.ts"
import { leftNow, NO_ANSWER } from "../done/left-open.ts"
import type { DoneOptions, DoneReply } from "../done/types.ts"
import { GATE_WAIT } from "../gate/outside-wait.ts"
import { startHelpers } from "../helpers.ts"
import { stageWords } from "../integrations/ticket-file.ts"
import { advance } from "../task/machine.ts"
import type { Task } from "../task/store.ts"
import { backgroundEnd, runIsOver } from "./background.ts"
import { changedSinceRound, foundBlock } from "./found-block.ts"
import { personRequest } from "./person-request.ts"
import { sentBack, stageCompassOf, waitOf, waysOn } from "./stage-compass.ts"
import { completeStage } from "./stage-complete.ts"
import { ownStageRunning } from "./stage-hold.ts"
import { resultLine } from "./stage-result-line.ts"
import { handOutReviews } from "./stage-review-handout.ts"
import { outsideWait } from "./stage-review-outside.ts"
import { pinnedRunOf, runsItself } from "./stage-text.ts"
import { doneCommand, saysResult } from "./stage-work.ts"
import { choicesOf, startWays, wayProblem } from "./ways.ts"

type OwnStage = NonNullable<ReturnType<typeof ownStageRunning>>
type Reply = Promise<Result<DoneReply> | null>

const DONE = "qualitylayer done"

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
    say: said(
      ...lead,
      await personRequest(ctx, task, run),
      stageCompassOf(run, await leftNow(ctx, task))?.message,
    ),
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
async function compassReply(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  lead: readonly string[],
): Promise<DoneReply | null> {
  const wait = waitOf(ctx, task)
  const own = stageCompassOf(run, await leftNow(ctx, task), wait)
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
    stage: run.pinnedSpec.blueprint.stages[run.executingStageId ?? ""]?.displayName ?? "The start",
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
  const builds = run.attempts.filter(({ surface }) => surface === "build")
  const unplanned = builds.length === 1 && run.attempts.every(({ surface }) => surface !== "plan")
  // Without a Plan no approval opened the build: what the checkout holds before it is recorded here.
  if (stage.surface === "build" && unplanned) {
    await recordApprovedBuild(ctx, task)
    await noteBuilder(ctx, task)
  }
  return {
    task: task.slug,
    kind: "stage",
    stage: stage.displayName,
    say: said(
      ...lead,
      (await personRequest(ctx, task, run)) ?? sentBack(run, await leftNow(ctx, task)),
      stage.surface === "build" && unplanned
        ? "There is no Plan on this way: what the request says is what is agreed."
        : "",
      waysOn(run),
    ),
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
    : ((await compassReply(ctx, task, run, lead)) ?? (await stepReply(ctx, task, run, lead)))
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
  if (given.attemptId) return given.attemptId === attempt.attemptId
  return !saysResult(stage) || choicesOf(stage.to).some(({ stage: to }) => to === given.way?.to)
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
  const { output, notRun, way } = went.passed.size === 0 ? given : {}
  const done = await completeStage(ctx, task, { attemptId, output, notRun, way })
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

/** The way into the first stage is named: the run begins there. */
async function begin(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  { given: { way }, went }: { given: DoneOptions; went: Went },
): Promise<Awaited<Reply> | "ended"> {
  const unnamed = wayProblem(run, null, way)
  if (unnamed !== null || !way) return err({ code: "bad_args", message: unnamed ?? "" })
  const moved = await advance(ctx, task, {
    inputId: `begin:${run.runId}`,
    expectedRevision: run.revision,
    event: { type: "start", way },
  })
  if (!moved.ok) return err({ code: "bad_args", message: moved.message })
  went.passed.add("")
  went.lead.push(`Begun with ${moved.run.attempts[0]?.stageLabel}.`)
  return "ended"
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
    const begins = startWays(run).length > 0
    if (own === null && !begins) return noStageReply(ctx, task, run, went.lead)
    const reply =
      own === null
        ? await begin(ctx, task, run, { given, went })
        : mayEnd(own, given, went.passed)
          ? await endStage(ctx, task, run, own, { given, went })
          : await stageReply(ctx, task, run, own, went.lead)
    if (reply !== "ended") return reply
  }
}
