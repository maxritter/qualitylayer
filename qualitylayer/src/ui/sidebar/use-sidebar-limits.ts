// The plan limits the sidebar's block shows. They are read when the sidebar shows and each time the run
// host says it recorded a turn (the stream's `turns` event, as the Conversation footer reads), from the
// last reading: no agent is run by looking. Opening the popover reloads with a refresh, the person's
// explicit ask, as is Retry on a row that could not be read. There is no timer: nothing polls. A failed read keeps what is held.

import { useCallback, useEffect, useRef, useState } from "react"
import type { AgentLimits } from "../../core/limits/index.ts"
import { useEventCount } from "../hooks.ts"

type Load = ((refresh?: boolean) => Promise<readonly AgentLimits[] | undefined>) | undefined

export function useSidebarLimits(load: Load): {
  limits: readonly AgentLimits[]
  reload(): void
} {
  const [limits, setLimits] = useState<readonly AgentLimits[]>([])
  const [again, setAgain] = useState(0)
  const turns = useEventCount("turns")
  const usage = useEventCount("usage")
  const loader = useRef(load)
  loader.current = load
  /** The next read is the person's explicit ask, once. */
  const asked = useRef(false)
  const present = load !== undefined
  // biome-ignore lint/correctness/useExhaustiveDependencies: a recorded turn or an explicit reload reads again
  useEffect(() => {
    const read = loader.current
    if (!present || read === undefined) {
      setLimits([])
      return
    }
    let live = true
    const refresh = asked.current
    asked.current = false
    read(refresh)
      .then((all) => {
        if (live && all) setLimits(all)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [present, turns, again, usage])
  return {
    limits,
    reload: useCallback(() => {
      asked.current = true
      setAgain((n) => n + 1)
    }, []),
  }
}
