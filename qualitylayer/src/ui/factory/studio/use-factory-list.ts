// The factories the open repository has, with the built-in ones, and which of them is open.
import { useCallback, useEffect, useRef, useState } from "react"
import {
  type FactoryBrowserApi,
  type FactoryDiscoveryEntry,
  STANDARD_FACTORY_ID,
} from "../../../factory-contracts.ts"
import { sortBuiltins } from "../factory-helpers.ts"
import { settle } from "./settle.ts"

export function useFactoryList({
  api,
  projectId,
  requestedCheckout,
  routedFactoryId,
  onFailed,
}: {
  api: FactoryBrowserApi
  projectId: string
  requestedCheckout: string | undefined
  /** The factory the route names; without one the repository's default opens. */
  routedFactoryId: string | undefined
  /** Kept the same between renders: another one reads the list again. */
  onFailed: (cause: unknown) => void
}) {
  const [checkoutId, setCheckoutId] = useState(requestedCheckout ?? "")
  const [factories, setFactories] = useState<readonly FactoryDiscoveryEntry[]>([])
  const [listedDefault, setListedDefault] = useState<string | null>(null)
  const [listed, setListed] = useState(false)
  const [notFoundId, setNotFoundId] = useState<string | null>(null)
  const activeFactoryId = routedFactoryId ?? listedDefault ?? ""
  const reqRef = useRef(0)

  const refresh = useCallback(async () => {
    const reqId = ++reqRef.current
    const [own, shipped] = await Promise.all([
      projectId ? api.list(projectId, requestedCheckout) : Promise.resolve(null),
      settle(api.list("builtin"), { checkoutId: "", factories: [], defaultFactory: "" }),
    ])
    if (reqId !== reqRef.current) return
    const entries = [...sortBuiltins(shipped.factories), ...(own?.factories ?? [])]
    setCheckoutId(own?.checkoutId ?? "")
    setFactories([...new Map(entries.map((entry) => [entry.id, entry])).values()])
    setListedDefault(own?.defaultFactory || STANDARD_FACTORY_ID)
    setListed(true)
  }, [api, projectId, requestedCheckout])

  useEffect(() => {
    refresh().catch(onFailed)
  }, [refresh, onFailed])

  // A factory missing from the listing is reported, never silently replaced by another one.
  useEffect(() => {
    if (!listed || !activeFactoryId) return
    setNotFoundId(factories.some((f) => f.id === activeFactoryId) ? null : activeFactoryId)
  }, [activeFactoryId, factories, listed])

  return {
    factories,
    checkoutId,
    activeFactoryId,
    notFoundId,
    /** The open factory is one of the list: what belongs to it can be read. */
    ready: listed && activeFactoryId !== "" && !notFoundId,
  }
}
