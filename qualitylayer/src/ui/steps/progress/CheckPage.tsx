// The page of the last stage while agents check the change: one line of what goes on now, and the checks and
// reviewers, each with the one state it has. In the look of the build's page.

import type { TaskDetail } from "../../api.ts"
import { ApprovedPage } from "../implement/ApprovedPage.tsx"
import { checkNow } from "../implement/check-now.ts"
import { WorkNow } from "../implement/WorkNow.tsx"
import type { StageItems } from "./items.ts"
import type { StagePlace } from "./place.ts"
import { StageList } from "./StageList.tsx"

export function CheckPage({
  task,
  place,
  list,
  now,
}: {
  task: TaskDetail
  place: StagePlace
  list: StageItems
  now: number
}) {
  const at = checkNow(task, place, list.items, now)
  // What cannot run here is told at the end, with the result.
  const items = list.items.filter(({ state }) => state !== "not-run" && state !== "not-needed")
  return (
    <div className="bp" data-testid="check-page">
      <div className="bp-main">
        {at ? (
          <div className="bp-now" data-state={at.state} data-testid="check-now">
            <WorkNow at={at} />
          </div>
        ) : null}
        <StageList title={list.title} items={items} now={now} counted={false} />
      </div>
      <aside className="bp-side">
        <ApprovedPage task={task} />
      </aside>
    </div>
  )
}
