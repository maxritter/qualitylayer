// What the task cost so far, step by step, beside its build: the same figures as in the task's menu, one
// click away from their detail.

import { ChevronRightIcon } from "lucide-react"
import { useContext, useRef, useState } from "react"
import { FLOW_STEPS, flowStepOf } from "../../../core/flow.ts"
import type { TaskDetail } from "../../api.ts"
import { API_COST_HINT, costHeadline, tokenWords } from "../../CostPanel.tsx"
import { CostBar, costWords, LIVE_COLOUR, STEP_COLOUR } from "../../cost-panel-parts.tsx"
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
  const live = flowStepOf(task.stage) ?? undefined
  return (
    <section className="bp-part" aria-label="Equivalent API cost" data-testid="build-cost">
      <h3>
        Equivalent API cost <InfoHint text={API_COST_HINT} />
        <span className="bp-tokens">{tokenWords(cost.total.all)} tokens</span>
        <b className="bp-total">{total}</b>
      </h3>
      <CostBar cost={cost} {...(live ? { live } : {})} />
      <ul className="bp-cost">
        {cost.steps.map((line) => (
          <li key={line.step}>
            <i
              style={{ background: line.step === live ? LIVE_COLOUR : STEP_COLOUR[line.step] }}
              aria-hidden="true"
            />
            <span>{FLOW_STEPS.find(({ id }) => id === line.step)?.label}</span>
            <span className="bp-tokens">{tokenWords(line.all)}</span>
            <b>{costWords(line)}</b>
          </li>
        ))}
      </ul>
      <button type="button" className="bp-more" ref={button} onClick={() => setOpen(true)}>
        By agent and model
        <ChevronRightIcon size={12} aria-hidden="true" />
      </button>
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
