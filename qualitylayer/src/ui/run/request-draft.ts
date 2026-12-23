// The words typed on a launch card before its agent starts, kept for the last 32 places while the
// card comes and goes.
import { useSyncExternalStore } from "react"

const drafts = new Map<string, string>()
const cards = new Set<() => void>()

const listen = (changed: () => void) => {
  cards.add(changed)
  return () => cards.delete(changed)
}

/** The words of a launch card, typed there or put there, e.g. a suggestion the person chose. */
export function keepRequest(scope: string, request: string): void {
  drafts.delete(scope)
  drafts.set(scope, request)
  while (drafts.size > 32) drafts.delete(drafts.keys().next().value as string)
  for (const changed of cards) changed()
}

export function useRequestDraft(scope: string) {
  const request = useSyncExternalStore(listen, () => drafts.get(scope) ?? "")
  return [request, (next: string) => keepRequest(scope, next)] as const
}
