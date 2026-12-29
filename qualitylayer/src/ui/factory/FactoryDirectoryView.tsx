// Reads the person's and the repositories' own factories for the directory.
import { useEffect, useState } from "react"
import type { FactoryBrowserApi, FactoryDiscoveryEntry } from "../../factory-contracts.ts"
import type { StartFactory } from "./FactoryCards.tsx"
import { FactoryDirectory } from "./FactoryDirectory.tsx"
import type { FactoryProject } from "./FactoryPage.tsx"
import { errorWords } from "./factory-format.ts"

export function FactoryDirectoryView({
  api,
  scope,
  projects,
  builtins,
  defaultFor,
  onScope,
  onOpen,
  onNewFactory,
  onCopy,
  onAsk,
  onNewTask,
}: {
  api: FactoryBrowserApi
  scope: string
  projects: readonly FactoryProject[]
  builtins: readonly FactoryDiscoveryEntry[]
  defaultFor: (projectId: string) => string
  onScope: (scope: string) => void
  onOpen: (factoryId: string, projectId?: string, tab?: "runs") => void
  onNewFactory: (projectId?: string, template?: string) => void
  onNewTask?: StartFactory
  onCopy: (entry: FactoryDiscoveryEntry) => void
  onAsk: (entry: FactoryDiscoveryEntry) => void
}) {
  const [repoFactories, setRepoFactories] = useState<readonly FactoryDiscoveryEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [epoch, setEpoch] = useState(0)

  // biome-ignore lint/correctness/useExhaustiveDependencies: epoch re-runs the load on Retry
  useEffect(() => {
    let live = true
    setLoading(true)
    api
      .list("all")
      .then((listed) => {
        if (!live) return
        setRepoFactories(listed.factories.filter((f) => !f.builtIn && (f.personal || f.projectId)))
        setError(null)
      })
      .catch((err) => live && setError(errorWords(err, "Could not list factories.")))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [api, epoch])

  return (
    <FactoryDirectory
      scope={scope}
      projects={projects}
      builtins={builtins}
      repoFactories={repoFactories}
      defaultFor={defaultFor}
      loading={loading}
      error={error}
      onScope={onScope}
      onOpen={onOpen}
      onNewFactory={onNewFactory}
      onCopy={onCopy}
      onAsk={onAsk}
      {...(onNewTask ? { onNewTask } : {})}
      onRetry={() => setEpoch((n) => n + 1)}
    />
  )
}
