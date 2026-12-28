// Which stage of a task a list is about, and whether agents are on it. Everything asks its surface
// and its records; nothing asks what the stage is called.

import { stageBlocked } from "../../../core/factory-runtime/stage-hold.ts"
import { flowStepOf } from "../../../core/flow.ts"
import {
  type FactoryStageDef,
  type ResolvedFactoryRun,
  STANDARD_FACTORY_ID,
  type StageAttemptRecord,
} from "../../../factory-contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { personVerify } from "../../model.ts"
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

/** Whether agents work on this stage, and whether they are on what failed in it. */
export function agentsOn(task: TaskDetail, place: StagePlace, now: number) {
  const works = stepIsWorking(task, now)
  const at = factoryPlace(place)
  const last = at?.run.attempts.findLast((each) => each.stageId === at.stage.id)
  // An earlier round's failure is history, and a stage out of rounds waits for the person.
  const open =
    at === null
      ? isCurrent(task, place)
      : last?.attemptId === at.attempt?.attemptId && stageBlocked(at.run) === null
  const theirs = task.stage !== "shipped" && !personVerify(task)
  return { active: works && isCurrent(task, place), fixing: works && open && theirs }
}

/** One round of one stage of one task: what a page keeps while its records are half written. */
export const placeKey = (task: TaskDetail, { stage, step, attempt }: StagePlace): string =>
  `${task.id}:${stage?.id ?? step}:${attempt?.attemptId ?? ""}`
