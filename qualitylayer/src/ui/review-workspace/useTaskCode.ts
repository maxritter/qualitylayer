// A task's code has one reader: the holder of the Review workspace on its page (Host.tsx). It reads the
// change when the page opens and again as agents write (at most every few seconds, never in a hidden
// window), and shares it here with everything that names it: the Code side's count on each stage, the
// steps' file counts, the header and the menus. Nothing else reads the change on its own.

import { useEffect, useRef, useSyncExternalStore } from "react"
import type { TaskDetail } from "../api.ts"
import { useQuery } from "../hooks.ts"
import { WALKTHROUGH_READ_MS } from "../steps/verify/use-walkthrough.ts"
import { loadWalkthrough, type WalkthroughApi } from "../timeline/walkthrough-api.ts"
import { type CodeChange, codeChange, filesInChange } from "./code-change.ts"
import { lineComments } from "./line-drafts.ts"
import { viewedCount } from "./workspace-model.ts"

export type TaskCode = {
  taskId: string
  /** The change as it is now; null until it was read once. */
  change: CodeChange | null
  /** How many files the Code side lists. */
  files: number
  /** How many of them this person marked viewed, unchanged since. */
  read: number
  /** Their own line comments that wait for the decision. */
  comments: number
}

let shared: TaskCode | null = null
const listeners = new Set<() => void>()

function share(next: TaskCode | null): void {
  if (JSON.stringify(next) === JSON.stringify(shared)) return
  shared = next
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The code of the task on screen, as its page last read it; null before that and for another task. */
export function useTaskCode(taskId: string | undefined): TaskCode | null {
  const code = useSyncExternalStore(
    subscribe,
    () => shared,
    () => null,
  )
  return code !== null && code.taskId === taskId ? code : null
}

/** The page's one read. `activity` moves whenever the task's agents did something. */
export function useTaskCodeRead({
  api,
  task,
  activity,
  marked,
}: {
  api: WalkthroughApi
  task: TaskDetail
  activity: number
  /** Moves when the workspace closes: Viewed marks were set in it. */
  marked: number
}) {
  const query = useQuery(
    () => loadWalkthrough(api, task.id),
    [api, task.id, activity],
    false,
    WALKTHROUGH_READ_MS,
  )
  // The same change read again stays the same object, so nothing that shows it draws again.
  const last = useRef<{ read: typeof query.data; change: CodeChange | null }>({
    read: null,
    change: null,
  })
  if (query.data !== last.current.read) {
    const { change: before } = last.current
    const now = query.data && codeChange(query.data)
    const same = JSON.stringify(now) === JSON.stringify(before)
    last.current = { read: query.data, change: same ? before : now }
  }
  const { change } = last.current
  // biome-ignore lint/correctness/useExhaustiveDependencies: `marked` counts the Viewed marks again
  useEffect(() => {
    share({
      taskId: task.id,
      change,
      files: change === null ? 0 : filesInChange(change),
      read: change === null ? 0 : viewedCount(task.id, change),
      comments: lineComments(task).length,
    })
  }, [task, change, marked])
  useEffect(() => () => share(null), [])
  return { change, error: query.error, loading: query.loading, reload: query.reload }
}
