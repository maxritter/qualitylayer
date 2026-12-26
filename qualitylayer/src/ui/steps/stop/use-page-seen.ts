import { useCallback, useEffect } from "react"
import { unopenedVersion } from "../../../core/stop/page-stamp.ts"
import { noteSeenPage } from "./seen-page.ts"

/**
 * What stands in front of the person, as their decision names it (seen-page.ts): no page, or the plain
 * document in place of one that could not be read. A page that opened names its own version.
 */
export function usePageSeen(
  taskId: string,
  stop: string | undefined,
  { none, unopened }: { none: boolean; unopened: string | null },
) {
  const onSeen = useCallback(
    (version: string | null | undefined) => {
      if (stop !== undefined) noteSeenPage(taskId, stop, version)
    },
    [taskId, stop],
  )
  useEffect(() => {
    if (none) onSeen(null)
    else if (unopened !== null) onSeen(unopenedVersion(unopened))
  }, [none, unopened, onSeen])
  return onSeen
}
