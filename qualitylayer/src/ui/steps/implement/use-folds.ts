// What the person opened or closed on the page of a build. It holds until they change it themselves:
// progress that arrives, and a look at the graph, leave it as it is.

import { useCallback, useState } from "react"

export type Folds = {
  /** `standing`: how a row stands while nobody touched it. */
  isOpen: (key: string, standing: boolean) => boolean
  set: (key: string, open: boolean) => void
}

export const stepKey = (n: number) => `step ${n}`
export const cardKey = (id: string) => `task ${id}`

export function useFolds(): Folds {
  const [touched, setTouched] = useState<Readonly<Record<string, boolean>>>({})
  const set = useCallback(
    (key: string, open: boolean) => setTouched((old) => ({ ...old, [key]: open })),
    [],
  )
  return { isOpen: (key, standing) => touched[key] ?? standing, set }
}
