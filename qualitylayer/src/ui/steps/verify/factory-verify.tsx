// What Verify adds for a task that runs another factory than Standard: its component's panels and a
// fold per stage of its own. Standard has none of it, so the parts load only with such a task.

import { lazy, type ReactNode, Suspense } from "react"
import type { TaskDetail } from "../../api.ts"
import type { StepPageProps } from "../page-props.ts"
import { customRun } from "../stage-title.tsx"

const StageFolds = lazy(async () => ({
  default: (await import("../factory/StageFolds.tsx")).StageFolds,
}))
const StageComponents = lazy(async () => ({
  default: (await import("../factory/OwnStagePage.tsx")).StageComponents,
}))

/** The panels the verify stage's component draws; the Plan's and a stage's own stay on their pages. */
export function VerifyComponents({ task, live, approvalActive }: StepPageProps) {
  const run = customRun(task)
  if (!run) return null
  const own = Object.values(run.pinnedSpec.blueprint.stages).flatMap((stage) =>
    stage.surface === "verify" && stage.component ? [stage.component] : [],
  )
  const sections = (task.componentSections ?? []).filter((section) =>
    own.includes(section.component),
  )
  if (sections.length === 0) return null
  return (
    <Suspense fallback={null}>
      <StageComponents
        sections={sections}
        run={run}
        theme={live?.theme === "dark" ? "dark" : "light"}
        approvalActive={approvalActive}
      />
    </Suspense>
  )
}

/** The factory's own stages as folds, or null when the task runs Standard. */
export function factoryFolds(task: TaskDetail): ReactNode {
  const run = customRun(task)
  if (!run) return null
  return (
    <Suspense fallback={null}>
      <StageFolds run={run} />
    </Suspense>
  )
}
