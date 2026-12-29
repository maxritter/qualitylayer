import type { TaskSurfaceProps } from "../interaction/props.ts"
import { autonomous, viewedStep } from "../model.ts"
import { AgentTurn } from "../shell/AgentTurn.tsx"
import { DeferredNeeds } from "../status/DeferredNeeds.tsx"
import { useNeedsAbove } from "./context.ts"
import { StepReceipts } from "./StepReceipts.tsx"
import { RequestedNotesRows, SetNeedsRows } from "./StepsAgentRows.tsx"

export function StepsAgentTurn(props: TaskSurfaceProps) {
  const needsAbove = useNeedsAbove()
  const { task, view } = props
  const step = viewedStep(view)
  const notes = task.changesRequested?.notes ?? []
  const shipped = task.stage === "shipped"
  const showDeferred =
    autonomous(task) && !(step === "implement" && task.stage === "implement") && !needsAbove
  const deferred = showDeferred ? <DeferredNeeds needs={task.live?.needs ?? []} /> : null
  if (task.action === "implement" || notes.length === 0) {
    return (
      <>
        <AgentTurn {...props} />
        {deferred}
        <StepReceipts task={task} />
      </>
    )
  }
  const prUrl = shipped ? task.shipped?.pr?.url : undefined
  return (
    <>
      <AgentTurn {...props} />
      {deferred}
      <section
        className="ir-steps-agent"
        aria-label="Requested changes"
        data-testid="steps-agent-turn"
      >
        <header>
          <div className="ir-step-agent-label">
            {shipped ? "The change is shipped" : "Recorded work"}
          </div>
          <h2>{shipped ? "Shipped" : "Your requested changes"}</h2>
          <p>
            {shipped
              ? "Your decisions and the evidence are kept with this task."
              : "The checks and fixes update as they are recorded. Your confirmations are kept."}
          </p>
        </header>
        <ol>
          <SetNeedsRows needs={task.live?.needs ?? []} />
          <RequestedNotesRows notes={notes} />
        </ol>
        {prUrl !== undefined ? (
          <a className="q-link" href={prUrl} target="_blank" rel="noreferrer">
            Open the pull request
          </a>
        ) : null}
        {!shipped ? (
          <footer>
            <span>Next for you</span>
            {step === "verify"
              ? "Approve, after your changes are checked."
              : "Review the change, after checking."}
          </footer>
        ) : null}
        <StepReceipts task={task} />
      </section>
    </>
  )
}
