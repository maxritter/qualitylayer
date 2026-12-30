import { TerminalIcon } from "lucide-react"
import "./outside-decide.css"

/** Where the decision is made, in place of an answer control, when the agent asks in its own window. */
export function OutsideDecide({
  agent,
  move,
}: {
  /** The agent that asks, by its name; without one it is the person's own agent. */
  agent?: string | undefined
  move: "Answer" | "Approve"
}) {
  return (
    <span className="sp-outside" data-testid="decide-outside">
      <span className="sp-outside-note">
        <TerminalIcon aria-hidden="true" />
        {move} in {agent ?? "your own agent"}
      </span>
    </span>
  )
}
