import type { TaskSurfaceProps } from "../interaction/props.ts"
import { fileOf, viewedStep } from "../model.ts"
import { useBuildSchedules } from "../schedules-api.ts"
import { StepsNowContext } from "./context.ts"
import { StepQuiet } from "./StepQuiet.tsx"
import { STEPS_TURN_READY } from "./StepTurn.tsx"
import "./steps.css"

function needsImplementStart(task: TaskSurfaceProps["task"], view: string, scheduled: boolean) {
  if (!STEPS_TURN_READY || viewedStep(view) !== "implement" || task.action !== "implement")
    return false
  if (scheduled) return false
  return !(task.start?.route === true && task.start.where === "here")
}

export function StepWork({ task, view, children, onOpenDoc, onStartBuild }: TaskSurfaceProps) {
  const scheduled = useBuildSchedules().some((entry) => entry.taskId === task.id)
  const starting = needsImplementStart(task, view, scheduled)
  return (
    <StepsNowContext value={STEPS_TURN_READY}>
      <div className="ir-steps-work">
        {starting ? (
          <StepQuiet
            step="implement"
            kind="future"
            line="The build session cuts the approved Plan into slices, then builds here."
            back={null}
            action={
              onStartBuild
                ? {
                    label: "Start the build",
                    open: onStartBuild,
                  }
                : {
                    label: "Start the build on the Plan",
                    open: () => onOpenDoc(fileOf(task, "plan")),
                  }
            }
          />
        ) : (
          children
        )}
      </div>
    </StepsNowContext>
  )
}
