import { useCallback, useEffect, useRef, useState } from "react"
import type { MakekitRecent, ProductLibraryStatus } from "../../core/product/library-types.ts"
import type { Project } from "../api.ts"
import type { ProductDesignClient } from "../api-product.ts"
import { ApiError } from "../http.ts"
import { errorText } from "./error-text.ts"
import type { Target } from "./ProductLibraryDialogs.tsx"

export function loadStatus(
  client: ProductDesignClient,
  projectId: string,
): Promise<ProductLibraryStatus> {
  if (!client.productLibrary) return Promise.reject(new Error("Product management is unavailable."))
  return client.productLibrary(projectId)
}

/** Every project's product and the recent MakeKit folders, read while no product is open. */
export function useLibraryItems({
  active,
  client,
  makekitAvailable,
  projects,
}: {
  active?: string
  client: ProductDesignClient
  makekitAvailable: boolean
  projects: Project[]
}) {
  const [recent, setRecent] = useState<MakekitRecent[]>([])
  const [targets, setTargets] = useState<Target[]>([])
  const [loading, setLoading] = useState(!active)
  const [loadError, setLoadError] = useState(false)
  const [version, setVersion] = useState(0)
  const refresh = useCallback(() => setVersion((n) => n + 1), [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: version explicitly reloads product status and recent folders
  useEffect(() => {
    if (active) return
    let cancelled = false
    setLoading(true)
    setLoadError(false)
    void Promise.all([
      Promise.allSettled(
        projects.map(async (project) => ({
          project,
          status: await loadStatus(client, project.id),
        })),
      ),
      Promise.allSettled([
        (makekitAvailable ? client.recentMakekit?.() : undefined) ?? Promise.resolve([]),
      ]),
    ]).then(([answers, [folders]]) => {
      if (cancelled) return
      setTargets(answers.flatMap((answer) => (answer.status === "fulfilled" ? [answer.value] : [])))
      setRecent(folders?.status === "fulfilled" ? folders.value : [])
      setLoadError(
        answers.some((answer) => answer.status === "rejected") || folders?.status === "rejected",
      )
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [active, client, makekitAvailable, projects, version])

  const known = (target: Target) =>
    setTargets((current) => [
      ...current.filter((item) => item.project.id !== target.project.id),
      target,
    ])
  return { recent, setRecent, targets, known, loading, loadError, refresh }
}

/** The server refused because the product changed since it was read. */
function isStale(cause: unknown): cause is ApiError {
  return (
    cause instanceof ApiError &&
    (cause.status === 409 || (cause.code === "held" && /\bchanged\b/i.test(cause.message)))
  )
}

/** Runs one action at a time and says why it failed; a stale one also starts over. */
export function useLibraryRun(startOver: () => void) {
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  function hold(next: boolean) {
    pending.current = next
    setBusy(next)
  }

  async function run(action: () => Promise<void>) {
    if (pending.current) return
    setError("")
    hold(true)
    try {
      await action()
    } catch (cause) {
      if (isStale(cause)) {
        startOver()
        setError(`${cause.message} Open the product again to review the current changes.`)
      } else {
        setError(errorText(cause))
      }
    } finally {
      hold(false)
    }
  }
  return { busy, error, setError, hold, run: (action: () => Promise<void>) => void run(action) }
}
