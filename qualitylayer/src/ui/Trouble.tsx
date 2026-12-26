// When the App cannot reach QualityLayer on this computer: one red line at the top of the page,
// and the page asks again every few seconds until the server answers.

import { useEffect } from "react"
import { UNREACHABLE } from "./http.ts"
import { WhoMark } from "./kit/WhoMark.tsx"

/** How often a page that lost its server asks again. */
export const RETRY_MS = 4_000

/** True for the failures of a server that is not there: no answer at all, or a gateway that has none. */
export function unreachable(error: Error | null): boolean {
  if (error === null) return false
  const status = (error as { status?: number }).status
  if (typeof status === "number") return status === 502 || status === 503 || status === 504
  return (
    error instanceof TypeError ||
    /failed to fetch|network|load failed|fetch failed/i.test(error.message)
  )
}

export function ServerDown({ retry }: { retry: () => void }) {
  // The page keeps no clock of its own; this one runs only while the server cannot be reached.
  useEffect(() => {
    const timer = setInterval(retry, RETRY_MS)
    return () => clearInterval(timer)
  }, [retry])
  return (
    <div className="q-trouble" role="alert" data-testid="server-down">
      <WhoMark who="stop" />
      <span>{UNREACHABLE} It tries again every few seconds.</span>
      <a
        className="q-link ml-auto"
        href="https://qualitylayer.dev/docs/"
        target="_blank"
        rel="noopener noreferrer"
      >
        What to do
      </a>
    </div>
  )
}
