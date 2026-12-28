// A stage that builds, fed by the task's records as they arrive: the page's data, its line of time and
// what it says of a build that stands still.

import type { ReactNode } from "react"
import type { DocSections, TaskDetail } from "../../api.ts"
import { stepView } from "../../model-core.ts"
import { useOptionalRuns } from "../../run-context.tsx"
import { startingRun } from "../../shell/nobody.ts"
import type { StepDocument } from "../../step-page/document.ts"
import type { StepLive } from "../../step-page/live.ts"
import { useSteadyStep } from "../../step-page/steady.ts"
import { agentsOn, factoryPlace, isCurrent, placeKey, type StagePlace } from "../progress/place.ts"
import { BuildBody } from "./BuildBody.tsx"
import { buildMeta } from "./meta.ts"
import { stopLine } from "./stop-line.ts"
import { buildIsWhole, buildView, restingView } from "./view.ts"

export function BuildStage({
  task,
  place,
  now,
  document,
  sections,
  live,
  without,
}: {
  task: TaskDetail
  place: StagePlace
  now: number
  document: StepDocument | null
  sections: DocSections | null
  live: StepLive | undefined
  /** What stands here while the build keeps no steps. */
  without: ReactNode
}) {
  const starting = startingRun(task, useOptionalRuns()?.runs ?? []) !== undefined
  const { active } = agentsOn(task, place, now)
  const built = buildView(task, active, now)
  // A half-written set of steps never replaces the last whole one.
  const steady = useSteadyStep(placeKey(task, place), built, null, buildIsWhole(task))
  const view = steady.held && !active ? restingView(steady.doc) : steady.doc
  const stands = isCurrent(task, place) && !active && !starting
  const factory = factoryPlace(place)
  return (
    <BuildBody
      task={task}
      view={view}
      meta={buildMeta(task, place, now, starting)}
      stop={stands ? stopLine(task, view, now) : null}
      now={now}
      document={document}
      sections={sections}
      live={live}
      place={factory ? `stage:${factory.stage.id}` : stepView(task, place.step)}
      without={without}
    />
  )
}
