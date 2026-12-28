// Selecting several links and deleting them together: what is chosen, how far it is and what became
// of it.

import { useRef, useState } from "react"
import type { SharedLink } from "../../../core/share/types.ts"
import { shareLinksApi, shareReason } from "../../api-share.ts"
import { shareProblem } from "../../share-words.ts"
import { type Deleted, type Deleting, deleteLinks } from "./bulk.ts"

export type Picking = ReturnType<typeof usePick>

type Phase =
  | { at: "off" | "picking" | "ask" }
  | { at: "running"; now: Deleting }
  | { at: "done"; said: Deleted }

const LATE = "ShipStatic took too long to answer."

/** The next link would be refused for the same reason. */
const endsAll = (cause: unknown): boolean =>
  ["key", "busy", "offline"].includes(shareReason(cause) ?? "offline")

type Told = (ids: readonly string[]) => void

export function usePick(
  links: readonly SharedLink[],
  { drop, settle }: { drop: Told; settle: Told },
) {
  const [phase, setPhase] = useState<Phase>({ at: "off" })
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set())
  const stopped = useRef(false)
  const chosen = links.filter(({ id }) => ids.has(id))

  const pick = (some: readonly string[], on: boolean) =>
    setIds((was) => {
      const next = new Set(was)
      for (const id of some) on ? next.add(id) : next.delete(id)
      return next
    })
  const close = () => {
    setPhase({ at: "off" })
    setIds(new Set())
  }
  const run = async () => {
    stopped.current = false
    setPhase({ at: "running", now: { done: 0, of: chosen.length } })
    const said = await deleteLinks(chosen, {
      remove: (id) => shareLinksApi.remove(id, { several: chosen.length > 1 }),
      endsAll,
      reasonOf: (cause) => shareProblem(cause, LATE),
      onProgress: (now) => setPhase({ at: "running", now }),
      stopped: () => stopped.current,
    })
    drop(said.gone)
    settle(said.slow)
    setIds(new Set(said.left))
    setPhase({ at: "done", said })
  }
  return {
    ...{ phase, ids, chosen, pick, close, run },
    start: () => setPhase({ at: "picking" }),
    ask: () => setPhase({ at: "ask" }),
    stop: () => {
      stopped.current = true
    },
  }
}
