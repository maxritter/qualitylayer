// The bar of an artifact opened from the Library, in one row: the way back, its project and name, its
// pages, what is known of it, how it is drawn, Edit and Share, the rest in ⋯, and the agent last. A drawn
// page, a folder of pages and a structured design all have this one. Inside a task the task's own two rows
// hold the same parts (TaskArtifactHeader.tsx).

import { ArrowLeftIcon, Minimize2Icon } from "lucide-react"
import type { ReactNode, Ref } from "react"
import { createPortal } from "react-dom"
import { BarFacts } from "../shell/BarFacts.tsx"
import type { Fact } from "../shell/bar-facts.ts"
import { PanelToggle } from "../shell/PanelToggle.tsx"
import { TaskListToggle } from "../shell/TaskListToggle.tsx"
import type { AgentState } from "../shell/use-agent-status.ts"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import type { ProjectFacts } from "../sidebar/project-model.ts"
import "../shell/task-bar.css"
import "./artifact-bar.css"

export type Back = { label: string; onClick: () => void }
/** The panel on the right, and who works in it. */
export type ArtifactPanel = {
  open: boolean
  onToggle: () => void
  agent: string | null
  name: string
  state: AgentState
}

export const backLabel = ({ label }: Back) =>
  label.startsWith("Back to ") ? label : `Back to ${label}`

function Middle({ hint, facts }: { hint: string | null; facts: readonly Fact[] }) {
  if (hint !== null)
    return (
      <p className="tb-hint">
        <span>{hint}</span>
      </p>
    )
  return facts.length > 0 ? <BarFacts facts={facts} /> : <span className="tb-space" />
}

function LeaveFullScreen({ onLeave }: { onLeave: () => void }) {
  const label = "Leave full screen"
  return (
    <button
      type="button"
      className="tb-ic"
      aria-label={label}
      title={`${label} · Esc`}
      onClick={onLeave}
    >
      <Minimize2Icon size={16} aria-hidden="true" />
    </button>
  )
}

export function ArtifactBar({
  title,
  project,
  back,
  menu,
  pages,
  facts = [],
  hint = null,
  tools,
  more,
  panel,
  onLeaveFullScreen,
  host,
  notice,
  ref,
}: {
  title: string
  project?: ProjectFacts | undefined
  back?: Back | undefined
  /** The task list is hidden: the bar brings it back. */
  menu?: { compact: boolean; onOpen: () => void } | null | undefined
  /** The page picker, and the switch to its variations. */
  pages?: ReactNode
  facts?: readonly Fact[]
  /** While the page is edited: how, in the place of the facts. */
  hint?: string | null
  tools: ReactNode
  /** The ⋯ menu. */
  more?: ReactNode
  panel?: ArtifactPanel | undefined
  /** Set while the artifact fills the window. */
  onLeaveFullScreen?: (() => void) | undefined
  /** The shell's slot above the page and its sidebar. */
  host?: HTMLElement | null | undefined
  notice?: ReactNode
  ref?: Ref<HTMLDivElement>
}) {
  const full = onLeaveFullScreen !== undefined
  const bar = (
    <>
      <div className="tb-bars ab-bar" ref={ref}>
        <header
          className="tb-head"
          role="toolbar"
          aria-label="Artifact"
          data-testid={full ? undefined : "artifact-header"}
        >
          {menu && !full ? (
            <TaskListToggle look="bar" compact={menu.compact} onOpen={menu.onOpen} />
          ) : null}
          {back ? (
            <button
              type="button"
              className="tb-ic"
              aria-label={backLabel(back)}
              title={backLabel(back)}
              onClick={back.onClick}
            >
              <ArrowLeftIcon size={16} aria-hidden="true" />
            </button>
          ) : null}
          {project ? (
            <span className="ab-project" title={project.label}>
              <ProjectTile letters={project.letters} color={project.color} />
              <span className="sr-only">{project.label}</span>
            </span>
          ) : null}
          <h1
            className="tb-title"
            title={title}
            data-short={title.length < 16 || undefined}
            data-testid="artifact-name"
          >
            {title}
          </h1>
          {pages}
          <Middle hint={hint} facts={facts} />
          {tools}
          {more}
          {full ? <LeaveFullScreen onLeave={onLeaveFullScreen} /> : null}
          {panel && !full ? <PanelToggle {...panel} /> : null}
        </header>
      </div>
      {notice}
    </>
  )
  return host && !full ? createPortal(bar, host) : bar
}
