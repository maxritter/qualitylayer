// A stop's page beside the page itself: its source and its earlier versions, and its variations. All of
// it is the artifact viewer's own; only where it stands is the stop's.

import { HistoryIcon } from "lucide-react"
import { useMemo, useState } from "react"
import { ArtifactManage, type ArtifactManager } from "../../artifact/ArtifactManage.tsx"
import { type CanvasMode, DesignCanvas } from "../../artifact/canvas/DesignCanvas.tsx"
import { FullscreenDialog } from "../../reader/VisualParts.tsx"

export function StopSource({
  open,
  manager,
  title,
  onClose,
}: {
  open: boolean
  manager: ArtifactManager
  title: string
  onClose: () => void
}) {
  return (
    <FullscreenDialog
      open={open}
      onClose={onClose}
      title={`Source and history of ${title}`}
      testId="stop-source"
      bar={
        <>
          <HistoryIcon className="size-3.5" aria-hidden="true" />
          <b>Source and history</b>
        </>
      }
    >
      <ArtifactManage manager={manager} parts="text" onClose={onClose} />
    </FullscreenDialog>
  )
}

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
