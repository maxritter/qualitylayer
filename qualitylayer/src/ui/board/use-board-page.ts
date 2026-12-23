import { useEffect, useRef, useState } from "react"
import type { BoardTab } from "./BoardParts.tsx"

/** The open tab. The address leads: Back from `?tab=inbox` to the plain Board shows Overview again. */
export function useBoardTab(inbox: boolean | undefined, opened: unknown) {
  const [tab, setTab] = useState<BoardTab>(inbox ? "Inbox" : "Overview")
  const wasInbox = useRef(inbox)
  useEffect(() => {
    if (inbox) setTab("Inbox")
    else if (wasInbox.current && !opened) setTab((now) => (now === "Inbox" ? "Overview" : now))
    wasInbox.current = inbox
  }, [inbox, opened])
  return [tab, setTab] as const
}

/** A card opened here is one history entry: closing it goes Back, so Back never reopens it. */
export function useOpenedEntry(opened: unknown) {
  const pushed = useRef(false)
  useEffect(() => {
    if (!opened) pushed.current = false
  }, [opened])
  return pushed
}

/** The dialog unmounts on close, so hand focus back to the card or button that opened it. */
export function useFocusReturn(modal: boolean) {
  const opener = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (modal) return
    const element = opener.current
    opener.current = null
    if (element?.isConnected) element.focus()
  }, [modal])
  return () => {
    if (document.activeElement instanceof HTMLElement) opener.current = document.activeElement
  }
}
