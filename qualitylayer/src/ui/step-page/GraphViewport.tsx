// Shared centered pan-and-zoom + fullscreen viewport for left-to-right slice dependency maps
// (Implement › Stack graph and Verify › Slice flow). Reuses the App's PanZoomViewport and
// FullscreenDialog so slice maps behave like Mermaid diagrams: auto-fitted and centered inline,
// drag-to-pan, zoom in/out/fit, and Open full size.

import { Maximize2Icon, ScanIcon, WorkflowIcon, ZoomInIcon, ZoomOutIcon } from "lucide-react"
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react"
import { PanZoomViewport, usePanZoom } from "../reader/PanZoomViewport.tsx"
import type { Content } from "../reader/pan-zoom.ts"
import { FullscreenDialog, VisualAction } from "../reader/VisualParts.tsx"

/** Where the step to show first stands: the canvas marks it with `data-graph-focus`. */
function focusOf(graph: HTMLElement): number | undefined {
  const node = graph.querySelector<HTMLElement>("[data-graph-focus]")
  if (node === null) return undefined
  let x = node.offsetWidth / 2
  for (
    let at: Element | null = node;
    at instanceof HTMLElement && at !== graph;
    at = at.offsetParent
  )
    x += at.offsetLeft
  return x
}

function measureGraph(layer: HTMLElement): Content | null {
  const child = layer.firstElementChild as HTMLElement | null
  const width = child?.offsetWidth || child?.scrollWidth || 0
  const height = child?.offsetHeight || child?.scrollHeight || 0
  if (child === null || width === 0 || height === 0) return null
  const focusX = focusOf(child)
  return { width, height, ...(focusX === undefined ? {} : { focusX }) }
}

/** The graph takes the room it has: once it changed its size, it is measured again. */
function useGraphSize(stage: RefObject<HTMLElement | null>): string {
  const [size, setSize] = useState("")
  useEffect(() => {
    const graph = stage.current?.querySelector(".q-panzoom-layer")?.firstElementChild
    if (!(graph instanceof HTMLElement) || typeof ResizeObserver === "undefined") return
    const watch = new ResizeObserver(() => setSize(`${graph.offsetWidth}x${graph.offsetHeight}`))
    watch.observe(graph)
    return () => watch.disconnect()
  }, [stage])
  return size
}

function ZoomControls({
  pan,
  onExpand,
  expandRef,
}: {
  pan: ReturnType<typeof usePanZoom>
  onExpand?: () => void
  expandRef?: RefObject<HTMLSpanElement | null>
}) {
  return (
    <div className="ql-graph-actions">
      <VisualAction label="Zoom out" hint="Zoom out (−)" onClick={pan.zoomOut}>
        <ZoomOutIcon />
      </VisualAction>
      <VisualAction label="Zoom in" hint="Zoom in (+)" onClick={pan.zoomIn}>
        <ZoomInIcon />
      </VisualAction>
      <VisualAction label="Fit map" hint="Fit to view (0)" onClick={pan.fit}>
        <ScanIcon />
      </VisualAction>
      {onExpand ? (
        <span ref={expandRef} className="inline-flex">
          <VisualAction label="Open map full size" hint="Open full size" onClick={onExpand}>
            <Maximize2Icon />
          </VisualAction>
        </span>
      ) : null}
    </div>
  )
}

function GraphFullscreen({
  open,
  onClose,
  title,
  contentKey,
  minFitScale,
  filters,
  detail,
  returnFocus,
  renderCanvas,
}: {
  open: boolean
  onClose: () => void
  title: string
  contentKey: string
  minFitScale: number
  filters?: ReactNode
  detail?: ReactNode
  returnFocus: RefObject<HTMLElement | null>
  renderCanvas: (expanded: boolean) => ReactNode
}) {
  const pan = usePanZoom({ maxFitScale: 1.15, minFitScale })
  const measure = useCallback((layer: HTMLElement) => measureGraph(layer), [])
  return (
    <FullscreenDialog
      open={open}
      onClose={onClose}
      title={title}
      testId="graph-fullscreen-dialog"
      returnFocus={returnFocus}
      onKeyDown={pan.onKeyDown}
      bar={
        <span className="visual-kind visual-kind-named">
          <WorkflowIcon aria-hidden="true" />
          {title}
        </span>
      }
      actions={
        <>
          {filters}
          <ZoomControls pan={pan} />
        </>
      }
    >
      <div className="ql-graph-full-body">
        <div className="ql-graph-full-stage">
          {open ? (
            <PanZoomViewport
              pan={pan}
              measure={measure}
              contentKey={`full:${contentKey}`}
              label={`${title} full size`}
              testId="graph-fullscreen-viewport"
            >
              {renderCanvas(true)}
            </PanZoomViewport>
          ) : null}
        </div>
        {detail ? <div className="ql-graph-full-detail">{detail}</div> : null}
      </div>
    </FullscreenDialog>
  )
}

export function GraphViewport({
  title,
  contentKey,
  barTestId,
  minFitScale = 0,
  filters,
  detail,
  renderCanvas,
}: {
  title: string
  contentKey: string
  barTestId?: string
  /** A wide graph keeps this size at least and shows the step in focus. */
  minFitScale?: number
  filters?: ReactNode
  detail?: ReactNode
  renderCanvas: (expanded: boolean) => ReactNode
}) {
  const pan = usePanZoom({ maxFitScale: 1, minFitScale })
  const [expanded, setExpanded] = useState(false)
  const expandAnchor = useRef<HTMLSpanElement | null>(null)
  const measure = useCallback((layer: HTMLElement) => measureGraph(layer), [])

  const stage = useRef<HTMLDivElement | null>(null)
  const size = useGraphSize(stage)

  return (
    <>
      <div className="ql-graph-bar" data-testid={barTestId}>
        <div className="ql-graph-bar-head">
          <span className="ql-graph-bar-title">
            <WorkflowIcon className="size-3.5" aria-hidden="true" />
            {title}
          </span>
          <ZoomControls pan={pan} onExpand={() => setExpanded(true)} expandRef={expandAnchor} />
        </div>
        {filters}
      </div>
      <div className="ql-graph-stage" ref={stage} data-testid="graph-inline-viewport">
        <PanZoomViewport
          pan={pan}
          measure={measure}
          contentKey={`${contentKey}:${size}`}
          label={title}
          wheel="pinch"
        >
          {renderCanvas(false)}
        </PanZoomViewport>
      </div>
      <GraphFullscreen
        open={expanded}
        onClose={() => setExpanded(false)}
        title={title}
        contentKey={contentKey}
        minFitScale={minFitScale}
        filters={filters}
        detail={detail}
        returnFocus={expandAnchor}
        renderCanvas={renderCanvas}
      />
    </>
  )
}
