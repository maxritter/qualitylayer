import { TerminalIcon } from "lucide-react"
import "./outside-decide.css"

/**
 * An answer control of a task whose agent asks in its own window: the options it would offer, read as
 * words, and one quiet line saying where the decision is made.
 */
export function OutsideDecide({
  labels = [],
  agent,
  move = "Decide",
}: {
  labels?: readonly string[]
  /** The agent that asks, by its name; without one it is the person's own agent. */
  agent?: string | undefined
  move?: "Decide" | "Answer" | "Approve"
}) {
  return (
    <span className="sp-outside" data-testid="decide-outside">
      {labels.length > 0 ? <span className="sp-outside-opts">{labels.join(" · ")}</span> : null}
      <span className="sp-outside-note">
        <TerminalIcon aria-hidden="true" />
        {move} in {agent ?? "your own agent"}
      </span>
    </span>
  )
}
