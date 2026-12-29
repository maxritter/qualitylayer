// What `next` and `status` say while a factory's own stage holds the task (stage-hold.ts): its work
// and how to complete it, or the person's decision at its gate. The Standard moves for the step it
// projects onto (build start, plan draft) never apply there.

import type { Ctx, Result } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { flowStepOf } from "../flow.ts"
import { roundFeedback } from "../gate/comment-listing.ts"
import type { Move } from "../next/moves.ts"
import { designField } from "../share/task-design.ts"
import { stopOf, stopPageName } from "../stop/names.ts"
import { titleForAgent } from "../task/adoption-context.ts"
import { APPROVE_BY_WORDS, GO_AHEAD } from "../task/prompt-words.ts"
import type { Task } from "../task/store.ts"
import { blockedAlone } from "./background.ts"
import { foundBlock } from "./found-block.ts"
import { chatRequestMove, personRequest } from "./person-request.ts"
import {
  ownStageRunning,
  requestOf,
  sentBackByPerson,
  stageBlocked,
  stageGateHold,
} from "./stage-hold.ts"
import { pinnedRunOf, stageText } from "./stage-text.ts"
import { foundBefore, stageMoves, stageWork } from "./stage-work.ts"

export type StageCompass = { message: string; moves: Move[]; waiting_for?: string }

/** A stage that used up its fix rounds: who lets it go on. */
function blockedCompass(run: ResolvedFactoryRun): StageCompass | null {
  const blocked = stageBlocked(run)
  if (blocked === null) return null
  const label = blocked.stage.displayName
  if (run.pinnedSpec.background) return blockedAlone(label)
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

/** The reply for a run held by a factory's own stage; null when a Standard step holds it. */
export function stageCompassOf(run: ResolvedFactoryRun): StageCompass | null {
  const hold = stageGateHold(run)
  if (hold !== null) {
    const label = hold.stage.displayName
    const ask = hold.def?.prompt ? ` ${hold.def.prompt.trim()}` : ""
    const inChat =
      hold.gate.kind === "publish"
        ? `When they ask for the pull request in this chat, also with the words that approved the change, run \`qualitylayer ship create --asked "<their exact words>"\`; when they say to go on without one, run \`qualitylayer ship skip --asked "<their exact words>"\`.`
        : `When they decide in this chat, run \`${APPROVE_BY_WORDS}\` or \`qualitylayer gate decide changes "<what should change>" --asked "<their exact words>"\`. ${GO_AHEAD}`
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
  const blocked = blockedCompass(run)
  if (blocked !== null) return blocked
  const own = ownStageRunning(run)
  if (own === null) return null
  const { stage, attempt } = own
  const label = stage.displayName
  const sent = sentBackByPerson(run)
  // A request from another stage's review comes with its comments (person-request.ts).
  const remark = sent?.stageId === stage.id ? requestOf(sent)?.remark : undefined
  const found = foundBefore(run, stage)
  const gate = run.pinnedSpec.background ? null : stopOf(stage)
  const lines = [
    `${label}${attempt.visit > 1 ? ` (round ${attempt.visit})` : ""}: ${stage.outputs?.trim() || `the ${label} stage's work`}`,
    remark ? `The person sent it back: "${remark}"` : "",
    ...stageWork(run, stage),
    found ? `What the checks and reviews before this stage found:\n${found}` : "",
    gate !== null && stage.noPage
      ? "Its output is what the person reads before they decide; no page is drawn."
      : "",
    gate !== null && !stage.noPage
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
    title: await titleForAgent(ctx, task),
    step: flowStepOf(task.stage),
    stage: task.stage,
    factory_stage: { id: stageId, label },
    message,
    ...(text ? { instructions: text } : {}),
    ...(own.waiting_for ? { waiting_for: own.waiting_for } : await designField(ctx, task)),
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
