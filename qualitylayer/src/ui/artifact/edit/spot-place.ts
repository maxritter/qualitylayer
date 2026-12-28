// Where the tools of a chosen text stand: above it while there is room on the screen, else below it. They
// never cover the text they are about.

import type { ArtifactRect } from "../../../core/artifact/format.ts"

/** Between the text's own outline and its tools, in px. */
const GAP = 10

export function spotPlace(
  box: ArtifactRect,
  {
    scale,
    size,
    stage,
    top,
  }: {
    scale: number
    /** How large the tools are. */
    size: { width: number; height: number }
    /** The page's own size on the screen. */
    stage: { width: number; height: number }
    /** The first line of the page that is on the screen, measured from the page's top. */
    top: number
  },
): { left: number; top: number } {
  const above = box.y * scale - size.height - GAP
  const below = (box.y + box.height) * scale + GAP
  const left = Math.max(0, Math.min(box.x * scale, stage.width - size.width))
  return { left, top: above >= Math.max(0, top) ? above : below }
}
