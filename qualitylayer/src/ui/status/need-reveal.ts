// What is needed, from the header to the request itself: the banner asks for a task, and the page that
// draws its requests opens the first one, at once or as soon as it stands there.

import { useEffect, useSyncExternalStore } from "react"

let asked: string | null = null
const listeners = new Set<() => void>()

function ask(taskId: string | null): void {
  asked = taskId
  for (const listener of listeners) listener()
}

export const revealNeed = (taskId: string): void => ask(taskId)

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useNeedReveal(taskId: string, open: () => void): void {
  const wanted = useSyncExternalStore(
    subscribe,
    () => asked === taskId,
    () => false,
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: one click opens it once
  useEffect(() => {
    if (!wanted) return
    ask(null)
    open()
  }, [wanted])
}
