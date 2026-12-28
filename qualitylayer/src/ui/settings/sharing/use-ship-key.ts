// The person's own ShipStatic key: read once, and changed, tested or removed one at a time.

import { useCallback, useEffect, useState } from "react"
import { type ShareKey, shareKeyApi } from "../../api-share.ts"
import { shareProblem } from "../../share-words.ts"

const LATE = "ShipStatic took too long to answer. Try again."

export type KeyWork = "save" | "test" | "remove"

type Known = {
  /** Masked; null without one, undefined until it was read. */
  key: string | null | undefined
  doing: KeyWork | null
  problem: string | null
  /** ShipStatic accepted the key just now. */
  works: boolean
}

const CALLS: Record<KeyWork, (typed: string) => Promise<ShareKey>> = {
  save: (typed) => shareKeyApi.save(typed),
  test: () => shareKeyApi.test(),
  remove: () => shareKeyApi.remove(),
}

export function useShipKey() {
  const [known, setKnown] = useState<Known>({
    ...{ key: undefined, doing: null, problem: null, works: false },
  })
  const put = useCallback(
    (change: Partial<Known>) => setKnown((was) => ({ ...was, ...change })),
    [],
  )
  useEffect(() => {
    let live = true
    shareKeyApi.read().then(
      ({ key, problem = null }) => live && put({ key, problem }),
      (cause: unknown) => live && put({ key: null, problem: shareProblem(cause, LATE) }),
    )
    return () => {
      live = false
    }
  }, [put])

  /** Whether it went through; else the reason stands in `problem`. */
  const run = async (work: KeyWork, typed = ""): Promise<boolean> => {
    put({ doing: work, problem: null, works: false })
    try {
      const { key } = await CALLS[work](typed)
      put({ key, doing: null, works: work !== "remove" })
      return true
    } catch (cause) {
      put({ doing: null, problem: shareProblem(cause, LATE) })
      return false
    }
  }
  return { ...known, run, hush: () => put({ problem: null, works: false }) }
}

export type ShipKey = ReturnType<typeof useShipKey>
