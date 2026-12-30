// The way back to the factory stage that runs now, while the page shows another stage or an earlier round.

import { routeHash } from "../hooks-route-hash.ts"
import { factoryStageDoc } from "../model-tabs.ts"
import { stepIsWorking } from "../steps/readiness.ts"
import type { OwnerBarProps } from "./owner-bar-props.ts"
import type { LiveStageJump } from "./StepTrack.tsx"

export function resolveLiveStageJump(
  props: OwnerBarProps,
  routeStageId: string | undefined,
  routeAttemptId: string | undefined,
): LiveStageJump | null {
  const run = props.task.factoryRun
  if (!run?.executingStageId) return null
  if (run.status === "completed" || run.status === "cancelled") return null
  const execStage = run.pinnedSpec.blueprint.stages[run.executingStageId]
  if (!execStage) return null
  const execAttempt = run.attempts.find((a) => a.attemptId === run.executingAttemptId)
  const viewedStageId =
    props.viewedStageId ??
    routeStageId ??
    props.tabs.find((tab) => tab.key === props.view)?.stageId ??
    undefined
  const viewedAttemptId = props.viewedAttemptId ?? routeAttemptId
  const viewingDifferentStage =
    viewedStageId !== undefined && viewedStageId !== run.executingStageId
  const viewingDifferentAttempt =
    viewedAttemptId !== undefined &&
    run.executingAttemptId !== null &&
    viewedAttemptId !== run.executingAttemptId
  if (!viewingDifferentStage && !viewingDifferentAttempt) return null
  return {
    stageLabel: execStage.displayName,
    working: stepIsWorking(props.task),
    ...(execAttempt && execAttempt.visit > 1 ? { round: execAttempt.visit } : {}),
    onJump: () => {
      if (props.onJumpToExecutingStage && run.executingStageId) {
        props.onJumpToExecutingStage(run.executingStageId, run.executingAttemptId ?? undefined)
      } else if (typeof window !== "undefined") {
        window.location.hash = routeHash({
          view: "task",
          id: props.task.id,
          doc: factoryStageDoc(props.task, execStage),
          stageId: execStage.id,
          ...(run.executingAttemptId ? { attemptId: run.executingAttemptId } : {}),
        })
      }
    },
  }
}
