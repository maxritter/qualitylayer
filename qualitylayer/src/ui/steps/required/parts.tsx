// The part that shows a task's required lines on the Plan page: its header line. Read-only: a line is
// done or skipped by the agent, never from this page. Verify and Review draw none (Workflow model).

import type { RequiredView } from "../../../core/required-lines.ts"
import { firstChanged, stepCounts } from "./model.ts"

/** The Plan header's line after Expected reach: how many lines the task keeps, and a changed command. */
export function PlanRequired({ view }: { view: RequiredView }) {
  const changed = firstChanged(view.lines)
  return (
    <>
      {view.lines.length} from you · {stepCounts(view.lines)}
      {changed?.run !== undefined ? (
        <>
          {" · "}
          <span className="req-new" data-testid="required-changed">
            your <code>{changed.run}</code> changed since your last task
          </span>
        </>
      ) : null}
    </>
  )
}
