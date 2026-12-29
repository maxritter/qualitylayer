// Everything the server says of the open factory: its definition, what this computer still needs, its
// automations, the components of its repository and its runs.
import { useCallback, useEffect, useRef, useState } from "react"
import { personalDir } from "../../../core/factory/personal-dir.ts"
import type {
  ComponentDescriptor,
  FactoryBrowserApi,
  FactoryRef,
  FactoryRunRow,
  FactorySpec,
  FactoryTeammateReadiness,
  LocalAutomationRuntimeState,
} from "../../../factory-contracts.ts"
import { errorWords } from "../factory-format.ts"
import { latestRead } from "./latest-read.ts"
import { settle } from "./settle.ts"
import { useFactoryReset } from "./use-factory-reset.ts"

/** What a read of the open factory needs, and where it reports. */
export type FactorySource = {
  api: FactoryBrowserApi
  activeRef: FactoryRef
  /** The factory is one of the repository's; nothing is read before that is known. */
  ready: boolean
  setError: (message: string | null) => void
}

async function readFactory(api: FactoryBrowserApi, ref: FactoryRef) {
  const { projectId, checkoutId } = ref
  const noComponents = { components: [], catalogDigest: "" }
  const read = api.get(ref)
  // A personal factory has its own components, and its definition says that it is one.
  const listed = () =>
    read.then(({ spec }) => {
      const personal = personalDir(spec.relDir)
      return api.components.list({ projectId, checkoutId, ...(personal ? { personal } : {}) })
    })
  const [detail, automations, components] = await Promise.all([
    read,
    // Automations and components belong to a repository; built-ins have none here.
    projectId ? settle(api.automations(ref), { items: [] }) : { items: [] },
    projectId ? settle(listed(), noComponents) : noComponents,
  ])
  return { detail, automations, components }
}

export function useFactoryDetail(
  { api, activeRef, ready, setError }: FactorySource,
  setLoading: (loading: boolean) => void,
) {
  const [spec, setSpec] = useState<FactorySpec | null>(null)
  const [readiness, setReadiness] = useState<FactoryTeammateReadiness | null>(null)
  const [treeDigest, setTreeDigest] = useState("")
  const [automations, setAutomations] = useState<readonly LocalAutomationRuntimeState[]>([])
  const [components, setComponents] = useState<readonly ComponentDescriptor[]>([])
  const reqRef = useRef(0)

  const refresh = useCallback(
    async (ref: FactoryRef) => {
      setError(null)
      await latestRead(reqRef, {
        read: () => readFactory(api, ref),
        done: (read) => {
          setSpec(read.detail.spec)
          setReadiness(read.detail.readiness)
          setTreeDigest(read.detail.treeDigest)
          setAutomations(read.automations.items)
          setComponents(read.components.components)
        },
        failed: (err) => setError(errorWords(err, "Could not load factory.")),
        setLoading,
      })
    },
    [api, setError, setLoading],
  )

  useFactoryReset(activeRef, () => {
    reqRef.current += 1
    setError(null)
    // A built-in factory is the same one for another repository: it stays on the page while that is read.
    if (spec?.builtIn && spec.id === activeRef.factoryId) return
    setSpec(null)
    setReadiness(null)
  })

  useEffect(() => {
    if (ready) void refresh(activeRef)
  }, [activeRef, ready, refresh])

  return {
    spec,
    setSpec,
    readiness,
    setReadiness,
    treeDigest,
    setTreeDigest,
    automations,
    setAutomations,
    components,
    refresh,
  }
}

export type FactoryDetail = ReturnType<typeof useFactoryDetail>

/** The factory's runs, read again with the App's task updates instead of by polling. */
export function useFactoryRuns(
  { api, activeRef, ready }: FactorySource,
  runsRevision: string | undefined,
): readonly FactoryRunRow[] {
  const [runs, setRuns] = useState<readonly FactoryRunRow[]>([])

  useFactoryReset(activeRef, () => setRuns([]))

  // biome-ignore lint/correctness/useExhaustiveDependencies: runsRevision invalidates the run list
  useEffect(() => {
    if (!ready) return
    let current = true
    void settle(api.runs(activeRef), { runs: [] }).then((data) => {
      if (current) setRuns(data.runs)
    })
    return () => {
      current = false
    }
  }, [activeRef, ready, api, runsRevision])

  return runs
}
