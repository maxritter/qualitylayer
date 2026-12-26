// One artifact page being looked at: its folder's page, its zoom and states, its marks, Edit on it, and the
// variations that can stand in its place. ArtifactPage.tsx draws it.

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRoute } from "../hooks.ts"
import { useArtifactChanges } from "./ArtifactChanges.tsx"
import type { ArtifactLayout } from "./ArtifactPageFrame.tsx"
import { useFolderPageState } from "./artifact-folder-page.ts"
import { useCanvasMeasurements } from "./artifact-page-hooks.ts"
import type { ArtifactPageProps } from "./artifact-page-props.ts"
import type { CanvasMode } from "./canvas/DesignCanvas.tsx"
import { useArtifactEditor } from "./edit/use-artifact-editor.ts"
import { useArtifactFeedback } from "./use-artifact-feedback.ts"
import { useArtifactView } from "./use-artifact-view.ts"
import { useVariationCount } from "./use-variation-count.ts"

/** What the design canvas shows, for Export and Open in browser while it stands in the page's place. */
type CanvasTarget = { html: string; section?: string; state?: string; width: number }

/** Loading the page anew after its script failed; the failure of another version is forgotten. */
function useRuntimeError(html: string | null) {
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: corrected source or another page clears its previous runtime failure
  useEffect(() => setError(null), [html])
  const again = () => {
    setError(null)
    setReload((value) => value + 1)
  }
  return { error, setError, reload, again }
}

export function useArtifactViewer(props: ArtifactPageProps) {
  const { artifact, manager, readOnly = false, fullScreen, toolbarHost } = props
  const [route] = useRoute()
  const viewQuery = route.view === "artifact" || route.view === "task" ? route.query : undefined
  const [overview, setOverview] = useState(false)
  const [canvasMode, setCanvasMode] = useState<CanvasMode | null>(null)
  const [target, setTarget] = useState<CanvasTarget>()
  const [managing, setManaging] = useState(false)
  const [layout, setLayout] = useState<ArtifactLayout | null>(null)
  const canvas = useRef<HTMLElement | null>(null)
  const toolbar = useRef<HTMLDivElement | null>(null)
  const tellRef = useRef<((data: Record<string, unknown>) => void) | null>(null)
  const folder = useFolderPageState({
    artifact,
    html: props.html,
    error: props.error ?? null,
    initialPage: props.initialPage,
    viewQuery,
    loadPage: props.loadPage,
    onRetry: props.onRetry,
    onPageChange: props.onPageChange,
    manager,
    onResetLayout: useCallback(() => setLayout(null), []),
  })
  const { pageManager } = folder
  const canVary = Boolean(pageManager && !readOnly && !pageManager.readOnly)
  const { editor, page } = useArtifactEditor({
    manager: pageManager,
    html: folder.pageHtml,
    failed: folder.pageError !== null,
    can: canVary && !pageManager?.fixed,
    tellRef,
  })
  const inCanvas = canvasMode !== null || editor?.view === "variations"
  const { room, toolbarRoom } = useCanvasMeasurements({
    canvas,
    toolbar,
    overview,
    inCanvas,
    toolbarHost,
    fullScreen,
  })
  const view = useArtifactView({
    canvas,
    folder,
    html: page.html,
    artifact,
    section: props.section,
    viewQuery,
    room,
    layout,
    setLayout,
  })
  const changes = useArtifactChanges({
    file: folder.shownFile,
    html: page.html,
    manager: pageManager,
    isOwn: page.isOwn,
  })
  const runtime = useRuntimeError(page.html)
  const feedback = useArtifactFeedback({
    folder,
    html: page.html,
    tellRef,
    onMark: readOnly || editor?.on ? undefined : props.onMark,
    onUnmark: props.onUnmark,
    drawn: `${folder.shownFile ?? ""}\n${view.shownState ?? ""}\n${view.viewport}`,
    reload: runtime.reload,
    showVariations:
      canVary && !pageManager?.fixed && canvasMode === null
        ? () => setCanvasMode("design")
        : undefined,
    onChoose: changes.dismiss,
  })
  const pins = useMemo(
    () => [...feedback.selection.pins, ...changes.pins],
    [feedback.selection.pins, changes.pins],
  )
  const variations = useVariationCount(canVary ? pageManager : undefined, page.html)
  return {
    ...{ viewQuery, overview, setOverview, canvasMode, setCanvasMode, target, setTarget },
    ...{ managing, setManaging, layout, setLayout, canvas, toolbar, tellRef, folder, canVary },
    ...{
      editor,
      page,
      inCanvas,
      room,
      toolbarRoom,
      view,
      changes,
      runtime,
      feedback,
      pins,
      variations,
    },
  }
}

export type ArtifactViewer = ReturnType<typeof useArtifactViewer>
