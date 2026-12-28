// The Factories page as the shell opens it: the directory, or one factory in the Studio.

import { Suspense } from "react"
import { STANDARD_FACTORY_ID } from "../factory-contracts.ts"
import type { TaskSummary } from "./api.ts"
import { factoryApi, factoryDraftApi, standardDefaultsApi } from "./api-factories.ts"
import { DemoFactoryPage, FactoryPage, type FactoryPageProps } from "./app-lazy-pages.tsx"
import type { AppRoutesProps } from "./app-route-props.ts"
import { renderPreview } from "./components-protocol/index.ts"
import type { Route } from "./hooks.ts"
import { runStandings } from "./run-standing.ts"

type FactoriesRouteAddress = Extract<Route, { view: "factories" }>

/**
 * Built-in blueprints and the directory need no repository; a repository factory does. Only a
 * repository factory reached without one falls back to the selected or first project.
 */
function factoryProject(p: AppRoutesProps, route: FactoriesRouteAddress): string {
  if (route.project !== undefined) return route.project
  const needsProject = route.factoryId !== undefined && !route.factoryId.startsWith("ql/")
  return (needsProject ? p.project || p.allProjects[0]?.id : undefined) ?? ""
}

/** Moves when a run of this factory does. */
const runsRevision = (tasks: readonly TaskSummary[], factoryId: string | undefined): string =>
  JSON.stringify(
    tasks
      .filter((task) => task.runId && task.factoryId === factoryId)
      .map((task) => [task.runId, task.stage, task.action, task.iterations, task.gate?.decision]),
  )

export function FactoriesRoute({ p, route }: { p: AppRoutesProps; route: FactoriesRouteAddress }) {
  const factoryDefaults = p.config?.defaultFactory
  const page: Omit<FactoryPageProps, "api"> = {
    runsRevision: runsRevision(p.allTasks, route.factoryId),
    standings: runStandings(p.allTasks, p.runs?.runs ?? []),
    projectId: factoryProject(p, route),
    projectGuessed: route.project === undefined,
    ...(route.factoryId !== undefined ? { initialFactoryId: route.factoryId } : {}),
    ...(route.tab ? { tab: route.tab } : {}),
    ...(route.scope ? { scope: route.scope } : {}),
    showDirectory: true,
    projects: p.allProjects.map((item) => ({
      id: item.id,
      name: item.name,
      ...(item.paths[0] ? { checkoutId: item.paths[0] } : {}),
    })),
    defaultFor: (id) =>
      factoryDefaults?.projects?.[id] ?? factoryDefaults?.default ?? STANDARD_FACTORY_ID,
    renderComponent: (section) => renderPreview(section, { theme: p.theme }),
    onNavigate: (next, replace) => p.go({ view: "factories", ...next }, replace),
    onOpenTask: (id) => p.go({ view: "task", id, doc: null }),
    onNewTask: p.openNewTaskWith,
    agents: { config: p.config ?? null, installed: p.subagents ?? null },
    onConfig: p.changeConfig,
  }
  return (
    <Suspense fallback={<p role="status">Loading factories…</p>}>
      {p.productionApi ? (
        <FactoryPage
          {...page}
          api={factoryApi}
          defaultsApi={standardDefaultsApi}
          draftApi={factoryDraftApi}
        />
      ) : (
        <DemoFactoryPage {...page} />
      )}
    </Suspense>
  )
}
