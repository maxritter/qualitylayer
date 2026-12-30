// How an artifact's page is looked at: its size, theme and zoom, the state and the section it shows, and
// where the canvas stands. None of it touches the page's file.

import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { type Artifact, artifactMeta } from "../../core/artifact/format.ts"
import { type ArtifactLayout, CANVAS_PAD, fitRoom } from "./ArtifactPageFrame.tsx"
import type { FolderPageState } from "./artifact-folder-page.ts"
import {
  artifactSectionTargets,
  useArtifactTheme,
  useFocusedSectionJump,
  useScaleScrollSync,
} from "./artifact-page-hooks.ts"
import { nextZoomStep } from "./artifact-page-keys.ts"
import { DEFAULT_WIDTH } from "./artifact-width.ts"

type Viewport = "desktop" | number
type Zoom = "fit" | number
type Metrics = {
  viewport: Viewport
  declaredWidth: number | null
  artifactWidth: number | null | undefined
  layout: ArtifactLayout | null
  room: number
  zoom: Zoom
}

function fitScale({ viewport, room }: Metrics, width: number): number {
  if (room <= 0) return 1
  const fit = fitRoom(room) / width
  return viewport === "desktop" ? fit : Math.min(1, fit)
}

function canvasMetrics(args: Metrics) {
  const { viewport, declaredWidth, artifactWidth, layout, zoom } = args
  const base = declaredWidth ?? artifactWidth ?? DEFAULT_WIDTH
  const width =
    viewport === "desktop" ? Math.max(base, Math.min(layout?.width ?? 0, 8_000)) : viewport
  const scale = zoom === "fit" ? fitScale(args, width) : zoom
  return { width, height: layout?.height ?? 900, scale }
}

/** The state the page shows: the one picked, else the one of the section asked for, else its own. */
function useShownState(shownFile: string | null) {
  const [shown, setShown] = useState<string | undefined>(undefined)
  // Another page shows its own states; the chosen one survives a revision of the same page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another page resets the state
  useEffect(() => setShown(undefined), [shownFile])
  return [shown, setShown] as const
}

/** The section a link asked for and where it stands; a name two parts share points at neither. */
function sectionOf(
  folder: FolderPageState,
  section: string | undefined,
  layout: ArtifactLayout | null,
) {
  const { linkedSection, shownFile } = folder
  const focused = linkedSection?.file === shownFile ? linkedSection?.section : section
  const targets = focused && layout ? artifactSectionTargets(layout, focused) : []
  return { focused, part: targets.length === 1 ? targets[0] : undefined }
}

export function useArtifactView({
  canvas,
  folder,
  html,
  artifact,
  section,
  viewQuery,
  room,
  layout,
  setLayout,
}: {
  canvas: RefObject<HTMLElement | null>
  folder: FolderPageState
  html: string | null
  artifact: Artifact | null
  section: string | undefined
  viewQuery: string | undefined
  room: number
  layout: ArtifactLayout | null
  setLayout: (next: ArtifactLayout | null) => void
}) {
  const [zoom, setZoom] = useState<Zoom>("fit")
  const [theme, setTheme, themeDiffers] = useArtifactTheme()
  const [viewport, setViewport] = useState<Viewport>("desktop")
  const [shownState, setShownState] = useShownState(folder.shownFile)
  const fragment = useRef<{ x: number; y: number } | null>(null)
  const { artifactFile, current } = folder
  // biome-ignore lint/correctness/useExhaustiveDependencies: another page, source revision or query releases the earlier fragment before paint
  useLayoutEffect(() => {
    fragment.current = null
  }, [artifactFile, current?.file, html, artifact?.revision, viewQuery])

  const declaredWidth = useMemo(() => (html === null ? null : artifactMeta(html).width), [html])
  const metrics = canvasMetrics({
    viewport,
    declaredWidth,
    artifactWidth: artifact?.width,
    layout,
    room,
    zoom,
  })
  const { scale } = metrics
  useScaleScrollSync(canvas, fragment, zoom, scale)

  const { focused, part } = sectionOf(folder, section, layout)
  const requestedState = part?.state
  const activeState = shownState ?? requestedState ?? layout?.state
  const firstState = layout?.states?.[0]
  const canvasView = useMemo(
    () => ({ state: activeState, first: firstState, theme }),
    [activeState, firstState, theme],
  )
  const sectionProblem = useFocusedSectionJump({
    canvas,
    fragment,
    artifactFile,
    currentFile: current?.file,
    focusedSection: focused,
    layout,
    pageHtml: html,
    scale,
  })
  const showZoom = useCallback((next: Zoom) => {
    fragment.current = null
    setZoom(next)
  }, [])
  return {
    ...metrics,
    zoom,
    theme,
    setTheme,
    themeDiffers,
    viewport,
    onViewport: (value: Viewport) => {
      // The bridge skips identical measurements. Keep the current one if no resize follows.
      if (value === viewport) return
      const nextWidth =
        value === "desktop" ? (declaredWidth ?? artifact?.width ?? DEFAULT_WIDTH) : value
      if (nextWidth !== metrics.width) setLayout(null)
      setViewport(value)
      fragment.current = null
    },
    shownState,
    setShownState,
    activeState,
    canvasView,
    fragment,
    sectionProblem,
    fit: useCallback(() => setZoom("fit"), []),
    step: (by: 1 | -1) => showZoom(nextZoomStep(scale, by)),
    showZoom,
    resetZoom: () => showZoom("fit"),
    /** The part an export takes: the one asked for, while its state is the one shown. */
    exportSection:
      part && (!requestedState || activeState === requestedState) ? part.id : undefined,
    /** The part at the top of the canvas now, for a browser to open at. */
    partInView: () => {
      const top = Math.max(0, (canvas.current?.scrollTop ?? 0) - CANVAS_PAD) / scale
      const above = layout?.parts
        .filter((entry) => entry.top <= top + 16)
        .sort((a, b) => b.top - a.top)[0]
      return above?.id ?? focused
    },
  }
}
