// Settings as the shell opens it, on the tab and the repository the address names.

import { Suspense } from "react"
import type { Project } from "./api.ts"
import { componentApi } from "./api-components.ts"
import { factoryApi } from "./api-factories.ts"
import { DemoSettings, Settings, type SettingsProps } from "./app-lazy-pages.tsx"
import type { AppRoutesProps } from "./app-route-props.ts"
import type { Route } from "./hooks.ts"

type SettingsAddress = Extract<Route, { view: "settings" }>

/** Each checkout a permission can be given for. */
const trustScopesOf = (projects: readonly Project[]) =>
  projects.flatMap((item) => {
    // A project record without checkouts (an older server, a bare fixture) still gets one scope.
    const paths = item.paths?.length ? item.paths : [""]
    return paths.map((checkoutPath, idx) => ({
      projectId: item.id,
      checkoutId: checkoutPath || item.id,
      label: paths.length > 1 ? `${item.name} (${idx + 1})` : item.name,
      checkoutPath,
    }))
  })

function memoryProjectOf(id: string | undefined, projects: readonly Project[]) {
  if (!id) return undefined
  return { id, name: projects.find((item) => item.id === id)?.name ?? id }
}

/** The repository and checkout Permissions opens for, when the address names one. */
function trustScopeOf({ project, checkout }: SettingsAddress): Pick<SettingsProps, "trustScope"> {
  if (!project) return {}
  return { trustScope: { projectId: project, ...(checkout ? { checkoutId: checkout } : {}) } }
}

export function AppSettingsRoute({ p }: { p: AppRoutesProps }) {
  const { route, config } = p
  if (route.view !== "settings" || config === null) return null
  const settings: Omit<SettingsProps, "factoryApi" | "componentApi"> = {
    config,
    identity: p.identity,
    licence: p.licence,
    onLicenceKey: p.licenceGate.activate,
    tab: route.tab,
    initialModelsAgent: route.modelAgent,
    initialMemoryLesson: route.memoryLesson,
    initialMemoryProject: memoryProjectOf(route.memoryProject, p.allProjects),
    onChange: p.saveSetting,
    subagents: p.subagents,
    api: p.api,
    trustScopes: trustScopesOf(p.allProjects),
    ...trustScopeOf(route),
    updates: p.updates,
    onCopy: p.onCopy,
  }
  return (
    <Suspense fallback={<p role="status">Loading settings…</p>}>
      {p.productionApi ? (
        <Settings {...settings} factoryApi={factoryApi} componentApi={componentApi} />
      ) : (
        <DemoSettings {...settings} />
      )}
    </Suspense>
  )
}
