// The Review workspace opens from many places: the Code side of a stage, a step of the build, a file row
// of the Files tab, a file chip in the Conversation, or ⌘K. They ask for it here, by task and optional
// file or step; the task's page holds the workspace itself (Host.tsx) and answers.

import { useEffect } from "react"

export type WorkspaceTarget = { file?: string | null; slice?: number | null }

const OPEN = "ql:review-workspace-open"
/** How long an ask waits for a task page that is still mounting. */
const ASK_FRESH_MS = 3000

let asked: { taskId: string; file: string | null; slice: number | null; at: number } | null = null

/**
 * Ask the task's page to open the workspace, at a file, a step, or the first file. A page that is
 * still opening takes the ask when it mounts; one that never does lets it go stale.
 */
export function openReviewWorkspace(
  taskId: string,
  target: string | null | WorkspaceTarget = null,
): void {
  const { file = null, slice = null } =
    typeof target === "string" || target === null ? { file: target } : target
  asked = { taskId, file, slice, at: Date.now() }
  window.dispatchEvent(new Event(OPEN))
}

/** The task page's side: `open` runs for every ask for this task, and for one made just before it mounted. */
export function useReviewWorkspaceOpener(
  taskId: string,
  open: (file: string | null, slice: number | null) => void,
): void {
  useEffect(() => {
    const take = () => {
      const ask = asked
      if (ask === null || ask.taskId !== taskId) return
      asked = null
      if (Date.now() - ask.at <= ASK_FRESH_MS) open(ask.file, ask.slice)
    }
    window.addEventListener(OPEN, take)
    take()
    return () => window.removeEventListener(OPEN, take)
  }, [taskId, open])
}
