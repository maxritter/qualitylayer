import { isNativeAgent, type NativeAgent } from "../core/agents/ids.ts"
import { NAMES } from "../core/docs/names.ts"

export { routeHash } from "./hooks-route-hash.ts"

const FACTORY_TABS = ["blueprint", "runs", "automations", "definition"] as const
export type FactoryStudioTab = (typeof FACTORY_TABS)[number]

const FOCUS_SURFACES = ["terminal", "conversation", "plan", "verify", "factory-stage"] as const
export type TaskFocusSurface = (typeof FOCUS_SURFACES)[number]

const PRODUCT_TABS = ["prd", "brief", "personas", "design", "research", "makekit"] as const

export type Route =
  | { view: "home" }
  | {
      view: "settings"
      tab?: string
      memoryProject?: string
      memoryLesson?: string
      modelAgent?: NativeAgent
    }
  | {
      view: "task"
      id: string
      doc: string | null
      at?: string
      query?: string
      focus?: TaskFocusSurface
      /** Viewed factory stage (strictly separated from executingStageId). */
      stageId?: string
      /** Viewed factory attempt (strictly separated from executingAttemptId). */
      attemptId?: string
    }
  | { view: "artifacts" }
  | {
      view: "factories"
      factoryId?: string
      project?: string
      /** Studio view of the open factory; Blueprint when absent. */
      tab?: FactoryStudioTab
      /** Directory scope: "all", "builtin" or a project ID. */
      scope?: string
    }
  | {
      view: "board"
      project?: string
      card?: string
      productOnly?: boolean
      inbox?: boolean
      /** The card is open over All projects, not over its project's own board. */
      all?: boolean
    }
  | {
      view: "product"
      project?: string
      tab?: (typeof PRODUCT_TABS)[number]
      record?: string
    }
  | { view: "artifact"; project: string; file: string; at?: string; query?: string }
  | { view: "ask"; task: string; ask: string }
  | { view: "setup" }

const STEP_VIEWS: Record<string, string | undefined> = Object.assign(Object.create(null), {
  plan: NAMES.plan,
  implement: "checkpoint",
  verify: "verify",
})

const home = (): Route => ({ view: "home" })

/** The value when it is one of the listed ones. */
function oneOf<T extends string>(values: readonly T[], value: string | null | undefined) {
  return values.find((known) => known === value)
}

/** The fields that carry a value, so an absent one leaves no key on the route. */
function present<T extends object>(fields: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>
  }
}

function parseSettingsParts([, tab, sub, lesson]: string[]): Route {
  if (tab === undefined) return { view: "settings" }
  const nativeAgent = (tab === "models" || tab === "agents") && isNativeAgent(sub) ? sub : undefined
  const memory = tab === "memory" && sub ? { memoryProject: sub, memoryLesson: lesson } : {}
  return {
    view: "settings",
    tab: tab === "agents" && nativeAgent !== undefined ? "models" : tab,
    ...present({ ...memory, modelAgent: nativeAgent }),
  }
}

/** Built-in IDs also arrive unencoded: #/factories/ql/standard or #/factories/<project>/ql/standard. */
function parseFactoriesParts([, second, third, fourth]: string[]): Route {
  if (second === undefined) return { view: "factories" }
  if (third === undefined) return { view: "factories", factoryId: second }
  if (second === "ql") return { view: "factories", factoryId: `${second}/${third}` }
  const factoryId = third === "ql" && fourth !== undefined ? `${third}/${fourth}` : third
  return { view: "factories", project: second, factoryId }
}

function parseProductParts([, project, tab, record]: string[]): Route {
  return { view: "product", ...present({ project, tab: oneOf(PRODUCT_TABS, tab), record }) }
}

function parseArtifactParts([, project, file, at]: string[]): Route {
  if (project === undefined || file === undefined) return home()
  return { view: "artifact", project, file, ...present({ at }) }
}

function parseStepParts([, id, step]: string[]): Route {
  const doc = step === undefined ? null : STEP_VIEWS[step]
  return id === undefined || doc === undefined ? home() : { view: "task", id, doc }
}

function parseTaskParts([, id, doc, at]: string[]): Route {
  return id === undefined ? home() : { view: "task", id, doc: doc ?? null, ...present({ at }) }
}

const PATH_PARSERS = new Map<string | undefined, (parts: string[]) => Route>([
  ["setup", () => ({ view: "setup" })],
  ["artifacts", () => ({ view: "artifacts" })],
  ["factories", parseFactoriesParts],
  ["board", ([, project, card]) => ({ view: "board", project, card })],
  ["product", parseProductParts],
  ["artifact", parseArtifactParts],
  ["settings", parseSettingsParts],
  ["step", parseStepParts],
  ["task", parseTaskParts],
])

function parsePath(path: string): Route {
  try {
    const parts = path.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent)
    return PATH_PARSERS.get(parts[0])?.(parts) ?? home()
  } catch {
    return home()
  }
}

/** A trimmed parameter; blank or longer than its limit reads as absent. */
function textParam(params: URLSearchParams, name: string, limit = Number.POSITIVE_INFINITY) {
  const value = params.get(name)?.trim()
  return value && value.length <= limit ? value : undefined
}

function queryParam(params: URLSearchParams): string | undefined {
  const query = params.get("query")
  return query !== null && query.length <= 2048 ? query : undefined
}

function withBoardParams(route: Extract<Route, { view: "board" }>, params: URLSearchParams): Route {
  if (params.get("from") === "product") return { ...route, productOnly: true }
  if (params.get("tab") === "inbox") return { ...route, inbox: true }
  const overAll = route.project && route.card && params.get("scope") === "all"
  return overAll ? { ...route, all: true } : route
}

function withParams(route: Route, params: URLSearchParams): Route {
  switch (route.view) {
    case "board":
      return withBoardParams(route, params)
    case "task":
      return {
        ...route,
        ...present({
          query: queryParam(params),
          focus: oneOf(FOCUS_SURFACES, params.get("focus")),
          stageId: textParam(params, "stage", 128),
          attemptId: textParam(params, "attempt", 128),
        }),
      }
    case "factories":
      return {
        ...route,
        ...present({
          project: params.get("project") === "" ? "" : textParam(params, "project"),
          tab: oneOf(FACTORY_TABS, params.get("tab")),
          scope: textParam(params, "scope", 256),
        }),
      }
    default:
      return route.view === "artifact"
        ? { ...route, ...present({ query: queryParam(params) }) }
        : route
  }
}

export function parseRoute(hash: string): Route {
  const mark = hash.indexOf("?")
  if (mark === -1) return parsePath(hash)
  return withParams(parsePath(hash.slice(0, mark)), new URLSearchParams(hash.slice(mark + 1)))
}
