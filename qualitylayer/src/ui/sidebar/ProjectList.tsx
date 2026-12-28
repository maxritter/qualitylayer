// The sidebar's list grouped by project: a header per project (a fold toggle with its tile and name,
// and what a folded project keeps in view), its open tasks under it in attention order, one fold row
// for what shipped or was archived, and at the bottom the projects the person hid. The header's + and
// ⋯ show on hover; ⋯ and a right-click open the project's menu, Rename turns the header into a field,
// a header drags onto another project to reorder, and the list takes the keys: ↑/↓ through headers and
// rows, ←/→ fold and unfold, ⌥↑/⌥↓ move the focused project.

import { cn } from "cn"
import { useState } from "react"
import type { LookPatch, ProjectColor } from "../../core/project-look.ts"
import type { TaskSummary } from "../api.ts"
import type { Route } from "../hooks.ts"
import type { RunWindow } from "../run-context.tsx"
import {
  EmptyProjectsCard,
  HiddenProjectsList,
  ProjectGroupBody,
  ProjectHeader,
  RenameRow,
  type RowRenderOptions,
} from "./ProjectListParts.tsx"
import { type MenuProject, useProjectMenu } from "./ProjectMenu.tsx"
import { copyFolderPath, hideProject, strayRunsOf, toggleOf } from "./project-list-keys.ts"
import type { ProjectGroup, ProjectView } from "./project-model.ts"
import { RunRow } from "./TaskRow.tsx"
import { type ProjectOrder, useProjectOrder } from "./use-project-order.ts"

type Props = {
  view: ProjectView
  /** Every project in the person's order, hidden ones too: a move keeps them where they stand. */
  order?: string[]
  /** All tasks, to place an agent window under the project of its task. */
  tasks: TaskSummary[]
  route: Route
  go: (route: Route) => void
  now: number
  interaction?: boolean
  onTaskMenu?: (task: TaskSummary, event: React.MouseEvent) => void
  onToggleFold: (projectId: string) => void
  onToggleDone: (projectId: string) => void
  /** Agent windows the App started; a window with a task stands under that task's project. */
  runs: RunWindow[]
  onOpenRun: (run: RunWindow) => void
  /** Whether the Running list is on show (a filter for another list hides the windows). */
  showRuns: boolean
  /** A change of one project's color, name or hidden flag. Absent: no menu, no rename. */
  onLook?: (projectId: string, patch: LookPatch) => void
  /** The new order of all projects. Absent: no drag, no move. */
  onOrder?: (ids: string[]) => void
  /** Show the project's folder in the file manager. Absent: no "Open in Finder". */
  onReveal?: (projectId: string) => void
  onNewTaskIn?: (projectId: string, anchor: HTMLElement) => void
  /** Replaces the list's own project menu (⋯ and right-click). */
  onProjectMenu?: (projectId: string, event: React.MouseEvent) => void
  /** The first-run card's one button. */
  onAddProject?: (anchor: HTMLElement) => void
  /** "Show all" beside the quiet note. */
  onShowAll: () => void
  /** One-line rows: no second line, the step word at the end. */
  oneLine?: boolean
  /** Detailed rows: the age and a third line with the branch, the pull request and the agent. */
  detailed?: boolean
  /** The tasks that changed since the viewer looked. */
  unread?: ReadonlySet<string>
}

function ProjectSection({
  group,
  order,
  renaming,
  limit,
  rowOptions,
  onToggleFold,
  onToggleDone,
  onNewTaskIn,
  onProjectMenu,
  onRenameDone,
  onRevealMore,
}: {
  group: ProjectGroup
  order: Pick<ProjectOrder, "marks" | "target" | "handle">
  renaming: boolean
  limit: number | undefined
  rowOptions: RowRenderOptions
  onToggleFold: () => void
  onToggleDone: (projectId: string) => void
  onNewTaskIn?: Props["onNewTaskIn"]
  onProjectMenu?: Props["onProjectMenu"]
  onRenameDone: (label: string | null | undefined) => void
  onRevealMore: (nextLimit: number) => void
}) {
  return (
    <fieldset
      aria-label={group.label}
      className={cn("pj", !group.folded && "open", group.quiet && "quiet", order.marks(group.id))}
      data-testid="project-group"
      data-project={group.id}
      {...order.target(group.id)}
    >
      {renaming ? (
        <RenameRow group={group} onDone={onRenameDone} />
      ) : (
        <ProjectHeader
          group={group}
          onToggle={onToggleFold}
          onNewTaskIn={onNewTaskIn}
          onProjectMenu={onProjectMenu}
          drag={order.handle(group.id)}
        />
      )}
      <ProjectGroupBody
        group={group}
        limit={limit}
        onRevealMore={onRevealMore}
        onNewTaskIn={onNewTaskIn}
        onToggleDone={onToggleDone}
        rowOptions={rowOptions}
      />
    </fieldset>
  )
}

function useProjectListMenu(args: {
  props: Props
  root: React.RefObject<HTMLElement | null>
  move: (id: string, step: -1 | 1) => void
  setRenaming: (id: string | null) => void
}) {
  const { props, root, move, setRenaming } = args
  const { view, onLook } = props
  const menuProjects: MenuProject[] = view.groups.map((g, i) => ({
    id: g.id,
    label: g.label,
    letters: g.letters,
    color: g.color,
    folder: g.folder,
    first: i === 0,
    last: i === view.groups.length - 1,
  }))
  return useProjectMenu({
    projects: menuProjects,
    focusHeader: (id) => toggleOf(root.current, id)?.focus(),
    actions: {
      newTask:
        props.onNewTaskIn === undefined
          ? undefined
          : (id) => {
              const anchor = toggleOf(root.current, id)
              if (anchor !== null) props.onNewTaskIn?.(id, anchor)
            },
      rename: (id) => setRenaming(id),
      color: (id, color: ProjectColor) => onLook?.(id, { color }),
      move,
      foldOthers: (id) => {
        for (const g of view.groups) if (g.folded !== (g.id !== id)) props.onToggleFold(g.id)
      },
      reveal: props.onReveal,
      copyPath: (id) => copyFolderPath(view.groups, id),
      hide: (id) => {
        const label = view.groups.find((g) => g.id === id)?.label ?? ""
        if (onLook !== undefined) hideProject(onLook, id, label)
      },
    },
  })
}

export function ProjectList(props: Props) {
  const { view, tasks, route, go, now, interaction, onTaskMenu, onLook } = props
  const [hiddenOpen, setHiddenOpen] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [revealed, setRevealed] = useState<Record<string, number>>({})
  const shown = view.groups.map((g) => g.id)
  const order = useProjectOrder<HTMLFieldSetElement>({
    full: props.order ?? shown,
    shown,
    onOrder: props.onOrder,
    waiting: renaming !== null,
  })
  const menu = useProjectListMenu({ props, root: order.list, move: order.move, setRenaming })
  const onProjectMenu = props.onProjectMenu ?? (onLook !== undefined ? menu.open : undefined)
  const strays = strayRunsOf(props.runs, tasks, props.showRuns)
  const rowOptions: RowRenderOptions = {
    route,
    go,
    now,
    interaction,
    onTaskMenu,
    oneLine: props.oneLine,
    detailed: props.detailed,
    unread: props.unread,
  }
  return (
    <fieldset
      ref={order.list}
      aria-label="Projects"
      className="pj-list min-w-0"
      data-testid="project-list"
      onKeyDown={order.keys(view.groups, props.onToggleFold)}
    >
      {strays.map((run) => (
        <RunRow key={run.id} run={run} onOpen={props.onOpenRun} oneLine={props.oneLine} />
      ))}
      {view.empty ? <EmptyProjectsCard onAddProject={props.onAddProject} /> : null}
      {view.groups.map((group) => (
        <ProjectSection
          key={group.id}
          group={group}
          order={order}
          renaming={renaming === group.id}
          limit={revealed[group.id]}
          rowOptions={rowOptions}
          onToggleFold={() => props.onToggleFold(group.id)}
          onToggleDone={props.onToggleDone}
          onNewTaskIn={props.onNewTaskIn}
          onProjectMenu={onProjectMenu}
          onRenameDone={(label) => {
            order.refocus(group.id)
            setRenaming(null)
            if (label !== undefined) onLook?.(group.id, { label })
          }}
          onRevealMore={(nextLimit) => setRevealed((was) => ({ ...was, [group.id]: nextLimit }))}
        />
      ))}
      {view.quietNote !== null ? (
        <p className="pj-quiet-note" data-testid="project-quiet-note">
          {view.quietNote}{" "}
          <button type="button" className="q-link" onClick={props.onShowAll}>
            Show all
          </button>
        </p>
      ) : null}
      <HiddenProjectsList
        hidden={view.hidden}
        open={hiddenOpen}
        onToggle={() => setHiddenOpen((was) => !was)}
        onLook={onLook}
      />
      {onLook !== undefined ? menu.node : null}
    </fieldset>
  )
}
