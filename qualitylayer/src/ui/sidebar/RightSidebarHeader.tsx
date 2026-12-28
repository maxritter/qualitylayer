import {
  BotIcon,
  FolderIcon,
  Maximize2Icon,
  Minimize2Icon,
  PanelRightIcon,
  SquareTerminalIcon,
  XIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import type { useTerminalLayout } from "../agent-window/layout.tsx"
import { openTabForKey } from "../kit/tab-keys.ts"
import { Hint } from "./Hint.tsx"

type TerminalLayout = NonNullable<ReturnType<typeof useTerminalLayout>>

function FilesTabBadge({
  artifactsNew,
  artifactCount,
}: {
  artifactsNew: boolean
  artifactCount: number
}) {
  if (artifactsNew) {
    return <span className="dg-dot" title="Updated since you looked" data-testid="artifacts-new" />
  }
  return artifactCount > 0 ? <span className="rs-cnt">{artifactCount}</span> : null
}

function TerminalOrAgentTab({
  shared,
  taskAgent,
  open,
  shown,
  terminalLayout,
}: {
  shared: boolean
  taskAgent: boolean
  open: boolean
  shown: "files" | "terminal"
  terminalLayout: TerminalLayout | null
}) {
  if (!shared || !terminalLayout) return null
  if (taskAgent) {
    return <span className="rs-agent-view-tabs" ref={open ? terminalLayout.views : undefined} />
  }
  return (
    <button
      type="button"
      role="tab"
      id="rs-tab-terminal"
      aria-selected={shown === "terminal"}
      tabIndex={shown === "terminal" ? 0 : -1}
      aria-controls="terminal-right-panel"
      onClick={() => terminalLayout.setPanel("terminal")}
      onKeyDown={openTabForKey}
    >
      {taskAgent ? (
        <BotIcon className="tab-ic" aria-hidden="true" />
      ) : (
        <SquareTerminalIcon className="tab-ic" aria-hidden="true" />
      )}
      {taskAgent ? "Agent" : "Terminal"}
    </button>
  )
}

function TerminalExpandButton({
  show,
  terminalLayout,
}: {
  show: boolean
  terminalLayout: TerminalLayout | null
}) {
  if (!show || !terminalLayout || terminalLayout.maxWidth <= 544) return null
  const label = terminalLayout.expanded ? "Restore terminal width" : "Expand terminal pane"
  return (
    <Hint label={label} side="bottom">
      <button
        type="button"
        className="rs-ib"
        aria-label={label}
        aria-pressed={terminalLayout.expanded}
        data-testid="terminal-expand-toggle"
        data-expanded={terminalLayout.expanded ? "true" : "false"}
        onClick={terminalLayout.toggleExpand}
      >
        {terminalLayout.expanded ? (
          <Minimize2Icon className="size-3.5" aria-hidden="true" />
        ) : (
          <Maximize2Icon className="size-3.5" aria-hidden="true" />
        )}
      </button>
    </Hint>
  )
}

export function RightSidebarHeader({
  label,
  shared,
  taskAgent,
  filesFirst = false,
  open,
  shown,
  terminalLayout,
  artifactsNew,
  artifactCount,
  sheet,
  headerToggle,
  onChooseFiles,
  onClose,
  status,
}: {
  label: string
  shared: boolean
  taskAgent: boolean
  filesFirst?: boolean
  open: boolean
  shown: "files" | "terminal"
  terminalLayout: TerminalLayout | null
  artifactsNew: boolean
  artifactCount: number
  sheet: boolean
  headerToggle: boolean
  onChooseFiles: () => void
  onClose: () => void
  /** What the task's agent does now, one click away. */
  status?: ReactNode
}) {
  const filesTab = (
    <button
      type="button"
      role="tab"
      id="rs-tab-files"
      aria-label="Files"
      title="Files"
      aria-selected={shown === "files"}
      tabIndex={shown === "files" ? 0 : -1}
      aria-controls="rs-panel"
      onClick={onChooseFiles}
      onKeyDown={openTabForKey}
    >
      <FolderIcon className="tab-ic" aria-hidden="true" />
      <span className="rs-tab-label">Files</span>
      <FilesTabBadge artifactsNew={artifactsNew} artifactCount={artifactCount} />
    </button>
  )
  const agentTab = (
    <TerminalOrAgentTab
      shared={shared}
      taskAgent={taskAgent}
      open={open}
      shown={shown}
      terminalLayout={terminalLayout}
    />
  )
  return (
    <div className="rs-top">
      <div
        className={taskAgent ? "rs-seg rs-view-tabs" : "rs-seg"}
        role="tablist"
        aria-label={label}
        data-files={shared ? "true" : undefined}
        data-files-first={filesFirst ? "true" : undefined}
      >
        {filesFirst ? (
          <>
            {filesTab}
            {agentTab}
          </>
        ) : (
          <>
            {agentTab}
            {filesTab}
          </>
        )}
      </div>
      {status}
      <TerminalExpandButton show={shared && !sheet && open} terminalLayout={terminalLayout} />
      {/* The active agent's menu stays in the same slot on every tab. */}
      {taskAgent && open && terminalLayout ? (
        <span
          className="q-agent-controls-slot"
          style={{ minWidth: 26, height: 26 }}
          ref={terminalLayout.controls}
        />
      ) : null}
      {sheet || !headerToggle ? (
        <Hint label="Close the sidebar · Esc" side="left">
          <button
            type="button"
            className="rs-ib"
            aria-label="Close the sidebar"
            data-testid="sidebar-close"
            onClick={onClose}
          >
            {sheet ? (
              <XIcon className="size-4" aria-hidden="true" />
            ) : (
              <PanelRightIcon className="size-4" aria-hidden="true" />
            )}
          </button>
        </Hint>
      ) : null}
    </div>
  )
}
