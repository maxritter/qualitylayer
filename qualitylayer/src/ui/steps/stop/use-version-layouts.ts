// How long each version of a drawn page is and where its headings stand. A new version is laid out
// behind the one shown and then takes its place, with the same words under the person's eyes.

import { type RefObject, useLayoutEffect, useRef, useState } from "react"
import type { ArtifactLayout } from "../../artifact/ArtifactPageFrame.tsx"
import type { ArtifactHostValue } from "../../artifact/ArtifactPreview.tsx"
import { readAt } from "./page-jumps.ts"
import { placeAt, placeOn, type ReadingPlace } from "./reading-place.ts"
import type { DrawnVersion } from "./use-drawn-page.ts"

type Layouts = Record<number, ArtifactLayout>

export function useVersionLayouts({
  box,
  cache,
  shown,
  next,
  onSwap,
}: {
  box: RefObject<HTMLDivElement | null>
  cache: ArtifactHostValue["cache"]
  shown: DrawnVersion | null
  next: DrawnVersion | null
  /** This version is laid out behind the shown one: it takes its place. */
  onSwap: (n: number) => void
}) {
  const [layouts, setLayouts] = useState<Layouts>({})
  const back = useRef<ReadingPlace | null>(null)
  const layout = shown === null ? null : (layouts[shown.n] ?? null)

  const laidOut = (version: DrawnVersion, said: ArtifactLayout) => {
    cache?.layout(version.file, version.html, said)
    setLayouts((was) => {
      const kept = shown === null ? undefined : was[shown.n]
      return { ...(shown !== null && kept ? { [shown.n]: kept } : {}), [version.n]: said }
    })
    if (next?.n !== version.n) return
    const at = readAt(box.current)
    back.current = at !== null && at.y > 0 && layout !== null ? placeAt(layout, at.y) : null
    onSwap(version.n)
  }
  // The same words stay where they were once the new version stands in the old one's place.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another version shown is what moves it
  useLayoutEffect(() => {
    const place = back.current
    back.current = null
    const at = readAt(box.current)
    if (place === null || at === null || layout === null) return
    at.scroller.scrollTop += placeOn(layout, place) - at.y
  }, [shown?.n])
  return { layout, layouts, laidOut }
}
