// The button of the panel on the right, last in the row in a task, a Chat and an artifact alike. Closed,
// it carries the agent and its state; open, the panel's own head does.

import { PanelRightCloseIcon, PanelRightOpenIcon } from "lucide-react"
import type { ReactNode } from "react"
import { appShortcut, CHORD } from "../kit/command-keys.ts"
import { AgentMark } from "../kit/marks/index.ts"
import type { AgentState } from "./use-agent-status.ts"
import "./task-bar.css"

const SAID: Record<Exclude<AgentState, "nobody">, string> = {
  idle: "ready",
  working: "working",
  waits: "waiting for you",
  paused: "waiting for its limit to reset",
  stopped: "stopped",
}

/** The agent's mark with its state: it turns while the agent works, a dot says it waits or stopped. */
export function AgentNowMark({ agent, state }: { agent: string | null; state: AgentState }) {
  return (
    <span className="tb-agent" data-state={state}>
      <AgentMark agent={state === "nobody" ? null : agent} size={14} />
    </span>
  )
}

export function PanelToggle({
  open,
  agent,
  name,
  state,
  onToggle,
  children,
}: {
  open: boolean
  /** Its id; null while nobody works here. */
  agent: string | null
  name: string
  state: AgentState
  onToggle: () => void
  /** Beside the closed button: what the agent does now. */
  children?: ReactNode
}) {
  if (open) {
    const label = "Hide the agent and files"
    return (
      <button
        type="button"
        className="tb-ic"
        aria-label={label}
        title={appShortcut(`${label} · ]`, CHORD.sidebar)}
        data-testid="sidebar-button"
        onClick={onToggle}
      >
        <PanelRightCloseIcon size={16} aria-hidden="true" />
      </button>
    )
  }
  const who = state === "nobody" ? "No agent yet" : `${name}, ${SAID[state]}`
  const label = `${who}. Show the agent and files`
  return (
    <span className="tb-panel" data-split={children ? "true" : undefined}>
      <button
        type="button"
        aria-label={label}
        title={appShortcut(`${label} · ]`, CHORD.sidebar)}
        data-testid="sidebar-button"
        onClick={onToggle}
      >
        <AgentNowMark agent={agent} state={state} />
        <span className="tb-w3">{state === "nobody" ? "No agent" : "Agent"}</span>
        <PanelRightOpenIcon size={16} aria-hidden="true" />
      </button>
      {children}
    </span>
  )
}
