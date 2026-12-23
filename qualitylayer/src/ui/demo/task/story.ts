// The build of the usage-billing story as the App reads it: the four steps with their tasks, who is on which,
// and when it began. Verify and later show the same steps, all done.

import type { TaskDetail } from "../../api.ts"
import type { Area } from "./area.ts"
import { builtSide } from "./base.ts"
import { buildAt } from "./implement.ts"
import { isLight, MOMENTS, type Moment } from "./moments.ts"

const MIN = 60_000

export const story: Area = {
  patch: (task: TaskDetail, moment: Moment): TaskDetail => {
    const { stage, starting } = MOMENTS[moment]
    if (stage === "plan") return task
    // The build session cuts the approved Plan into cards when it starts: until then there are none.
    if (starting) return task
    const build = buildAt(moment)
    // The build began minutes ago while it runs, and that morning once it is done.
    const began = {
      event: "stage",
      from: "plan",
      to: "implement",
      ts: Date.now() - (build?.minutes ?? 360) * MIN,
    }
    const events = [began, ...task.events]
    // The small change has its own one step (`light.ts`).
    if (isLight(moment)) return { ...task, events }
    const side = builtSide(build)
    return {
      ...task,
      ...side,
      events,
      timeline:
        side.timeline === null || build === null
          ? side.timeline
          : {
              ...side.timeline,
              builder: {
                task: build.task,
                line: build.line,
                at: Date.now() - 6_000,
              },
            },
    }
  },
}
