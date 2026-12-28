// The links the list shows: this computer's at once, those of other computers when ShipStatic told
// them, and for the pages on screen whether they changed since.

import { useCallback, useEffect, useRef, useState } from "react"
import type { SharedLink } from "../../../core/share/types.ts"
import { shareLinksApi } from "../../api-share.ts"

export type LinksReading =
  | { status: "loading" | "failed" }
  | { status: "ready"; key: boolean; links: readonly SharedLink[] }

/** Links of other computers: `none` until they were asked for, which needs a key. */
export type FarReading = "none" | "loading" | "failed" | "ready"

const NOBODY: readonly SharedLink[] = []
const NONE: readonly string[] = []

const without = (ids: readonly string[]) => (links: readonly SharedLink[]) =>
  links.filter(({ id }) => !ids.includes(id))
/** ShipStatic took their deletion: they stay in sight until their address is closed. */
const going = (ids: readonly string[]) => (links: readonly SharedLink[]) =>
  links.map((link): SharedLink => (ids.includes(link.id) ? { ...link, deleting: true } : link))

type Far = { status: FarReading; links: readonly SharedLink[] }
const NO_FAR: Far = { status: "none", links: NOBODY }

const farNow = (): Promise<Far> =>
  shareLinksApi.far().then(
    ({ links }) => ({ status: "ready", links }),
    () => ({ status: "failed", links: NOBODY }),
  )
const hereNow = (): Promise<LinksReading> =>
  shareLinksApi.all().then(
    ({ key, links }) => ({ status: "ready", key, links }),
    () => ({ status: "failed" }),
  )

/** `keyed` is the saved key, undefined until it was read: what can be deleted and seen changes with it. */
export function useLinks(keyed: string | null | undefined) {
  const [here, setHere] = useState<LinksReading>({ status: "loading" })
  const [far, setFar] = useState(NO_FAR)
  /** The latest reading; what an earlier one still brings is dropped. */
  const turn = useRef(0)
  /** Deleted for sure: a list that was read before does not bring them back. */
  const gone = useRef<readonly string[]>(NONE)

  const readFar = useCallback(async () => {
    const mine = turn.current
    setFar({ status: "loading", links: NOBODY })
    const said = await farNow()
    if (mine === turn.current) setFar({ ...said, links: without(gone.current)(said.links) })
  }, [])

  const read = useCallback(async () => {
    const mine = ++turn.current
    const said = await hereNow()
    if (mine !== turn.current) return
    setHere(said)
    if (said.status === "ready" && said.key) await readFar()
    else setFar(NO_FAR)
  }, [readFar])

  useEffect(() => {
    if (keyed === undefined) return
    void read()
    return () => {
      turn.current++
    }
  }, [read, keyed])

  const [{ drop, settle }] = useState(() => {
    const change = (to: (links: readonly SharedLink[]) => readonly SharedLink[]) => {
      setHere((was) => (was.status === "ready" ? { ...was, links: to(was.links) } : was))
      setFar((was) => ({ ...was, links: to(was.links) }))
    }
    return {
      drop: (ids: readonly string[]) => {
        gone.current = [...gone.current, ...ids]
        change(without(ids))
      },
      settle: (ids: readonly string[]) => change(going(ids)),
    }
  })
  return { here, far, read, readFar, drop, settle }
}

/** Which links of the pages on screen show an older version. Each page is asked about once. */
export function useChanged(pages: readonly string[]): ReadonlySet<string> {
  const [changed, setChanged] = useState<ReadonlySet<string>>(new Set())
  const asked = useRef(new Set<string>())
  const key = pages.join("\n")
  useEffect(() => {
    const fresh = key.split("\n").filter((page) => page !== "" && !asked.current.has(page))
    if (fresh.length === 0) return
    for (const page of fresh) asked.current.add(page)
    shareLinksApi.changed(fresh).then(
      (said) => setChanged((was) => new Set([...was, ...said.changed])),
      // It is a small remark beside a link: without it the list is still right.
      () => undefined,
    )
  }, [key])
  return changed
}
