// Shared Needs-you inbox state: count, waiting items, and jump handler provided at App root so
// the top-bar amber beacon, collapsed task-list toggle, and task header all agree on one source.

import { createContext, type ReactNode, useContext, useMemo } from "react"
import type { ForYouItem } from "../model.ts"

export type NeedsYouInbox = {
  count: number
  items: readonly ForYouItem[]
  onJump: (item: ForYouItem) => void
  onOpenHome?: () => void
}

const EMPTY_INBOX: NeedsYouInbox = {
  count: 0,
  items: [],
  onJump: () => {},
}

const NeedsYouContext = createContext<NeedsYouInbox>(EMPTY_INBOX)

export function NeedsYouCountProvider({
  count,
  items = [],
  onJump = EMPTY_INBOX.onJump,
  onOpenHome,
  children,
}: {
  count: number
  items?: readonly ForYouItem[]
  onJump?: (item: ForYouItem) => void
  onOpenHome?: () => void
  children: ReactNode
}) {
  const value = useMemo<NeedsYouInbox>(
    () => ({ count, items, onJump, ...(onOpenHome ? { onOpenHome } : {}) }),
    [count, items, onJump, onOpenHome],
  )
  return <NeedsYouContext.Provider value={value}>{children}</NeedsYouContext.Provider>
}

/** How many tasks wait for the person; with `except`, without that task's own. */
export function useNeedsYouCount(except?: string): number {
  const { count, items } = useContext(NeedsYouContext)
  const own = items.filter((item) => item.own.task.id === except).length
  return Math.max(0, count - own)
}

export function useNeedsYouInbox(): NeedsYouInbox {
  return useContext(NeedsYouContext)
}
