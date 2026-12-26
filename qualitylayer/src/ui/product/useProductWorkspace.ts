import { useCallback, useEffect, useRef, useState } from "react"
import type { Project } from "../api.ts"
import type { ProductDesignClient, ProductWorkspaceResponse } from "../api-product.ts"
import { useEventCount } from "../hooks-stream.ts"
import { ApiError } from "../http.ts"
import { errorText } from "./error-text.ts"
import {
  type ActionCtx,
  doCheck,
  doImport,
  doInit,
  doStartStory,
  doSyncAgent,
  doSyncPrd,
  doUpdateDoc,
  type ProductNotice,
  runSafe,
} from "./workspace-actions.ts"

export type { ProductNotice }

/** Reads the product again shortly after a file or an artifact changed. */
function useChangeReload(reload: () => void) {
  const files = useEventCount("files")
  const artifacts = useEventCount("artifacts")
  const lastChange = useRef({ files, artifacts })
  useEffect(() => {
    if (lastChange.current.files === files && lastChange.current.artifacts === artifacts) return
    const timer = setTimeout(() => {
      lastChange.current = { files, artifacts }
      reload()
    }, 120)
    return () => clearTimeout(timer)
  }, [files, artifacts, reload])
}

type WorkspaceInput = {
  projects: Project[]
  activeProjectId: string
  client: ProductDesignClient
  initialData?: ProductWorkspaceResponse
}

/** Starts reads of the open project's product; `current` says a read is still the newest one. */
function useNewestRead(activeProjectId: string) {
  const project = useRef(activeProjectId)
  project.current = activeProjectId
  const pending = useRef<AbortController | null>(null)
  const cancel = useCallback(() => pending.current?.abort(), [])
  const begin = useCallback(() => {
    if (!activeProjectId || project.current !== activeProjectId) return
    cancel()
    const request = new AbortController()
    pending.current = request
    const current = () => !request.signal.aborted && project.current === activeProjectId
    return { signal: request.signal, current }
  }, [activeProjectId, cancel])
  return { begin, cancel }
}

/** What a read changes on the page; a background one stays quiet unless the server refused it. */
async function readProduct(
  client: ProductDesignClient,
  project: string,
  { signal, background }: { signal: AbortSignal; background: boolean },
): Promise<{ data?: ProductWorkspaceResponse | null; error?: string | null }> {
  try {
    return { data: await client.getProduct(project, signal), error: null }
  } catch (cause) {
    const refused = cause instanceof ApiError
    return {
      error: background && !refused ? undefined : errorText(cause),
      data: refused && cause.code === "not_owner" ? null : undefined,
    }
  }
}

/** The product's data; only the newest read for the open project counts. */
function useProductData({ activeProjectId, client, initialData }: WorkspaceInput) {
  const [data, setData] = useState<ProductWorkspaceResponse | null>(initialData ?? null)
  const [loading, setLoading] = useState(initialData === undefined && activeProjectId !== "")
  const [error, setError] = useState<string | null>(null)
  const { begin, cancel } = useNewestRead(activeProjectId)
  const reload = useCallback(
    async (background = false) => {
      const read = begin()
      if (!read) return
      if (!background) {
        setLoading(true)
        setError(null)
      }
      const { signal, current } = read
      const answer = await readProduct(client, activeProjectId, { signal, background })
      if (!current()) return
      if (answer.data !== undefined) setData(answer.data)
      if (answer.error !== undefined) setError(answer.error)
      setLoading(false)
    },
    [activeProjectId, client, begin],
  )

  useEffect(() => {
    if (initialData !== undefined) {
      setData(initialData)
      setLoading(false)
      return
    }
    void reload()
    return cancel
  }, [initialData, reload, cancel])
  return { data, loading, error, setError, reload }
}

export function useProductWorkspace(input: WorkspaceInput) {
  const { projects, activeProjectId, client, initialData } = input
  const { data, loading, error, setError, reload } = useProductData(input)
  const [notice, showNotice] = useState<ProductNotice | null>(null)
  const setNotice = (
    text: string,
    tone: ProductNotice["tone"] = "pass",
    details?: ProductNotice["details"],
  ) => showNotice({ text, tone, details })
  const [busyStory, setBusyStory] = useState<string | null>(null)
  const shown = data?.projectId === activeProjectId ? data : null
  const refresh = useCallback(() => void reload(true), [reload])

  const sourceIdentity = shown?.initialized ? shown.linkedSource?.identity : undefined
  useEffect(() => {
    if (!sourceIdentity || initialData) return
    const stop = client.watchProductSource?.(activeProjectId, refresh)
    window.addEventListener("focus", refresh)
    return () => {
      stop?.()
      window.removeEventListener("focus", refresh)
    }
  }, [sourceIdentity, initialData, client, activeProjectId, refresh])

  useChangeReload(
    useCallback(() => {
      if (!initialData) refresh()
    }, [initialData, refresh]),
  )

  const hasDesign =
    !!shown?.initialized && !!(shown.linkedSource || shown.product.defaultDesignArtifact)
  const ctx = { activeProjectId, client, projects, hasDesign, setNotice, setError, reload }
  const act = (action: (ctx: ActionCtx) => Promise<void>) => runSafe(ctx, () => action(ctx))

  return {
    data: shown,
    reload,
    loading,
    error,
    notice,
    busyStory,
    setError,
    setNotice,
    clearNotice: () => showNotice(null),
    runAction: (fn: () => Promise<void>) => runSafe(ctx, fn),
    handleInit: () => act(doInit),
    handleImportMakekit: (sourceDir: string) => act((c) => doImport(c, sourceDir)),
    handleStartStory: (storyId: string) => doStartStory(ctx, storyId, setBusyStory),
    handleSyncPrd: () => act(doSyncPrd),
    handleCheck: () => act(doCheck),
    handleSaveBrief: async (brief: string, ifMatch: string) => {
      showNotice(null)
      setError(null)
      try {
        await doUpdateDoc(ctx, { brief, ifMatch })
        return true
      } catch (cause) {
        setError(errorText(cause))
        return false
      }
    },
    handleAddDesignRule: (designRules: string, ifMatch: string) =>
      act((c) => doUpdateDoc(c, { designRules, ifMatch })),
    handleSyncAgent: () => {
      showNotice(null)
      return act(doSyncAgent)
    },
  }
}
