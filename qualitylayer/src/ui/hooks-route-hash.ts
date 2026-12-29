import { isNativeAgent } from "../core/agents/ids.ts"
import type { Route } from "./hooks-route.ts"

type RouteOf<View extends Route["view"]> = Extract<Route, { view: View }>

/** The hash of its encoded segments and parameters; an absent one leaves no trace. */
function hashOf(
  segments: readonly (string | undefined)[],
  fields: Record<string, string | undefined> = {},
): string {
  const path = segments.filter((segment) => segment !== undefined).map(encodeURIComponent)
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) params.set(name, value)
  }
  const query = params.toString()
  return `#/${path.join("/")}${query ? `?${query}` : ""}`
}

function settingsHash(route: RouteOf<"settings">): string {
  const { tab, memoryProject, memoryLesson, modelAgent } = route
  if (tab === undefined) return "#/settings"
  const within: (string | undefined)[] = []
  if (tab === "memory" && memoryProject) within.push(memoryProject, memoryLesson || undefined)
  if (tab === "models" && isNativeAgent(modelAgent)) within.push(modelAgent)
  return hashOf(["settings", tab, ...within])
}

function taskHash(route: RouteOf<"task">): string {
  const { id, doc, at, query, focus, stageId, attemptId } = route
  return hashOf(["task", id, doc ?? undefined, doc === null ? undefined : at], {
    query,
    focus,
    stage: stageId,
    attempt: attemptId,
  })
}

function factoriesHash({ factoryId, project, tab, scope }: RouteOf<"factories">): string {
  const open = factoryId !== undefined
  // An empty project says that no repository holds it: the person's own, never one of that name.
  const nowhere = project === "" && open && !factoryId.startsWith("ql/")
  return hashOf(["factories", factoryId], {
    project: nowhere ? "" : project || undefined,
    tab: open && tab !== "blueprint" ? tab : undefined,
    scope: open ? undefined : scope || undefined,
  })
}

function boardHash(route: RouteOf<"board">): string {
  const project = route.project || undefined
  const card = (project && route.card) || undefined
  const segments = ["board", project, card]
  if (route.productOnly) return hashOf(segments, { from: "product" })
  if (route.inbox) return hashOf(segments, { tab: "inbox" })
  return hashOf(segments, { scope: route.all && card ? "all" : undefined })
}

function productHash({ project, tab, record }: RouteOf<"product">): string {
  return project === undefined
    ? "#/product"
    : hashOf(["product", project, tab, record || undefined])
}

function artifactHash({ project, file, at, query }: RouteOf<"artifact">): string {
  const search = query === undefined ? "" : `?query=${encodeURIComponent(query)}`
  return `${hashOf(["artifact", project, file, at])}${search}`
}

const HASHES: { [View in Route["view"]]: (route: RouteOf<View>) => string } = {
  home: () => "#/",
  setup: () => "#/setup",
  artifacts: () => "#/artifacts",
  settings: settingsHash,
  task: taskHash,
  factories: factoriesHash,
  board: boardHash,
  product: productHash,
  ask: ({ task, ask }) => hashOf(["ask", task, ask]),
  artifact: artifactHash,
}

export function routeHash(route: Route): string {
  return (HASHES[route.view] as (route: Route) => string)(route)
}
