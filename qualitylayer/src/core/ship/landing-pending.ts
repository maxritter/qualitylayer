// What a change approved already still waits for the person with. Pure: the App reads it too.

import type { LandingState } from "./landing.ts"

/**
 * What the person has not approved yet: approved files changed again before any commit took them, the
 * newest commit after the approval, or the head of a branch rewritten since (amend, rebase,
 * force-push), which lists no commits but is never hidden.
 */
export function pendingHead(landing: LandingState | null): string | null {
  if (landing === null) return null
  if (landing.uncommitted?.now !== undefined) return landing.uncommitted.now
  if (landing.rewritten === true) return landing.tip ?? null
  return landing.since[0]?.sha ?? null
}
