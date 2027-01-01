// The page of a step agents work on, in the look of the build's: one line of what goes on now, the checks and
// reviewers of the step, each with the one state it has, and beside them what it rests on.

import type { ReactNode } from "react"
import type { TaskDetail } from "../../api.ts"
import { ApprovedPage } from "../implement/ApprovedPage.tsx"
import type { BuildNow } from "../implement/build-now.ts"
import { ChangedFiles } from "../implement/ChangedFiles.tsx"
import { Said, WorkNow } from "../implement/WorkNow.tsx"
import type { StageItems } from "./items.ts"
import { StageList } from "./StageList.tsx"

export function WorkPage({
  task,
  at,
  list: { title, items },
  now,
  own = false,
  children,
}: {
  task: TaskDetail
  at: BuildNow | null
  list: StageItems
  now: number
  /** A step only this factory has: its name leads, with the agent's words below and the change so far. */
  own?: boolean
  /** What stands below the rows. */
  children?: ReactNode
}) {
  // What was due and has no row of its own is told at the end, with the result.
  const shown = items.filter(
    ({ key, state }) => state !== "not-needed" && !key.startsWith("not-run-"),
  )
  return (
    <div className="bp" data-testid="work-page">
      <div className="bp-main">
        {at ? (
          <div className="bp-now" data-state={at.state} data-testid="stage-now">
            <WorkNow at={at}>{own ? <Said at={at} now={now} /> : null}</WorkNow>
          </div>
        ) : null}
        <StageList title={title} items={shown} now={now} counted={false} />
        {children}
      </div>
      <aside className="bp-side">
        {own ? <ChangedFiles task={task} first={5} /> : null}
        <ApprovedPage task={task} />
      </aside>
    </div>
  )
}
