// What a browser that may only watch can ask for. Reading is open to it. A request that changes
// something needs the App, a browser the App opened, or this computer's key, unless it stands below:
// a new route is closed to it until somebody decides otherwise.

import { WATCH_ONLY } from "../core/watch-only.ts"
import { type GuardConfig, hasKeyHeader, sessionAuthority } from "./guard.ts"

const OPEN_TO_WATCHERS: readonly RegExp[] = [
  // These hold a rule of their own: every browser may stop an agent, and Settings › Who can type in
  // a session can open typing and answering to it.
  /^\/api\/agent-runs(?:\/|$)/,
  /^\/api\/tasks\/[^/]+\/picker$/,
  // Its own cookie, how long this browser is remembered, and a link that can do no more than it can.
  /^\/api\/(?:session|pair)$/,
  // Answered from what is sent or read, and nothing is kept: a file to take along, the details a
  // report would carry, a check, a preview or a dry run of a factory.
  /^\/api\/export$/,
  /^\/api\/issue\/details$/,
  /^\/api\/(?:factories|components)\/validate$/,
  /^\/api\/components\/preview$/,
  /^\/api\/factories\/automations\/test$/,
]

export const needsMoreThanWatching = (method: string, path: string): boolean =>
  method !== "GET" && method !== "HEAD" && !OPEN_TO_WATCHERS.some((open) => open.test(path))

/** The refusal for a browser that may only watch; null when the request may proceed. */
export function refuseWatcher(request: Request, path: string, guard: GuardConfig): Response | null {
  if (!needsMoreThanWatching(request.method, path)) return null
  if (hasKeyHeader(request, guard) || sessionAuthority(request, guard)?.keyPaired === true)
    return null
  return new Response(WATCH_ONLY, { status: 403, headers: { "cache-control": "no-store" } })
}
