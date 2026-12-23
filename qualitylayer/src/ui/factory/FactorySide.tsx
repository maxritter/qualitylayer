// The panel beside the drawing: the factory's Config, or the agent that changes it. The agent's own
// session draws itself over the body, as it does beside a task and an artifact.
import { BotIcon, SlidersHorizontalIcon } from "lucide-react"
import type { ReactNode } from "react"
import { useTerminalLayout } from "../agent-window/layout.tsx"

const TABS = [
  ["config", "Config", SlidersHorizontalIcon],
  ["agent", "Agent", BotIcon],
] as const

export function FactorySide({
  tab,
  onTab,
  status,
  agent,
  children,
}: {
  tab: "config" | "agent"
  /** Without it only Config is there: a built-in factory is copied before an agent changes it. */
  onTab?: (tab: "config" | "agent") => void
  /** Beside Config, e.g. Saves as you change. */
  status?: ReactNode
  agent: ReactNode
  children: ReactNode
}) {
  const layout = useTerminalLayout()
  const asks = onTab !== undefined && tab === "agent"
  return (
    <div className="fac-side" data-testid="factory-side">
      <div className="fac-insp-top">
        {onTab ? (
          <fieldset className="fac-side-tabs" aria-label="Beside the drawing">
            {TABS.map(([id, label, Icon]) => (
              <button key={id} type="button" aria-pressed={tab === id} onClick={() => onTab(id)}>
                <Icon size={14} aria-hidden="true" />
                {label}
              </button>
            ))}
          </fieldset>
        ) : (
          <h2 className="fac-insp-title">
            <SlidersHorizontalIcon size={14} aria-hidden="true" />
            Config
          </h2>
        )}
        {asks ? <span className="fac-side-controls" ref={layout?.controls} /> : status}
      </div>
      {asks ? (
        <>
          <div className="fac-side-agent" ref={layout?.sidebarBody} />
          {agent}
        </>
      ) : (
        children
      )}
    </div>
  )
}
