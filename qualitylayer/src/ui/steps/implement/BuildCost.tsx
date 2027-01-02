// What the task cost so far, beside its build: the same figure as in the task's menu, one click away from
// its detail.

import { ChevronRightIcon } from "lucide-react"
import { useContext, useRef, useState } from "react"
import type { TaskDetail } from "../../api.ts"
import { API_COST_HINT, costHeadline } from "../../CostPanel.tsx"
import { InfoHint } from "../../kit/InfoHint.tsx"
import { TaskActionDialog } from "../../shell/TaskActionDialog.tsx"
import { TaskCostContext } from "../context.ts"

const nothing = () => {}

export function BuildCost({ task }: { task: TaskDetail }) {
  const cost = useContext(TaskCostContext)
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement | null>(null)
  if (cost === null || cost.steps.length === 0) return null
  const total = costHeadline(cost)
  if (total === "—") return null
  return (
    <section className="bp-part" aria-label="Equivalent API cost" data-testid="build-cost">
      <h3 className="bp-costline">
        Equivalent API cost <InfoHint text={API_COST_HINT} />
        <button
          type="button"
          className="bp-total"
          title="By step, agent and model"
          ref={button}
          onClick={() => setOpen(true)}
        >
          {total}
          <ChevronRightIcon className="bs-chev" size={12} aria-hidden="true" />
        </button>
      </h3>
      <TaskActionDialog
        panel={open ? "cost" : null}
        task={task}
        cost={{ data: cost, error: null, reload: nothing }}
        busy={false}
        opener={button}
        onClose={() => setOpen(false)}
        onConfirmDelete={nothing}
      />
    </section>
  )
}
