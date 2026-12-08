// Shared Needs-you inbox state: count, waiting items, and jump handler provided at App root so
// the top-bar amber beacon, collapsed task-list toggle, and task header all agree on one source.

import { createContext, type ReactNode, useContext, useMemo } from "react"
import type { HomeQuestion } from "../api.ts"
import type { ForYouItem } from "../model.ts"

export type NeedsYouInbox = {
  count: number
  items: readonly ForYouItem[]
  questions: readonly HomeQuestion[]
  onJump: (item: ForYouItem) => void
  onOpenHome?: () => void
}

const EMPTY_INBOX: NeedsYouInbox = {
  count: 0,
  items: [],
  questions: [],
  onJump: () => {},
}

const NeedsYouContext = createContext<NeedsYouInbox>(EMPTY_INBOX)

export function NeedsYouCountProvider({
  count,
  items = [],
  questions = [],
  onJump = EMPTY_INBOX.onJump,
  onOpenHome,
  children,
}: {
  count: number
  items?: readonly ForYouItem[]
  questions?: readonly HomeQuestion[]
  onJump?: (item: ForYouItem) => void
  onOpenHome?: () => void
  children: ReactNode
}) {
  const value = useMemo<NeedsYouInbox>(
    () => ({ count, items, questions, onJump, ...(onOpenHome ? { onOpenHome } : {}) }),
    [count, items, questions, onJump, onOpenHome],
  )
  return <NeedsYouContext.Provider value={value}>{children}</NeedsYouContext.Provider>
}

export function useNeedsYouCount(): number {
  return useContext(NeedsYouContext).count
}

export function useNeedsYouInbox(): NeedsYouInbox {
  return useContext(NeedsYouContext)
}
