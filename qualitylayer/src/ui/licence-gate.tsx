// Whether work may start, for the page: what the licence itself says, and what a refused request said.
// Reading stays open, so the App keeps its sidebar and every page; Home gives its place to the card,
// a new task leads there, and work refused on another page shows the same card over that page.

import { type ReactNode, useCallback, useEffect, useState } from "react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import type { Api, Licence } from "./api.ts"
import type { Query } from "./hooks-query.ts"
import { onLicenceRefused } from "./http.ts"
import { LicenceNeeded } from "./LicenceNeeded.tsx"
import { type LicenceNeed, needOfError, needOfLicence } from "./licence-words.ts"

const STILL: Partial<Record<LicenceNeed["reason"], string>> = {
  offline: "Still no answer. Check your connection, then try again.",
}

/** Asks qualitylayer.dev again: why work still cannot start, or null once it can. */
async function refreshed(api: Api): Promise<LicenceNeed | null> {
  try {
    await api.refreshLicence()
  } catch (cause) {
    const need = cause instanceof Error ? needOfError(cause) : null
    if (need === null || need.reason === "unchecked") throw cause
    return need
  }
  return needOfLicence(await api.licence())
}

export function useLicenceGate({
  api,
  licence,
  errors,
  onHome,
  newTask,
  leaveNewTask,
  reload,
}: {
  api: Api
  licence: Query<Licence | null>
  /** The errors of the App's own reads: a server that refuses reading refuses with the same reasons. */
  errors: readonly (Error | null)[]
  onHome: boolean
  /** The New card is open: without a licence its place is Home, where the card says why. */
  newTask: boolean
  leaveNewTask: () => void
  reload: () => void
}): {
  /** The card in Home's place, or null while work may start. */
  card: ReactNode
  /** Reading was refused too: the card stands on every page but Settings and Setup. */
  shut: boolean
  /** The card over the page whose work was refused. */
  dialog: ReactNode
  activate: (key: string) => Promise<void>
} {
  const [refused, setRefused] = useState<LicenceNeed | null>(null)
  const reloadLicence = licence.reload
  useEffect(
    () =>
      onLicenceRefused((error) => {
        setRefused(needOfError(error))
        reloadLicence()
      }),
    [reloadLicence],
  )
  const shut = errors.map(needOfError).find((need) => need !== null) ?? null
  const own = needOfLicence(licence.data)
  const need = shut ?? own
  // A refusal has one reason for a licence that stopped and for none at all; the licence tells them apart.
  const over = refused?.reason === "inactive" ? (own ?? refused) : refused
  const blocked = need !== null
  useEffect(() => {
    if (blocked && newTask) leaveNewTask()
  }, [blocked, newTask, leaveNewTask])
  useEffect(() => {
    if (blocked && onHome) setRefused(null)
  }, [blocked, onHome])

  const again = useCallback(() => {
    setRefused(null)
    reloadLicence()
    reload()
  }, [reloadLicence, reload])
  const activate = async (key: string) => {
    await api.activateLicence(key)
    again()
  }
  const retry = async () => {
    const still = await refreshed(api)
    if (still === null) return again()
    reloadLicence()
    throw new Error(
      STILL[still.reason] ?? "Nothing new yet. A payment can take a minute to arrive.",
    )
  }
  const card = (shown: LicenceNeed) => (
    <LicenceNeeded key={shown.reason} need={shown} onKey={activate} onRetry={retry} />
  )
  return {
    activate,
    shut: shut !== null,
    card:
      need === null ? null : (
        <main className="q-onb min-h-0 flex-1" aria-label="Licence" data-scroll-root>
          {card(need)}
        </main>
      ),
    dialog:
      over === null || (blocked && onHome) ? null : (
        <Dialog open onOpenChange={(open) => (open ? undefined : setRefused(null))}>
          <DialogContent className="p-6 sm:max-w-[540px]">
            <DialogTitle className="sr-only">Licence</DialogTitle>
            {card(over)}
          </DialogContent>
        </Dialog>
      ),
  }
}
