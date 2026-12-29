// The folder a new factory is written to: which names its repository already has, and what the
// dialogs say about the one the person typed.
import { CircleCheckIcon, FolderIcon, TriangleAlertIcon } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import type { FactoryBrowserApi, FactoryDiscoveryEntry } from "../../factory-contracts.ts"
import { ApiError } from "../http.ts"

export const NAME_TAKEN = "A factory with this name already exists there. Nothing was overwritten."

export const isNameTaken = (err: unknown): boolean => err instanceof ApiError && err.status === 409

const folderName = ({ relDir, id }: FactoryDiscoveryEntry): string =>
  (relDir ?? id).split("/").pop() ?? id

/** The folder names a repository's own factories use, read again for every repository. The person's take none there. */
export function useTakenNames(
  api: FactoryBrowserApi,
  projectId: string,
  checkoutId: string | undefined,
) {
  const [taken, setTaken] = useState<ReadonlySet<string>>(new Set())
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    if (!projectId) return
    let live = true
    setChecking(true)
    api
      .list(projectId, checkoutId)
      .then((res) => {
        if (live)
          setTaken(new Set(res.factories.filter((f) => !f.builtIn && !f.personal).map(folderName)))
      })
      .catch(() => live && setTaken(new Set()))
      .finally(() => live && setChecking(false))
    return () => {
      live = false
    }
  }, [api, projectId, checkoutId])

  const markTaken = useCallback((name: string) => setTaken((prev) => new Set([...prev, name])), [])
  return { taken, checking, markTaken }
}

function NameState({ checking, problem }: { checking: boolean; problem: string | null }) {
  if (checking) return <span className="fac-dim">Checking…</span>
  if (problem)
    return (
      <span className="fac-warn">
        <TriangleAlertIcon size={13} aria-hidden="true" />
        {problem}
      </span>
    )
  return (
    <span className="fac-ok">
      <CircleCheckIcon size={13} aria-hidden="true" />
      New folder
    </span>
  )
}

/** The exact folder that will be written, and whether it is free. */
export function FactoryTarget({
  name,
  checking,
  problem,
  testId,
}: {
  name: string
  checking: boolean
  problem: string | null
  testId: string
}) {
  return (
    <div className="fac-loc" data-testid={testId}>
      <FolderIcon size={13} aria-hidden="true" />
      <code>{`.qualitylayer/factories/${name || "…"}/`}</code>
      <NameState checking={checking} problem={problem} />
    </div>
  )
}
