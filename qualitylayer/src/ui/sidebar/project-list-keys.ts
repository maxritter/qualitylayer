import { toast } from "sonner"
import type { LookPatch } from "../../core/project-look.ts"
import type { TaskSummary } from "../api.ts"
import type { RunWindow } from "../run-context.tsx"
import { runTaskId } from "../runs-api.ts"
import type { ProjectGroup } from "./project-model.ts"

/** What the keys need of a project in a list. */
export type KeyedProject = Pick<ProjectGroup, "id" | "folded">

/** The element for one project's header toggle, in the list `root`. */
export function toggleOf(root: HTMLElement | null, id: string): HTMLElement | null {
  const all = root?.querySelectorAll<HTMLElement>("[data-proj]") ?? []
  return Array.from(all).find((el) => el.getAttribute("data-proj") === id) ?? null
}

export function copyFolderPath(groups: readonly ProjectGroup[], id: string): void {
  const folder = groups.find((g) => g.id === id)?.folder ?? ""
  if (folder === "") return
  const done = navigator.clipboard?.writeText(folder)
  if (done === undefined) {
    toast.error("Could not copy. Press ⌘C instead.")
    return
  }
  done.then(
    () => toast.success(`Copied ${folder}`),
    () => toast.error("Could not copy. Press ⌘C instead."),
  )
}

/** Hides a project from every list that shows projects, and says where it comes back. */
export function hideProject(
  onLook: (id: string, patch: LookPatch) => void,
  id: string,
  label: string,
): void {
  onLook(id, { hidden: true })
  toast.success(`${label} is hidden. Hidden projects at the bottom bring it back.`)
}

const CLOSED_RUN_STAGES = new Set(["shipped", "abandoned", "deleted"])

export function strayRunsOf(
  runs: readonly RunWindow[],
  tasks: readonly TaskSummary[],
  showRuns: boolean,
): RunWindow[] {
  if (!showRuns) return []
  const taskProject = new Map(tasks.map((t) => [t.id, t.project]))
  // Named tasks keep their own navigation row; only windows without one need a separate row.
  return runs.filter((run) => {
    if (run.taskLifecycle?.archived || CLOSED_RUN_STAGES.has(run.taskLifecycle?.stage ?? ""))
      return false
    const task = runTaskId(run)
    return task === undefined || !taskProject.has(task)
  })
}

function focusAdjacentNavItem(
  list: HTMLElement,
  target: HTMLElement,
  direction: -1 | 1,
  event: React.KeyboardEvent,
): void {
  const items = Array.from(list.querySelectorAll<HTMLElement>("[data-nav]"))
  // An outer [data-nav] (the App's grid) is not a row of this list.
  const nav = target.closest<HTMLElement>("[data-nav]")
  const here =
    (nav && list.contains(nav) ? nav : null) ??
    // The task toggle of a live row sits beside its row: arrows move on from the row.
    target.closest(".ses-card")?.querySelector<HTMLElement>("[data-nav]") ??
    target.closest(".pj-head")?.querySelector<HTMLElement>("[data-nav]")
  const at = here ? items.indexOf(here) : -1
  if (at === -1) return
  const next = items[Math.max(0, Math.min(items.length - 1, at + direction))]
  event.preventDefault()
  next?.focus()
}

function handleHorizontalFold(args: {
  event: React.KeyboardEvent
  project: string | null
  groups: readonly KeyedProject[]
  onToggleFold: (id: string) => void
}): void {
  const { event, project, groups, onToggleFold } = args
  if ((event.key !== "ArrowLeft" && event.key !== "ArrowRight") || project === null) return
  const group = groups.find((g) => g.id === project)
  if (group === undefined) return
  event.preventDefault()
  // ← folds, → unfolds; the key never undoes itself.
  if (group.folded !== (event.key === "ArrowLeft")) onToggleFold(project)
}

export function handleProjectListKeyDown(args: {
  event: React.KeyboardEvent
  list: HTMLElement | null
  groups: readonly KeyedProject[]
  onMove: (id: string, step: -1 | 1) => void
  onToggleFold: (id: string) => void
}): void {
  const { event, list, groups, onMove, onToggleFold } = args
  const target = event.target as HTMLElement
  // The menus are drawn elsewhere in the page but belong to this tree: only the list's own keys count.
  if (list === null || !list.contains(target) || target.closest("input, textarea")) return
  if (event.metaKey || event.ctrlKey || event.shiftKey) return
  const project = target.getAttribute("data-proj")
  const vertical = event.key === "ArrowUp" || event.key === "ArrowDown"
  if (event.altKey) {
    if (vertical && project !== null) {
      event.preventDefault()
      onMove(project, event.key === "ArrowUp" ? -1 : 1)
    }
    return
  }
  if (vertical) {
    focusAdjacentNavItem(list, target, event.key === "ArrowDown" ? 1 : -1, event)
    return
  }
  handleHorizontalFold({ event, project, groups, onToggleFold })
}
