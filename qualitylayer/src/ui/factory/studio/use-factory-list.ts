// The factories the open repository has, with the built-in ones, and which of them is open.
import { useEffect, useRef, useState } from "react"
import {
  type FactoryBrowserApi,
  type FactoryDiscoveryEntry,
  STANDARD_FACTORY_ID,
} from "../../../factory-contracts.ts"
import { sortBuiltins } from "../factory-helpers.ts"
import { settle } from "./settle.ts"

/** What a list is read for. The factory counts too: one made a moment ago is not in an older list. */
type Asked = {
  api: FactoryBrowserApi
  projectId: string
  requestedCheckout: string | undefined
  /** The factory the route names; without one the repository's default opens. */
  routedFactoryId: string | undefined
}

type Listing = {
  asked: Asked
  checkoutId: string
  factories: readonly FactoryDiscoveryEntry[]
  defaultId: string
}

async function readList(asked: Asked): Promise<Listing> {
  const { api, projectId, requestedCheckout } = asked
  const [own, shipped] = await Promise.all([
    projectId ? api.list(projectId, requestedCheckout) : Promise.resolve(null),
    settle(api.list("builtin"), { checkoutId: "", factories: [], defaultFactory: "" }),
  ])
  // The person's own come with the built-in ones: no repository holds them.
  const builtins = sortBuiltins(shipped.factories.filter((entry) => entry.builtIn))
  const personal = shipped.factories.filter((entry) => entry.personal)
  const entries = [...builtins, ...personal, ...(own?.factories ?? [])]
  return {
    asked,
    checkoutId: own?.checkoutId ?? "",
    factories: [...new Map(entries.map((entry) => [entry.id, entry])).values()],
    defaultId: own?.defaultFactory || STANDARD_FACTORY_ID,
  }
}

const samePlace = (a: Asked, b: Asked): boolean =>
  a.api === b.api && a.projectId === b.projectId && a.requestedCheckout === b.requestedCheckout

export function useFactoryList({
  api,
  projectId,
  requestedCheckout,
  routedFactoryId,
  onFailed,
}: Asked & {
  /** Kept the same between renders. */
  onFailed: (cause: unknown) => void
}) {
  const [last, setLast] = useState<Listing | null>(null)
  const reqRef = useRef(0)
  const asked = { api, projectId, requestedCheckout, routedFactoryId }
  const here = last !== null && samePlace(last.asked, asked) ? last : null
  const activeFactoryId = routedFactoryId ?? here?.defaultId ?? ""
  const found = here?.factories.some((entry) => entry.id === activeFactoryId) ?? false

  useEffect(() => {
    if (found) return
    const reqId = ++reqRef.current
    readList({ api, projectId, requestedCheckout, routedFactoryId }).then(
      (listing) => {
        if (reqId === reqRef.current) setLast(listing)
      },
      (cause) => {
        if (reqId === reqRef.current) onFailed(cause)
      },
    )
  }, [found, api, projectId, requestedCheckout, routedFactoryId, onFailed])

  // A factory missing from the listing is reported, never silently replaced by another one.
  const missing = here !== null && !found && here.asked.routedFactoryId === routedFactoryId
  // A built-in one is also asked for by its bare name; a repository's own of that name was found above.
  const builtinId = missing
    ? here.factories.find(({ id }) => id === `ql/${activeFactoryId}`)?.id
    : null
  return {
    factories: here?.factories ?? [],
    checkoutId: here?.checkoutId ?? requestedCheckout ?? "",
    activeFactoryId,
    notFoundId: missing && !builtinId ? activeFactoryId : null,
    /** The built-in factory the address names without its `ql/`. */
    builtinId: builtinId ?? null,
    /** The open factory is one of the list: what belongs to it can be read. */
    ready: found,
  }
}
