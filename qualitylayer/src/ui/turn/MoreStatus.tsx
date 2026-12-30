import { CheckIcon } from "lucide-react"
import { useEffect, useRef } from "react"
import type { MoreRequest } from "../../core/task/question.ts"
import { WhoMark } from "../kit/WhoMark.tsx"
import { ContinueCommand } from "./ContinueCommand.tsx"
import { type MoreUpdate, moreOpen, UpdatedBar, useMoreUpdates } from "./MoreUpdates.tsx"
import { type MoreKind, moreKind } from "./more-words.ts"

export { type MoreUpdate, moreOpen, UpdatedBar, useMoreUpdates }

/** A request nobody has picked up for this long is called late. */
export const NOT_PICKED_UP_MS = 20_000

export type Gone = { interrupted: boolean }

export function reveal(el: Element | null | undefined, block: ScrollLogicalPosition = "nearest") {
  el?.scrollIntoView?.({ block })
}

const DOING: Record<MoreKind, string> = {
  plain: "is rewriting this question in plainer words.",
  explain: "is adding more context to this question.",
  ask: "is answering your question here.",
}

type MorePhase = "gone" | "late" | "taken" | "sent"

function MoreStatusMessage({
  phase,
  agent,
  kind,
}: {
  phase: MorePhase
  agent: string
  kind: MoreKind
}) {
  if (phase === "gone") {
    return (
      <div className="more-t">
        <b>{agent} has stopped.</b> Your request is saved, and {agent} reads it first when you
        continue the task.
      </div>
    )
  }
  if (phase === "late") {
    return (
      <div className="more-t">
        <b>{agent} hasn't picked it up yet.</b> It may be finishing something else; your request is
        queued.
      </div>
    )
  }
  return (
    <div className="more-t">
      <b>
        {agent} {DOING[kind]}
      </b>{" "}
      It updates here in a few seconds.
    </div>
  )
}

function MoreStatusSteps({ agent, taken }: { agent: string; taken: boolean }) {
  const steps: [string, boolean][] = [
    ["Sent", true],
    [`${agent} picked it up`, taken],
    ["Updated", false],
  ]
  const current = taken ? 2 : 1
  return (
    <ol className="more-steps" aria-label="Progress">
      {steps.map(([label, done], index) => (
        <li
          key={label}
          className={done ? "done" : index === current ? "cur" : ""}
          aria-current={!done && index === current ? "step" : undefined}
        >
          {done ? <CheckIcon aria-hidden="true" /> : <i className="dot" aria-hidden="true" />}
          {label}
        </li>
      ))}
    </ol>
  )
}

function morePhaseOf(taken: boolean, gone: Gone | null, late: boolean): MorePhase {
  if (gone !== null) return "gone"
  if (late) return "late"
  return taken ? "taken" : "sent"
}

/**
 * Step 2: the request, seen at the top of the question until the question changes. Amber, because it
 * is a thing the person should not miss; the choices below stay live ("You can still answer").
 */
export function MoreStatus({
  more,
  agent,
  now,
  gone = null,
  resume,
  onCancel,
  cancelling = false,
  testId = "more-status",
  progressId,
}: {
  more: MoreRequest
  agent: string
  now: number
  gone?: Gone | null
  resume?: string | undefined
  onCancel?: (() => void) | undefined
  cancelling?: boolean
  testId?: string
  progressId?: string
}) {
  const taken = more.taken !== undefined
  const late = !taken && gone === null && now - more.at >= NOT_PICKED_UP_MS
  const box = useRef<HTMLDivElement | null>(null)
  const phase = morePhaseOf(taken, gone, late)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the phase is the trigger
  useEffect(() => {
    reveal(box.current)
  }, [phase])
  const kind = moreKind(more.request)
  const last = more.lines?.at(-1)
  const showLatest = last !== undefined && phase !== "late" && phase !== "gone"
  return (
    <div
      ref={box}
      className={phase === "late" || phase === "gone" ? "more-st late" : "more-st"}
      role="status"
      aria-live="polite"
      data-testid={testId}
      data-phase={phase}
      data-cancelling={cancelling ? "true" : undefined}
    >
      <WhoMark who={phase === "late" ? "you" : "agent"} running={phase !== "gone"} />
      <div className="more-b">
        <MoreStatusMessage phase={phase} agent={agent} kind={kind} />
        <MoreStatusSteps agent={agent} taken={taken} />
        {phase === "gone" && resume !== undefined ? <ContinueCommand command={resume} /> : null}
        {showLatest ? (
          <div className="more-p" data-testid={progressId}>
            Latest: {last}
          </div>
        ) : null}
        {kind === "ask" ? <div className="more-p">You asked: “{more.request}”</div> : null}
      </div>
      <div className="more-r">
        <span>You can still answer</span>
        {onCancel !== undefined ? (
          <button type="button" className="q-link" disabled={cancelling} onClick={onCancel}>
            {cancelling ? "Cancelling…" : "Cancel"}
          </button>
        ) : null}
      </div>
    </div>
  )
}
