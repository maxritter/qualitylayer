// What `next` and `status` say while a factory's own stage holds the task (stage-hold.ts): its work
// and how to complete it, or the person's decision at its gate. The Standard moves for the step it
// projects onto (build start, plan draft) never apply there.

import type { Ctx, Result } from "../../ctx.ts"
import type { FactoryStageDef, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { flowStepOf } from "../flow.ts"
import { roundFeedback } from "../gate/comment-listing.ts"
import type { Move } from "../next/moves.ts"
import { stopOf, stopPageName } from "../stop/names.ts"
import type { Task } from "../task/store.ts"
import { foundBlock } from "./found-block.ts"
import { chatRequestMove, personRequest } from "./person-request.ts"
import {
  ownStageRunning,
  requestOf,
  sentBackByPerson,
  stageBlocked,
  stageGateHold,
} from "./stage-hold.ts"
import { reviewLabel } from "./stage-reviews.ts"
import { pinnedRunOf, stageText } from "./stage-text.ts"

export type StageCompass = { message: string; moves: Move[]; waiting_for?: string }

/** What QualityLayer does itself in this stage, so the agent supplies no results. */
function stageWork(run: ResolvedFactoryRun, stage: FactoryStageDef): string[] {
  const suite = run.pinnedSpec.suites[stage.suite ?? ""]
  const reviews = (stage.parallel ?? []).flatMap((id) => run.pinnedSpec.reviews[id] ?? [])
  return [
    ...(reviews.length > 0
      ? [
          `Reviews: ${reviews.map(reviewLabel).join(", ")}. \`qualitylayer verify judge\` hands the ones this change needs to fresh reviewers; each records its own verdict.`,
        ]
      : []),
    ...(suite
      ? [
          `Checks: ${suite.steps.map((step) => step.id).join(", ")}. QualityLayer runs them on the code as it is when you complete the stage; you supply no results.`,
        ]
      : []),
  ]
}

function stageMoves(stage: FactoryStageDef, attemptId: string): Move[] {
  const moves: Move[] = []
  if (stage.parallel?.length)
    moves.push({
      command: "qualitylayer verify judge",
      does: `hand ${stage.displayName}'s reviews to fresh reviewers`,
      by: "agent",
    })
  // A checks or reviews stage has its results; any other says what it produced.
  const says = stage.surface === "stage" && !stage.suite && !stage.parallel?.length
  moves.push({
    command: `qualitylayer factory complete --attempt ${attemptId}${says ? " --output <file>" : ""}`,
    does: says
      ? `complete ${stage.displayName}; the Markdown file holds what it found: the next stages read it, and the person where there is no page`
      : `complete ${stage.displayName}`,
    by: "agent",
  })
  return moves
}

/**
 * What the checks and reviews right before a stage of the agent's own work reported, a finding that
 * blocks nothing too: that work starts from them. Empty when none ran or they found nothing.
 */
function foundBefore(run: ResolvedFactoryRun, stage: FactoryStageDef): string {
  if (stage.suite || stage.parallel?.length) return ""
  const before = run.attempts.filter((attempt) => attempt.stageId !== stage.id)
  const own = before.findLastIndex(({ surface }) => surface !== "checks" && surface !== "reviews")
  const records = before.slice(own + 1).flatMap((attempt) => attempt.checkRecords ?? [])
  return foundBlock(
    records.filter(
      ({ outcome, findings }) =>
        findings.length > 0 || (outcome !== "passed" && outcome !== "not-needed"),
    ),
  )
}

/** The reply for a run held by a factory's own stage; null when a Standard step holds it. */
export function stageCompassOf(run: ResolvedFactoryRun): StageCompass | null {
  const hold = stageGateHold(run)
  if (hold !== null) {
    const label = hold.stage.displayName
    const ask = hold.def?.prompt ? ` ${hold.def.prompt.trim()}` : ""
    const inChat =
      hold.gate.kind === "publish"
        ? `When they ask for the pull request in this chat, run \`qualitylayer ship create --asked "<their exact words>"\`; when they say to go on without one, run \`qualitylayer ship skip --asked "<their exact words>"\`.`
        : `When they decide in this chat, run \`qualitylayer gate decide approve --asked "<their exact words>"\` or \`qualitylayer gate decide changes "<what should change>" --asked "<their exact words>"\`.`
    const decide = `They decide on ${label}'s page in the App, and QualityLayer wakes you with their decision. ${inChat}`
    return {
      message: `${label} waits for the person's decision.${ask} ${decide} End your turn now.`,
      waiting_for: `the person's decision on ${label}`,
      moves: [
        {
          command: "qualitylayer next",
          does: `end your turn cleanly; QualityLayer wakes you when the person decides on ${label}`,
          by: "person",
        },
      ],
    }
  }
  const blocked = stageBlocked(run)
  if (blocked !== null) {
    const label = blocked.stage.displayName
    return {
      message: `${label} used up its fix rounds. The person decides whether it goes on: on its page in the App, and QualityLayer wakes you with their decision. When they decide in this chat, run \`qualitylayer factory retry --asked "<their exact words>"\` to run ${label} again, or add \`--back\` for one more fix round. End your turn now.`,
      waiting_for: `the person's decision on ${label}`,
      moves: [
        {
          command: "qualitylayer next",
          does: `end your turn cleanly; QualityLayer wakes you when the person decides on ${label}`,
          by: "person",
        },
      ],
    }
  }
  const own = ownStageRunning(run)
  if (own === null) return null
  const { stage, attempt } = own
  const label = stage.displayName
  const sent = sentBackByPerson(run)
  // A request from another stage's review comes with its comments (person-request.ts).
  const remark = sent?.stageId === stage.id ? requestOf(sent)?.remark : undefined
  const found = foundBefore(run, stage)
  const lines = [
    `${label}${attempt.visit > 1 ? ` (round ${attempt.visit})` : ""}: ${stage.outputs?.trim() || `the ${label} stage's work`}`,
    remark ? `The person sent it back: "${remark}"` : "",
    ...stageWork(run, stage),
    found ? `What the checks and reviews before this stage found:\n${found}` : "",
    stopOf(stage) !== null
      ? `Draw its page, \`artifacts/${stopPageName(stage.id)}.html\`, then complete it: the person reads the page and decides before the task goes on.`
      : "",
  ]
  return {
    message: lines.filter(Boolean).join("\n"),
    moves: stageMoves(stage, attempt.attemptId),
  }
}

/** What a checks or reviews stage found when it sent the change back to the stage at work now. */
function sentBack(run: ResolvedFactoryRun): string | null {
  const from = run.attempts.at(-2)
  const fact = from?.transitionTaken?.fact
  if (!from || from.transitionTaken?.to !== run.executingStageId) return null
  if (fact !== "suite.failed" && fact !== "reviews.blocking") return null
  const failed = (from.checkRecords ?? []).filter((record) => record.outcome === "failed")
  return `${from.stageLabel} sent the change back.\n${foundBlock(failed)}`
}

/** `stageCompassOf` for a task's own pinned run. */
export async function factoryStageCompass(ctx: Ctx, task: Task): Promise<StageCompass | null> {
  const run = await pinnedRunOf(ctx, task)
  return run === null ? null : stageCompassOf(run)
}

/** The stage a started or resumed agent's prompt names (`promptStageOf`), read from the pinned run. */
export async function launchStageOf(ctx: Ctx, task: Task): Promise<string> {
  return (await factoryStageCompass(ctx, task)) === null ? task.stage : "factory-stage"
}

/**
 * A factory's own stage as a reply of its own: its text, its message and its moves, never the
 * Standard step's. `lead` says what brought the task here. Null when a Standard step holds it.
 */
export async function ownStagePayload(
  ctx: Ctx,
  task: Task,
  lead = "",
): Promise<Record<string, unknown> | null> {
  const run = await pinnedRunOf(ctx, task)
  const own = run ? stageCompassOf(run) : null
  if (!run || own === null) return null
  const stageId = run.executingStageId ?? ""
  const label = run.pinnedSpec.blueprint.stages[stageId]?.displayName ?? stageId
  const asked = own.waiting_for ? null : await personRequest(ctx, task, run)
  const before = [lead, asked].filter(Boolean).join("\n\n")
  const message = [before, own.message].filter(Boolean).join(before.includes("\n") ? "\n\n" : " ")
  const text = own.waiting_for ? "" : stageText(run, stageId)
  return {
    task: task.slug,
    title: task.title,
    step: flowStepOf(task.stage),
    stage: task.stage,
    factory_stage: { id: stageId, label },
    message,
    ...(text ? { instructions: text } : {}),
    ...(own.waiting_for ? { waiting_for: own.waiting_for } : {}),
    moves: own.moves,
  }
}

/**
 * A new task's first reply when its factory starts at a stage of its own (Bugfix's Reproduce): that
 * stage's text and moves, never the Plan's. Null when the run starts at a Standard step.
 */
export async function factoryStartPayload(
  ctx: Ctx,
  task: Task,
  created: boolean,
): Promise<Record<string, unknown> | null> {
  const run = await pinnedRunOf(ctx, task)
  const label = run?.pinnedSpec.blueprint.stages[run.executingStageId ?? ""]?.displayName
  const own = await ownStagePayload(
    ctx,
    task,
    `${created ? "Started a new task" : "Continuing the task"} at ${label}: ${task.slug}.`,
  )
  return own === null ? null : { ...own, ...(created ? { created: true } : { already: true }) }
}

/**
 * A compass reply for a factory's task: its own stage's message and moves in place of the Standard
 * ones, and what sent the change back here: the person's request, or what the checks or reviews found.
 */
export async function withFactoryStage<
  T extends {
    moves: Move[]
    message: string
    mode?: string
    brief?: string
    waiting_for?: string
  },
>(ctx: Ctx, task: Task, reply: Result<T>): Promise<Result<T>> {
  if (!reply.ok) return reply
  const run = await pinnedRunOf(ctx, task)
  const own = run ? stageCompassOf(run) : null
  const asked = run ? await personRequest(ctx, task, run) : await roundFeedback(ctx, task)
  if (own === null) {
    const change = reply.data.mode === "yours" ? chatRequestMove(run) : null
    if (change !== null) {
      const { command, does, words } = change
      const moves: Move[] = [...reply.data.moves, { command, does, by: "person" }]
      return { ok: true, data: { ...reply.data, moves, message: `${reply.data.message} ${words}` } }
    }
    const found = asked ?? (run && sentBack(run))
    if (found === null) return reply
    return { ok: true, data: { ...reply.data, message: `${found}\n\n${reply.data.message}` } }
  }
  const { waiting_for: _waiting, brief: _brief, ...rest } = reply.data
  return {
    ok: true,
    data: {
      ...rest,
      message: [own.waiting_for ? null : asked, own.message].filter(Boolean).join("\n\n"),
      moves: own.moves,
      ...(own.waiting_for ? { waiting_for: own.waiting_for } : { brief: "qualitylayer brief" }),
    } as T,
  }
}
