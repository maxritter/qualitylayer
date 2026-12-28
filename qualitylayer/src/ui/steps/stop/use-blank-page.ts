// A drawn page that opened and shows nothing counts as one that did not open: the plain document stands
// in its place, and the page stays loaded out of sight, so it comes back by itself once it draws.

import { useCallback, useEffect, useState } from "react"
import { mixedVersion, shownVersion } from "../../../core/stop/page-stamp.ts"
import type { PageTrouble } from "../../artifact/page-watch.ts"
import type { DrawnVersion } from "./page-versions.ts"

/** The version on the screen; one with words of the person that it does not hold says so. */
const onScreen = (html: string, mixed: boolean): string | undefined => {
  const version = shownVersion(html)
  return mixed && version !== undefined ? mixedVersion(version) : version
}

export function useBlankPage(
  shown: DrawnVersion | null,
  readAgain: () => void,
  /** Told which version the person has on the screen. */
  onSeen: (version: string | undefined) => void,
) {
  const [blank, setBlank] = useState<number | null>(null)
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => {
    setBlank(null)
    setAttempt((n) => n + 1)
    readAgain()
  }, [readAgain])
  const html = shown?.html
  const mixed = shown?.mixed === true
  const opened = shown === null || blank !== shown.n
  useEffect(() => {
    if (html !== undefined && opened) onSeen(onScreen(html, mixed))
  }, [html, mixed, opened, onSeen])
  return {
    /** Part of the frame's key: another try loads the page anew. */
    attempt,
    retry: opened ? null : retry,
    onTrouble: (version: DrawnVersion, trouble: PageTrouble | null) =>
      setBlank(trouble === null ? null : version.n),
  }
}
