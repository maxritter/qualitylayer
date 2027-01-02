// The variations of a stop's page beside the page itself: the artifact viewer's own, in the stop's place.

import { useMemo, useState } from "react"
import type { ArtifactManager } from "../../artifact/artifact-manager.ts"
import { type CanvasMode, DesignCanvas } from "../../artifact/canvas/DesignCanvas.tsx"

const nothing = () => undefined
const NO_PAGES: [] = []

export function StopVariations({
  manager,
  html,
  theme,
  ask,
  onCount,
  onClose,
}: {
  manager: ArtifactManager
  html: string
  theme: "light" | "dark"
  /** Asks the page's agent for another version. */
  ask: Parameters<typeof DesignCanvas>[0]["ask"]
  onCount: (count: number) => void
  onClose: () => void
}) {
  const [mode, setMode] = useState<CanvasMode>("design")
  const view = useMemo(() => ({ state: undefined, first: undefined, theme }), [theme])
  return (
    <div className="stop-variations" data-testid="stop-variations">
      <DesignCanvas
        manager={manager}
        html={html}
        layout={null}
        view={view}
        pages={NO_PAGES}
        openSourcePage={nothing}
        mode={mode}
        change={(next) => (next === null ? onClose() : setMode(next))}
        ask={ask}
        onCount={onCount}
        onTarget={nothing}
        onPage={nothing}
      />
    </div>
  )
}
