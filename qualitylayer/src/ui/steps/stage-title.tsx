// The title of a step's page under another factory than Standard: the factory names its own stages
// (Bugfix plans in Root cause and builds in Fix), and the page, the track and the sidebar say the
// same word. The step's mark stays, so the page is still recognised.

import type { ReactNode } from "react"
import type { FlowStepId } from "../../core/flow.ts"
import {
  type ResolvedFactoryRun,
  STANDARD_FACTORY_ID,
  type StageSurface,
} from "../../factory-contracts.ts"
import type { TaskDetail } from "../api.ts"
import { StepGlyph } from "../shell/StepTrack.tsx"
import { STEP_TITLES } from "../step-page/titles.ts"

const SURFACE: Readonly<Record<FlowStepId, StageSurface>> = {
  plan: "plan",
  implement: "build",
  verify: "verify",
}

/** The custom factory's run behind this task; null on Standard. */
export const customRun = (task: Pick<TaskDetail, "factoryRun">): ResolvedFactoryRun | null =>
  task.factoryRun && task.factoryRun.factoryId !== STANDARD_FACTORY_ID ? task.factoryRun : null

export function stageTitle(task: Pick<TaskDetail, "factoryRun">, step: FlowStepId): ReactNode {
  const stages = customRun(task)?.pinnedSpec.blueprint.stages ?? {}
  return stageHeading(
    step,
    Object.values(stages).find((stage) => stage.surface === SURFACE[step])?.displayName,
  )
}

export function stageHeading(step: FlowStepId, name: string | undefined): ReactNode {
  if (!name || name === STEP_TITLES[step]) return STEP_TITLES[step]
  return (
    <>
      <StepGlyph step={step} className="bd-title-icon" />
      {name}
    </>
  )
}
