import { cn } from "cn"
import {
  ChevronRightIcon,
  EllipsisIcon,
  FolderPlusIcon,
  GripVerticalIcon,
  PlusIcon,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"
import type { LookPatch } from "../../core/project-look.ts"
import type { TaskSummary } from "../api.ts"
import type { Route } from "../hooks.ts"
import { FoldRow } from "./FoldRow.tsx"
import { ProjectTile } from "./ProjectTile.tsx"
import type { ProjectFacts, ProjectGroup, ProjectRow, RowGroup } from "./project-model.ts"
import { TaskRow } from "./TaskRow.tsx"
import type { DragHandle } from "./use-project-order.ts"

/** A project lists this many open tasks at first, and this many more each time the person asks. */
const ROWS_PAGE = 8
const ROWS_MORE = 25
/** How long after it appears a rename field keeps the focus a closing menu takes away. */
const SETTLE_MS = 300

/** The count a folded header keeps: amber for what waits on the person, a ring at work, else the open count. */
function FoldedSign({ group }: { group: ProjectGroup }) {
  const sign = group.sign
  if (!group.folded || sign === null) return null
  if (sign.kind === "you")
    return (
      <span
        className="pj-you"
        title="Waiting for you"
        role="img"
        aria-label={`${sign.n} waiting for you`}
      >
        {sign.n}
      </span>
    )
  if (sign.kind === "working")
    return (
      <i
        className="q-m q-m-agent"
        data-running="true"
        title="An agent is working"
        role="img"
        aria-label="An agent is working"
      />
    )
  return (
    <span title="Open tasks" role="img" aria-label={`${sign.n} open`}>
      {sign.n}
    </span>
  )
}

export function ProjectHeader({
  group,
  onToggle,
  onNewTaskIn,
  onProjectMenu,
  drag,
}: {
  group: ProjectGroup
  onToggle: () => void
  onNewTaskIn?: (projectId: string, anchor: HTMLElement) => void
  onProjectMenu?: (projectId: string, event: React.MouseEvent) => void
  /** The header's drag, where the list can be reordered. */
  drag: DragHandle
}) {
  const hasActions = onNewTaskIn !== undefined || onProjectMenu !== undefined
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: right-click is the header's second way to the menu its ⋯ button opens; dragging is its pointer way to reorder, ⌥↑/⌥↓ its keys
    <div
      className={cn("pj-head", hasActions && "has-actions", drag.draggable && "can-drag")}
      onContextMenu={onProjectMenu ? (event) => onProjectMenu(group.id, event) : undefined}
      {...drag}
      data-testid="project-head"
    >
      <button
        type="button"
        className="pj-toggle"
        aria-expanded={!group.folded}
        title={[group.label, group.folder, group.folded ? "unfold" : "fold"]
          .filter((part) => part !== "")
          .join(" · ")}
        onClick={onToggle}
        data-nav="1"
        data-proj={group.id}
      >
        <ChevronRightIcon className="pj-chev size-3.5" aria-hidden="true" />
        <span className="pj-tilebox">
          <ProjectTile letters={group.letters} color={group.color} />
          {drag.draggable ? <GripVerticalIcon className="pj-grip" aria-hidden="true" /> : null}
        </span>
        <span className="pj-name">{group.label}</span>
        <span className="pj-count">
          <FoldedSign group={group} />
        </span>
      </button>
      {onNewTaskIn !== undefined ? (
        <button
          type="button"
          className="pj-act"
          aria-label={`New task in ${group.label}`}
          title={`New task in ${group.label}`}
          onClick={(event) => onNewTaskIn(group.id, event.currentTarget)}
        >
          <PlusIcon className="size-3.5" aria-hidden="true" />
        </button>
      ) : null}
      {onProjectMenu !== undefined ? (
        <button
          type="button"
          className="pj-act"
          aria-label={`${group.label} options`}
          title={`${group.label} options`}
          onClick={(event) => onProjectMenu(group.id, event)}
        >
          <EllipsisIcon className="size-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  )
}

function useRenameFocus(
  field: React.RefObject<HTMLInputElement | null>,
  started: React.RefObject<string>,
  opened: React.RefObject<number>,
) {
  // The field takes the focus as it appears, and once more when the menu that started the rename is
  // gone from the page (a closing menu holds the focus until then). The one timer fetches nothing.
  useEffect(() => {
    const input = field.current
    if (input === null) return
    opened.current = Date.now()
    input.focus()
    input.select()
    const later = setTimeout(() => {
      if (document.activeElement === input || input.value !== started.current) return
      input.focus()
      input.select()
    }, 0)
    return () => clearTimeout(later)
  }, [field, started, opened])
}

export function RenameRow({
  group,
  onDone,
}: {
  group: ProjectGroup
  onDone: (label: string | null | undefined) => void
}) {
  const [text, setText] = useState(group.label)
  const started = useRef(group.label)
  const field = useRef<HTMLInputElement | null>(null)
  const opened = useRef(0)
  const settled = useRef(false)
  useRenameFocus(field, started, opened)
  const settle = (label: string | null | undefined) => {
    if (settled.current) return
    settled.current = true
    onDone(label)
  }
  const commit = () => {
    const name = text.replace(/\s+/g, " ").trim()
    settle(name === group.label ? undefined : name === "" ? null : name)
  }
  return (
    <div className="pj-ren" data-testid="project-rename">
      <ProjectTile letters={group.letters} color={group.color} />
      <input
        ref={field}
        className="pj-ren-input"
        aria-label="Project name"
        value={text}
        maxLength={40}
        spellCheck={false}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault()
            commit()
          } else if (event.key === "Escape") {
            event.preventDefault()
            event.stopPropagation()
            settle(undefined)
          }
        }}
        onBlur={() => {
          if (text !== group.label || Date.now() - opened.current >= SETTLE_MS) commit()
        }}
      />
    </div>
  )
}

export type RowRenderOptions = {
  route: Route
  go: (route: Route) => void
  now: number
  interaction?: boolean
  onTaskMenu?: (task: TaskSummary, event: React.MouseEvent) => void
  oneLine?: boolean
  detailed?: boolean
  unread?: ReadonlySet<string>
}

function ProjectTaskRows({
  rows,
  options,
}: {
  rows: readonly ProjectRow[]
  options: RowRenderOptions
}) {
  return (
    <>
      {rows.map((r) => (
        <TaskRow
          key={r.task.id}
          task={r.task}
          group={r.group as RowGroup}
          route={options.route}
          go={options.go}
          now={options.now}
          interaction={options.interaction}
          onMenu={options.onTaskMenu}
          nested
          oneLine={options.oneLine}
          detailed={options.detailed}
          unread={options.unread?.has(r.task.id)}
        />
      ))}
    </>
  )
}

export function ProjectGroupBody({
  group,
  limit,
  onRevealMore,
  onNewTaskIn,
  onToggleDone,
  rowOptions,
}: {
  group: ProjectGroup
  limit: number | undefined
  onRevealMore: (nextLimit: number) => void
  onNewTaskIn?: (projectId: string, anchor: HTMLElement) => void
  onToggleDone: (projectId: string) => void
  rowOptions: RowRenderOptions
}) {
  const effectiveLimit = limit ?? ROWS_PAGE
  const openId = rowOptions.route.view === "task" ? rowOptions.route.id : null
  // The task on screen stays listed whatever the page says.
  const listed =
    group.rows.length <= effectiveLimit
      ? group.rows
      : group.rows.filter((r, i) => i < effectiveLimit || r.task.id === openId)
  const left = group.rows.length - listed.length
  return (
    <>
      <ProjectTaskRows rows={listed} options={rowOptions} />
      {left > 0 ? (
        <button
          type="button"
          className="pj-fold"
          onClick={() => onRevealMore(effectiveLimit + ROWS_MORE)}
          data-nav="1"
          data-testid="project-more"
        >
          Show {Math.min(left, ROWS_MORE)} more
          {left > ROWS_MORE ? ` · ${left} left` : ""}
        </button>
      ) : null}
      {group.empty !== null ? (
        <p className="pj-empty" data-testid="project-empty">
          {group.empty}
          {onNewTaskIn !== undefined ? (
            <>
              {" · "}
              <button
                type="button"
                className="q-link"
                onClick={(event) => onNewTaskIn(group.id, event.currentTarget)}
              >
                New task
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {group.foldLabel !== null ? (
        <FoldRow
          parts={group.foldParts}
          open={group.foldOpen}
          onToggle={() => onToggleDone(group.id)}
        />
      ) : null}
      <ProjectTaskRows rows={group.pastRows} options={rowOptions} />
      {group.pastMore > 0 ? (
        <p className="q-smore m-0 pj-more" data-testid="shipped-more">
          {group.pastMore} more. Search finds them.
        </p>
      ) : null}
    </>
  )
}

export function EmptyProjectsCard({
  onAddProject,
}: {
  onAddProject?: (anchor: HTMLElement) => void
}) {
  return (
    <div className="pj-first" data-testid="projects-empty">
      <FolderPlusIcon className="size-7" aria-hidden="true" strokeWidth={1.5} />
      <p className="pj-first-title">No projects yet</p>
      <p
        className="pj-first-lead"
        title="A project is a repository on this computer. Add one, or start a task with your agent inside a repository and it shows up here."
      >
        A repository on this computer.
      </p>
      {/* The page's one filled button is Start your first task; this is the default outline button. */}
      <div className="pj-first-actions">
        {onAddProject !== undefined ? (
          <button
            type="button"
            className="q-btn sm"
            data-add-project-toggle
            onClick={(event) => onAddProject(event.currentTarget)}
          >
            Add a project
          </button>
        ) : null}
      </div>
    </div>
  )
}

export function HiddenProjectsList({
  hidden,
  open,
  onToggle,
  onLook,
}: {
  hidden: readonly ProjectFacts[]
  open: boolean
  onToggle: () => void
  onLook?: (projectId: string, patch: LookPatch) => void
}) {
  if (hidden.length === 0) return null
  return (
    <div className="pj-hid" data-testid="hidden-projects">
      <button
        type="button"
        className="pj-fold pj-hid-toggle"
        aria-expanded={open}
        onClick={onToggle}
        data-nav="1"
      >
        <ChevronRightIcon className="pj-chev size-3" aria-hidden="true" />
        Hidden projects · {hidden.length}
      </button>
      {open
        ? hidden.map((project) => (
            <div className="pj-hrow" key={project.id} data-testid="hidden-project">
              <ProjectTile letters={project.letters} color={project.color} />
              <span className="pj-name">{project.label}</span>
              {onLook !== undefined ? (
                <button
                  type="button"
                  className="q-link pj-show"
                  aria-label={`Show ${project.label} again`}
                  onClick={() => onLook(project.id, { hidden: false })}
                >
                  Show again
                </button>
              ) : null}
            </div>
          ))
        : null}
    </div>
  )
}
