import type { Config } from "./api.ts"
import type { Route } from "./hooks.ts"
import type { Need } from "./model.ts"
import type { StoredWidth } from "./Resizer.tsx"

export const NAV_MIN = 900
export const MIDDLE_MIN = 520
export const SLOT_MIN = 1100
export const TASK_RAIL = 52
export const DETAIL_VIEWS: ReadonlySet<string> = new Set(["task", "artifact"])

export type Panel = "auto" | "open" | "closed"
export const PANELS: Panel[] = ["auto", "open", "closed"]
export const NEEDS: Need[] = ["", "you", "running", "shipped"]

export function navShown(
  route: Route,
  compact: boolean,
  fullScreen: boolean,
  nav: Panel,
  width: number,
) {
  if (route.view === "settings" && !compact) return true
  const from = DETAIL_VIEWS.has(route.view) ? SLOT_MIN : NAV_MIN
  return !fullScreen && (nav === "open" || (nav === "auto" && width >= from))
}

export function railShown(route: Route, compact: boolean, fullScreen: boolean, navOpen: boolean) {
  if (compact || navOpen) return false
  return !fullScreen && route.view !== "settings"
}

export const navResizeLabel = (route: Route) =>
  route.view === "settings" ? "Resize the sidebar" : "Resize the task list"

export function routeScopeOf(route: Route, taskArtifactFile: string | null): string {
  if (route.view === "task")
    return `task:${route.id}${taskArtifactFile ? `:artifact:${taskArtifactFile}` : ""}`
  if (route.view === "artifact") return `artifact:${route.project}:${route.file}`
  if (route.view === "product") return `product:${route.project ?? "default"}`
  return route.view
}

export function computePanelBounds(opts: {
  routeView: Route["view"]
  compact: boolean
  width: number
  navOpen: boolean
  taskRail: boolean
  railOpen: boolean
  navSize: StoredWidth
  railSize: StoredWidth
}) {
  const { routeView, compact, width, navOpen, taskRail, railOpen, navSize, railSize } = opts
  const railRoom =
    railOpen && !compact && routeView === "task"
      ? Math.min(railSize.width, Math.max(0, width - navSize.min - MIDDLE_MIN))
      : 0
  const navMax = Math.max(navSize.min, width - railRoom - MIDDLE_MIN)
  const navWidth = Math.min(navSize.width, navMax)
  const railMax = Math.max(
    compact ? railSize.min : 0,
    width - (navOpen ? navWidth : taskRail ? TASK_RAIL : 0) - MIDDLE_MIN,
  )
  const railFit: StoredWidth = {
    ...railSize,
    width: Math.min(railSize.width, railMax),
    min: Math.min(railSize.min, railMax),
    max: railMax,
    setWidth: (next: number) => railSize.setWidth(Math.min(next, railMax)),
  }
  return { navMax, navWidth, railFit }
}

export function isScrollMemoryReady(
  route: Route,
  openTaskLoaded: boolean,
  config: Config | null,
  firstRead: boolean,
): boolean {
  if (route.view === "task") return openTaskLoaded
  if (route.view === "settings") return config !== null
  if (route.view === "home") return !firstRead
  return true
}

/** Which step a task's own address shows, and whether the route names no place inside its page. */
export function taskPageOf(route: Route, stage: string | null): [stage: string, fromTop: boolean] {
  if (route.view !== "task") return ["", false]
  const named = route.doc !== null || route.stageId !== undefined
  const place = route.at ?? route.query ?? route.focus
  return [named ? "" : (stage ?? ""), place === undefined]
}

export function attachTerminalKeyGuard(root: HTMLDivElement | null) {
  if (!root) return
  const key = (event: KeyboardEvent) => {
    if (
      event.target instanceof Element &&
      event.target.closest(".q-run-terminal") &&
      !(event.ctrlKey && event.code === "Backquote")
    )
      event.stopPropagation()
  }
  root.addEventListener("keydown", key)
  return () => root.removeEventListener("keydown", key)
}
