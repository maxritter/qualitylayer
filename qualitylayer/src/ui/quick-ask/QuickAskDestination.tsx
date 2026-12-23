// Where the quick field's words go (QuickAskField.tsx): the session's agent, or the agent Send starts.

import { MessageSquareReplyIcon, MessagesSquareIcon, SquareTerminalIcon } from "lucide-react"
import { AgentLaunchFields } from "../run/AgentLaunchFields.tsx"
import type { ArtifactStart } from "./agent-start.ts"

/** Where the words go: the session's agent, or the agent Send starts (agent · model · effort). */
export function Destination({
  where,
  agentName,
  start,
  busy,
  keeps = false,
}: {
  where: "conversation" | "terminal"
  agentName: string
  start: ArtifactStart | null
  busy: boolean
  /** The words stay as a comment until the decision (`QuickAskMark.keep`). */
  keeps?: boolean
}) {
  if (keeps)
    return (
      <span className="qa-dest" title="Your comments go back together with your decision">
        <MessageSquareReplyIcon size={13} aria-hidden="true" />
        With your decision
      </span>
    )
  if (start)
    return (
      <div className="qa-pick" title="The agent Send starts">
        <AgentLaunchFields
          value={start.choice}
          onChange={start.choose}
          installed={start.installed}
          supported
          disabled={busy}
          scope="Artifact agent"
          nativeOnly
          location={false}
        />
      </div>
    )
  const Where = where === "terminal" ? SquareTerminalIcon : MessagesSquareIcon
  return (
    <span
      className="qa-dest"
      title={where === "terminal" ? "Goes to the terminal" : "Goes to the conversation"}
    >
      <Where size={13} aria-hidden="true" />
      {agentName}
    </span>
  )
}

/** The Send button's name: Try again after a failed send, Start … and send when it starts the agent. */
export function sendLabel(failed: boolean, starts: boolean, agentName: string, keeps = false) {
  if (keeps) return failed ? "Try again" : "Add comment"
  if (failed) return `Try again · ${agentName}`
  return starts ? `Start ${agentName} and send` : `Send to ${agentName}`
}
