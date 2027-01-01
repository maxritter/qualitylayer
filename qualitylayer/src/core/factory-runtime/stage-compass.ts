// What `next` and `status` say while a factory's own stage holds the task (stage-hold.ts): its work
// and how to complete it, or the person's decision at its gate. The Standard moves for the step it
// projects onto never apply there.

import type { Ctx, Result } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { leftNow } from "../done/left-open.ts"
import { flowStepOf } from "../flow.ts"
import { roundFeedback } from "../gate/comment-listing.ts"
import { personWait, waitsOutside } from "../gate/outside-wait.ts"
import { stageWords } from "../integrations/ticket-file.ts"
import type { Move } from "../next/moves.ts"
import { designField } from "../share/task-design.ts"
import { titleForAgent } from "../task/adoption-context.ts"
import { APPROVE_BY_WORDS, CHANGES_BY_WORDS, GO_AHEAD } from "../task/prompt-words.ts"
import type { Task } from "../task/store.ts"
import { blockedAlone } from "./background.ts"
import { holdingBlock } from "./found-block.ts"
import { chatRequestMove, personRequest } from "./person-request.ts"
import {
  ownStageRunning,
  requestOf,
  sentBackByPerson,
  stageBlocked,
  stageGateHold,
} from "./stage-hold.ts"
import { pinnedRunOf } from "./stage-text.ts"
import { doneCommand, foundBefore, ONLY_THIS, stageMove, stageWork } from "./stage-work.ts"
import { startWays, TO_WAY, wayLines, waysNow } from "./ways.ts"

/** The findings the agent settled with a reason, by their id. */
type Settled = ReadonlyMap<unknown, unknown>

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

/** A run that waits for the way into its first stage, which its agent names from the request. */
function startCompass(run: ResolvedFactoryRun): StageCompass | null {
  const ways = startWays(run)
  if (ways.length === 0) return null
  return {
    message: `The ${run.factoryName} factory begins one of these ways. Look at the request and the code it is about, then name the one that fits, before anything else:\n${wayLines(run.pinnedSpec, ways)}`,
    moves: [
      {
        command: `qualitylayer done ${TO_WAY}`,
        does: "begin that way; the sentence stands on the task for the person",
        by: "agent",
      },
    ],
  }
}

/** The ways the Standard build or Plan of a factory ends in, for the reply that hands it over; empty for one way. */
export function waysOn(run: ResolvedFactoryRun): string {
  const ways = waysNow(run)
  return ways.length === 0
    ? ""
    : `This stage ends one of these ways, named with \`qualitylayer done ${TO_WAY}\`:\n${wayLines(run.pinnedSpec, ways)}`
}

/**
 * The reply for a run held by a factory's own stage; null when a Standard step holds it. `wait` is how a
 * session outside the App waits for the person; any other is woken.
 */
export function stageCompassOf(
  run: ResolvedFactoryRun,
  left: Settled,
  wait?: string,
): StageCompass | null {
  const hold = stageGateHold(run)
  if (hold !== null) {
    const label = hold.stage.displayName
    const ask = hold.def?.prompt ? ` ${hold.def.prompt.trim()}` : ""
    const inChat =
      hold.gate.kind === "publish"
        ? `When they ask for the pull request in this chat, also with the words that approved the change, run \`qualitylayer ship create --asked "<their exact words>"\`, without \`--asked\` when they picked it in your dialog; when they say to go on without one, run \`qualitylayer ship skip --asked "<their exact words>"\`.`
        : `When they decide in this chat, run \`${APPROVE_BY_WORDS}\` or \`${CHANGES_BY_WORDS}\`. ${GO_AHEAD}`
    const wakes = wait ? "" : ", and QualityLayer wakes you with their decision"
    const decide = `They decide on ${label}'s page in the App${wakes}. ${inChat}`
    return {
      message: `${label} waits for the person's decision.${ask} ${decide} ${wait ?? "End your turn now."}`,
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
  const held = blockedCompass(run) ?? startCompass(run)
  if (held !== null) return held
  const own = ownStageRunning(run)
  if (own === null) return null
  const { stage, attempt } = own
  const label = stage.displayName
  const sent = sentBackByPerson(run)
  // A request from another stage's review comes with its comments (person-request.ts).
  const remark = sent?.stageId === stage.id ? requestOf(sent)?.remark : undefined
  const found = foundBefore(run, stage, left)
  const lines = [
    `${label}${attempt.visit > 1 ? ` (round ${attempt.visit})` : ""}${stage.outputs?.trim() ? `: ${stage.outputs.trim()}` : " is the stage at work."}`,
    remark ? `The person sent it back: "${remark}"` : "",
    ...stageWork(run, stage),
    found ? `What the checks and reviews before this stage found:\n${found}` : "",
  ]
  return {
    message: lines.filter(Boolean).join("\n"),
    moves: [stageMove(stage, attempt.attemptId)],
  }
}

/** What a checks or reviews stage found when it sent the change back to the stage at work now. */
export function sentBack(run: ResolvedFactoryRun, left: Settled): string | null {
  const from = run.attempts.at(-2)
  const fact = from?.transitionTaken?.fact
  if (!from || from.transitionTaken?.to !== run.executingStageId) return null
  if (fact !== "suite.failed" && fact !== "reviews.blocking") return null
  const failed = (from.checkRecords ?? []).filter((record) => record.outcome === "failed")
  return `${from.stageLabel} sent the change back.\n${holdingBlock(run, failed, left)}`
}

/** `stageCompassOf` for a task's own pinned run. */
export async function factoryStageCompass(ctx: Ctx, task: Task): Promise<StageCompass | null> {
  const run = await pinnedRunOf(ctx, task)
  return run === null ? null : stageCompassOf(run, await leftNow(ctx, task), waitOf(ctx, task))
}

/** How this session waits for the person's decision; undefined where QualityLayer wakes it. */
export const waitOf = (ctx: Ctx, task: Task): string | undefined =>
  waitsOutside(ctx, task) ? `Then ${personWait(ctx)}` : undefined

/** Where a task stands on a factory's own stage and the command that ends it, for a session new to it. */
export async function stageStands(ctx: Ctx, task: Task): Promise<string | null> {
  const run = await pinnedRunOf(ctx, task)
  const own = run && stageCompassOf(run, await leftNow(ctx, task), waitOf(ctx, task))
  if (!run || !own) return null
  const at = ownStageRunning(run)
  if (startWays(run).length > 0) return `${own.message}\nTake it with \`${own.moves[0]?.command}\`.`
  return at === null
    ? own.message
    : `${own.message}\nAs soon as it is done, ${ONLY_THIS}: \`${doneCommand(at.stage, at.attempt.attemptId)}\`.`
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
  const own = run ? stageCompassOf(run, await leftNow(ctx, task), waitOf(ctx, task)) : null
  if (!run || own === null) return null
  const stageId = run.executingStageId ?? ""
  const label = run.pinnedSpec.blueprint.stages[stageId]?.displayName ?? stageId
  const stage = stageId === "" ? {} : { factory_stage: { id: stageId, label } }
  const asked = own.waiting_for ? null : await personRequest(ctx, task, run)
  const before = [lead, asked].filter(Boolean).join("\n\n")
  const message = [before, own.message].filter(Boolean).join(before.includes("\n") ? "\n\n" : " ")
  const text = own.waiting_for ? "" : await stageWords(ctx, task, run)
  return {
    task: task.slug,
    title: await titleForAgent(ctx, task),
    step: flowStepOf(task.stage),
    stage: task.stage,
    ...stage,
    message,
    ...(text ? { instructions: text } : {}),
    ...(own.waiting_for ? { waiting_for: own.waiting_for } : await designField(ctx, task)),
    moves: own.moves,
  }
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
  const own = run ? stageCompassOf(run, await leftNow(ctx, task), waitOf(ctx, task)) : null
  const asked = run ? await personRequest(ctx, task, run) : await roundFeedback(ctx, task)
  if (own === null) {
    const change = reply.data.mode === "yours" ? chatRequestMove(run) : null
    if (change !== null) {
      const { command, does, words } = change
      const moves: Move[] = [...reply.data.moves, { command, does, by: "person" }]
      return { ok: true, data: { ...reply.data, moves, message: `${reply.data.message} ${words}` } }
    }
    const found = asked ?? (run && sentBack(run, await leftNow(ctx, task)))
    const message = [found, reply.data.message, run && waysOn(run)].filter(Boolean).join("\n\n")
    return { ok: true, data: { ...reply.data, message } }
  }
  const { waiting_for: _waiting, brief: _brief, ...rest } = reply.data
  return {
    ok: true,
    data: {
      ...rest,
      message: [own.waiting_for ? null : asked, own.message].filter(Boolean).join("\n\n"),
      moves: own.moves,
      ...(own.waiting_for ? { waiting_for: own.waiting_for } : {}),
    } as T,
  }
}
