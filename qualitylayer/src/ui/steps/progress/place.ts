// Which stage of a task a list is about, and whether agents are on it. Everything asks its surface
// and its records; nothing asks what the stage is called.

import { stageBlocked } from "../../../core/factory-runtime/stage-hold.ts"
import { flowStepOf } from "../../../core/flow.ts"
import { agentIdOf } from "../../../core/interaction-shell/status-helpers.ts"
import {
  type FactoryStageDef,
  type ResolvedFactoryRun,
  STANDARD_FACTORY_ID,
  type StageAttemptRecord,
} from "../../../factory-contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { runsWithoutAgent } from "../../factory/factory-words.ts"
import { personVerify } from "../../model.ts"
import { isOpen } from "../factory/stage-words.ts"
import { stepIsWorking } from "../readiness.ts"
import type { StageView } from "../stage-view.ts"

/** The stage and the round a list shows, as the page's one chooser found them. */
export type StagePlace = Pick<StageView, "step" | "surface" | "stage" | "run" | "attempt" | "stop">

export type FactoryPlace = {
  run: ResolvedFactoryRun
  stage: FactoryStageDef
  attempt: StageAttemptRecord | undefined
}

/** The place in a factory of the project's own; Standard adds nothing to its three steps. */
export function factoryPlace({ run, stage, attempt }: StagePlace): FactoryPlace | null {
  return run && stage && run.factoryId !== STANDARD_FACTORY_ID ? { run, stage, attempt } : null
}

/** The task stands on this stage now, in this round. */
export function isCurrent(task: TaskDetail, place: StagePlace): boolean {
  if (place.surface === "review") return task.reviewOnly?.record == null
  const at = factoryPlace(place)
  if (at === null) return flowStepOf(task.stage) === place.step
  return (
    at.run.executingStageId === at.stage.id &&
    (at.attempt === undefined || at.attempt.attemptId === at.run.executingAttemptId)
  )
}

/** The round ended and the task moved on, rather than back for what the person asked. */
const wentOn = (round: StageAttemptRecord | undefined): boolean =>
  round?.status === "passed" && round.transitionTaken?.fact !== "gate.changes-requested"

/** Whether agents work on this stage, and whether they are on what failed in it. */
export function agentsOn(task: TaskDetail, place: StagePlace, now: number) {
  const works = stepIsWorking(task, now)
  const at = factoryPlace(place)
  const last = at?.run.attempts.findLast((each) => each.stageId === at.stage.id)
  // An earlier round's failure is history, as is one the stage went on past; a stage out of rounds waits
  // for the person.
  const open =
    at === null
      ? isCurrent(task, place)
      : last?.attemptId === at.attempt?.attemptId && !wentOn(last) && stageBlocked(at.run) === null
  const theirs = task.stage !== "shipped" && !personVerify(task)
  return { active: works && isCurrent(task, place), fixing: works && open && theirs }
}

/**
 * The agent that works on the stage, or worked on it: the one that has the task, not the one the
 * factory's roles would start. Null when none runs the stage, or the task changed hands and nobody can say.
 */
export function stageAgent(task: TaskDetail, { run, stage, attempt }: FactoryPlace): string | null {
  if (runsWithoutAgent(stage)) return null
  const now = agentIdOf(task)
  const named = attempt?.resolvedAgent ?? run.bindings?.[stage.worker]?.resolvedAgent ?? null
  if (attempt === undefined || isOpen(attempt)) return now ?? named
  const builds = task.events.filter(({ event }) => event === "implement_started")
  const build = builds.findLast(({ ts }) => Number(ts) <= attempt.startedAt)
  const then = build?.agent ?? (builds.length === 0 ? now : task.planned?.agent)
  if (typeof then !== "string") return builds.length === 0 ? named : null
  return build && now !== null && now !== then ? null : then
}

/** One round of one stage of one task: what a page keeps while its records are half written. */
export const placeKey = (task: TaskDetail, { stage, step, attempt }: StagePlace): string =>
  `${task.id}:${stage?.id ?? step}:${attempt?.attemptId ?? ""}`
