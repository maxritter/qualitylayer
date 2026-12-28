import { EllipsisIcon, SlidersHorizontalIcon } from "lucide-react"
import { type ReactNode, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { AgentView } from "../../core/config-values.ts"
import { type RunWindow, useRuns } from "../run-context.tsx"
import { Appearance } from "./Appearance.tsx"
import { ViewSwitch } from "./conversation/ViewSwitch.tsx"
import { useWindowView } from "./conversation/view-choice.ts"
import { placementStyle } from "./dock-helpers.ts"
import { useTerminalLayout } from "./layout.tsx"
import { RunIntentNote } from "./RunIntentNote.tsx"

export function AgentSurface({ children, active }: { children: ReactNode; active: boolean }) {
  const layout = useTerminalLayout()
  const [host] = useState(() => document.createElement("div"))
  const fallback = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const parent = layout?.sidebarSheetHost ?? fallback.current
    if (parent) parent.append(host)
    return () => host.remove()
  }, [host, layout?.sidebarSheetHost])
  useLayoutEffect(() => {
    host.className = "q-agent-surface"
    host.dataset.sheet = layout?.sidebarSheetHost ? "true" : "false"
    host.dataset.active = active ? "true" : "false"
  }, [host, active, layout?.sidebarSheetHost])
  return (
    <>
      <div ref={fallback} className="q-agent-surface-anchor" />
      {createPortal(children, host)}
    </>
  )
}

function EmptyRecoveryBanner({ recovering }: { recovering: RunWindow }) {
  const runs = useRuns()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  const handleResume = async () => {
    setBusy(true)
    setProblem(undefined)
    try {
      await runs.control(recovering.id, {
        action: "resume",
        mode: "continue",
        generation: recovering.generation,
      })
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "Could not resume. Try again.")
      await runs.refresh()
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="q-run-recovery">
      <p>
        {recovering.status === "failed"
          ? "The session could not continue · work kept"
          : "Session ended · work kept"}
      </p>
      {recovering.error ? <p role="alert">{recovering.error}</p> : null}
      {recovering.intent?.state === "blocked" ? (
        <RunIntentNote
          intent={recovering.intent}
          fallback="The agent is blocked. Inspect this conversation before continuing."
        />
      ) : null}
      {recovering.nativeSession && recovering.canResume ? (
        <button
          type="button"
          className="q-btn sm primary"
          disabled={busy}
          onClick={() => void handleResume()}
        >
          Continue previous session
        </button>
      ) : null}
      {problem ? <p role="alert">{problem}</p> : null}
    </div>
  )
}

function EmptyControlsPortal({
  host,
  menu,
  onAppearance,
}: {
  host: HTMLElement
  menu?: ReactNode
  onAppearance(): void
}) {
  return createPortal(
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        render={<button type="button" className="q-run-ib" aria-label="Agent controls" />}
      >
        <EllipsisIcon size={15} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="q-run-menu q-agent-menu">
        {menu ? (
          <>
            {menu}
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem onClick={onAppearance}>
          <SlidersHorizontalIcon size={14} aria-hidden="true" />
          Appearance…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>,
    host,
  )
}

export function AgentEmpty({
  children,
  header,
  menu,
  recovering,
  onView,
}: {
  children?: ReactNode
  header?: ReactNode
  /** The tab's other ways to work, ahead of Appearance in the session menu. */
  menu?: ReactNode
  recovering?: RunWindow
  onView?(view: AgentView): void
}) {
  const layout = useTerminalLayout()
  const runs = useRuns()
  const [appearance, setAppearance] = useState(false)
  const [view, setView] = useWindowView(
    recovering?.id ?? `empty:${layout?.taskAgent ?? "agent"}`,
    recovering?.settings?.agentView ?? "conversation",
  )
  const viewTabs = layout?.agentViews
    ? createPortal(
        <ViewSwitch
          tabs
          active={layout.panel === "terminal"}
          value={view}
          onChange={(next) => {
            setView(next)
            onView?.(next)
            layout.setPanel("terminal")
          }}
          conversationAvailable
          tabId={layout.sidebarTabId}
        />,
        layout.agentViews,
      )
    : null
  if (!layout?.sidebarRect) return viewTabs
  const labelledBy =
    view === "conversation"
      ? layout.sidebarTabId?.replace(/(?:terminal|agent)$/, "conversation")
      : layout.sidebarTabId
  return (
    <>
      {viewTabs}
      {layout.agentControls ? (
        <EmptyControlsPortal
          host={layout.agentControls}
          menu={menu}
          onAppearance={() => setAppearance(true)}
        />
      ) : null}
      <AgentSurface active={layout.panel === "terminal"}>
        <section
          className="q-task-agent-empty"
          id="terminal-right-panel"
          hidden={layout.panel !== "terminal"}
          role="tabpanel"
          aria-labelledby={labelledBy}
          style={placementStyle(layout.sidebarSheetHost, layout.sidebarRect)}
        >
          {header}
          {recovering ? <EmptyRecoveryBanner recovering={recovering} /> : null}
          {runs.error ? (
            <div className="q-run-error" role="alert">
              <p>{runs.error}</p>
              <button type="button" className="q-btn sm" onClick={() => void runs.refresh()}>
                Retry status
              </button>
            </div>
          ) : null}
          {appearance ? (
            <Appearance running={false} onClose={() => setAppearance(false)} />
          ) : (
            (children ?? (
              <div className="q-agent-empty-message">
                <h2>No App session connected</h2>
                <p>
                  Use the task’s current action to start or continue its agent. An external session
                  appears here after it reports.
                </p>
              </div>
            ))
          )}
        </section>
      </AgentSurface>
    </>
  )
}
