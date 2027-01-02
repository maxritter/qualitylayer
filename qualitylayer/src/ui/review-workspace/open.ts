// The task's code opens from many places: its own tab, a file row of the Files tab, a
// file chip in the Conversation, or ⌘K. They ask for it here, by task and optional file; the
// task's page draws it in its own place (Host.tsx), and its tab shows that it is open.

import { useLayoutEffect, useRef } from "react"
import { sharedValue } from "../hooks.ts"

/** Only these files of the change, and whose they are. */
export type Among = { title: string; files: readonly string[] }

/** The code that is open: `n` counts the asks, so the same one again starts over. */
export type OpenedCode = {
  taskId: string
  file: string | null
  among: Among | null
  n: number
  at: number
}

/** How long an ask waits for a task page that is still mounting. */
const ASK_FRESH_MS = 3000
/** An ask made together with a step belongs to that step's page. */
const ASKED_WITH_MS = 700

const opened = sharedValue<OpenedCode | null>(null)

/**
 * Opens the task's code at a file, or the first one, of the whole change or some files of it. A page that is still opening takes the ask
 * when it mounts; one that never does lets it go stale.
 */
export function openReviewWorkspace(
  taskId: string,
  target: string | null | { file: string | null; among?: Among } = null,
): void {
  const { file = null, among = null } =
    typeof target === "string" ? { file: target } : (target ?? {})
  opened.set({ taskId, file, among, n: (opened.get()?.n ?? 0) + 1, at: Date.now() })
}

/** Back to the page under the code. */
export const closeCode = (): void => {
  if (opened.get() !== null) opened.set(null)
}

export const useCodeOpen = (taskId: string): boolean => opened.use()?.taskId === taskId

/** The task page's side: what is open for this task. Another page of it closes the code. */
export function useOpenedCode(taskId: string, page = ""): OpenedCode | null {
  const asked = opened.use()
  const mine = asked?.taskId === taskId ? asked : null
  useLayoutEffect(() => {
    const ask = opened.get()
    if (ask?.taskId === taskId && Date.now() - ask.at > ASK_FRESH_MS) closeCode()
    return () => {
      if (opened.get()?.taskId === taskId) closeCode()
    }
  }, [taskId])
  const last = useRef(page)
  useLayoutEffect(() => {
    if (last.current === page) return
    last.current = page
    const ask = opened.get()
    if (ask !== null && Date.now() - ask.at > ASKED_WITH_MS) closeCode()
  }, [page])
  return mine
}
