// Settings as the shell opens it, on the tab and the repository the address names.

import { Suspense } from "react"
import type { Project } from "./api.ts"
import { factoryApi } from "./api-factories.ts"
import { DemoSettings, Settings, type SettingsProps } from "./app-lazy-pages.tsx"
import type { AppRoutesProps } from "./app-route-props.ts"

function memoryProjectOf(id: string | undefined, projects: readonly Project[]) {
  if (!id) return undefined
  return { id, name: projects.find((item) => item.id === id)?.name ?? id }
}

export function AppSettingsRoute({ p }: { p: AppRoutesProps }) {
  const { route, config } = p
  if (route.view !== "settings" || config === null) return null
  const settings: Omit<SettingsProps, "factoryApi"> = {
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
    projectId: p.allProjects[0]?.id,
    updates: p.updates,
    onCopy: p.onCopy,
  }
  return (
    <Suspense fallback={<p role="status">Loading settings…</p>}>
      {p.productionApi ? (
        <Settings {...settings} factoryApi={factoryApi} />
      ) : (
        <DemoSettings {...settings} />
      )}
    </Suspense>
  )
}
