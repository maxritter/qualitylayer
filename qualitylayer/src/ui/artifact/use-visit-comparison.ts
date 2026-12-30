import { useCallback, useEffect, useRef, useState } from "react"
import { shownArtifactRevision } from "../../core/artifact/review-revision.ts"
import type { ArtifactManager } from "./ArtifactManage.tsx"
import { rememberVisit, type VisitSnapshot, visitKey } from "./visit-store.ts"

type DrawnVisit = {
  key: string
  html: string
  current: number
  previous?: VisitSnapshot | undefined
}

function useDrawnVisit(key: string, html: string | null, active: boolean) {
  const [visit, setVisit] = useState<DrawnVisit>()
  const latest = useRef<{ key: string; html: string } | undefined>(undefined)
  const drawn = useCallback(
    (source: string) => {
      if (!active || !key || source !== html || document.visibilityState !== "visible") return
      if (latest.current?.key === key && latest.current.html === source) return
      const seen = { key, html: source }
      latest.current = seen
      void rememberVisit(key, source)
        .then((record) => {
          if (!record || latest.current !== seen) return
          setVisit({ ...seen, current: record.current.ordinal, previous: record.previous })
        })
        .catch(() => {
          if (latest.current === seen) latest.current = undefined
        })
    },
    [key, html, active],
  )
  return { current: visit?.key === key && visit.html === html ? visit : undefined, drawn }
}

export function useVisitComparison(
  manager: ArtifactManager | undefined,
  html: string | null,
  active: boolean,
) {
  const key = manager && !manager.archived ? visitKey(manager.where, manager.file) : ""
  const { current, drawn } = useDrawnVisit(key, html, active)
  // The version chosen stays on the left while the page beside it changes, until the person closes it.
  const [held, hold] = useState<{ key: string; snapshot: VisitSnapshot; current: number }>()
  const open = active && held !== undefined && held.key === key
  const snapshot = open ? held.snapshot : current?.previous
  const now = current?.current ?? (open ? held.current : undefined)
  const recoverable = !!(
    snapshot?.source &&
    manager?.api.artifactHistory &&
    manager.api.artifactRevision
  )
  const available = !!(active && snapshot && (snapshot.html !== undefined || recoverable))
  useEffect(() => {
    if (!open) hold(undefined)
  }, [open])
  return {
    available,
    open,
    drawn: key && shownArtifactRevision(html) ? drawn : undefined,
    snapshot,
    label: snapshot && now !== undefined ? `v${snapshot.ordinal}–${now}` : undefined,
    toggle: () =>
      hold(open || !snapshot || now === undefined ? undefined : { key, snapshot, current: now }),
    close: () => hold(undefined),
  }
}
