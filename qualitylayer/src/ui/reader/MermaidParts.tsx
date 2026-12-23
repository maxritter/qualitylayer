import {
  ChevronsRightIcon,
  CodeIcon,
  Maximize2Icon,
  MessageSquarePlusIcon,
  ScanIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react"
import type { DiagramPin } from "./MermaidBlock.tsx"
import { measureDrawing, type Placed } from "./mermaid-layout.ts"
import type { KindCaption, useDiagramZoom } from "./mermaid-runtime.ts"
import { PanZoomViewport, usePanZoom } from "./PanZoomViewport.tsx"
import { FullscreenDialog, VisualAction } from "./VisualParts.tsx"

function pinHintText(pins: readonly DiagramPin[]): string {
  const total = pins.reduce((n, pin) => n + pin.count, 0)
  return total > 0 ? `${total} thread${total === 1 ? "" : "s"}` : "click a node to give feedback"
}

export function MermaidBar({
  caption,
  named,
  error,
  canPin,
  pins,
  drawn,
  view,
  onComment,
  showSource,
  onToggleSource,
  onOpenFullscreen,
}: {
  caption?: string
  named: KindCaption
  error: string | null
  canPin: boolean
  pins: readonly DiagramPin[]
  drawn: boolean
  view: ReturnType<typeof useDiagramZoom>
  onComment?: () => void
  showSource: boolean
  onToggleSource: () => void
  onOpenFullscreen: () => void
}) {
  return (
    <div className="visual-bar">
      {caption !== undefined ? (
        <span className="visual-kind visual-caption">{caption}</span>
      ) : (
        <span className="visual-kind visual-kind-named" title={named.tip}>
          <named.icon aria-hidden="true" />
          {named.word}
        </span>
      )}
      {error === null ? (
        <span className="visual-ok">{canPin ? pinHintText(pins) : null}</span>
      ) : (
        <span className="visual-bad">does not parse</span>
      )}
      <span className="visual-spacer" />
      {drawn ? (
        <>
          <VisualAction label="Zoom out" hint="Zoom out (−)" onClick={view.zoomOut}>
            <ZoomOutIcon />
          </VisualAction>
          <VisualAction label="Zoom in" hint="Zoom in (+)" onClick={view.zoomIn}>
            <ZoomInIcon />
          </VisualAction>
          <VisualAction label="Fit" hint="Fit to the block (0)" onClick={view.fit}>
            <ScanIcon />
          </VisualAction>
        </>
      ) : null}
      {onComment !== undefined ? (
        <VisualAction label="Give feedback on this diagram" onClick={onComment}>
          <MessageSquarePlusIcon />
        </VisualAction>
      ) : null}
      <VisualAction label="Show the source" pressed={showSource} onClick={onToggleSource}>
        <CodeIcon />
      </VisualAction>
      {drawn ? (
        <VisualAction
          label="Open the diagram fullscreen"
          hint="Open fullscreen"
          onClick={onOpenFullscreen}
        >
          <Maximize2Icon />
        </VisualAction>
      ) : null}
    </div>
  )
}

export function MermaidOverlayControls({
  enlarge,
  named,
  onEnlarge,
}: {
  enlarge: boolean
  named: KindCaption
  onEnlarge: () => void
}) {
  if (!enlarge) {
    return (
      <span className="visual-scroll" aria-hidden="true">
        Scroll
        <ChevronsRightIcon />
      </span>
    )
  }
  return (
    <>
      <span className="visual-corner" aria-hidden="true">
        <named.icon />
        {named.word}
      </span>
      <span className="visual-enlarge">
        <VisualAction label="Enlarge the diagram" hint="Enlarge the diagram" onClick={onEnlarge}>
          <Maximize2Icon />
        </VisualAction>
      </span>
    </>
  )
}

export function MermaidPins({
  placed,
  pins,
  opened,
  onToggle,
}: {
  placed: readonly Placed[]
  pins: readonly DiagramPin[]
  opened: string | null
  onToggle: (target: string) => void
}) {
  return (
    <>
      {placed.map((spot) => {
        const pin = pins.find((p) => p.target === spot.target)
        if (pin === undefined) return null
        return (
          <span key={spot.target}>
            <button
              type="button"
              className="q-pin"
              style={{ left: spot.left, top: spot.top }}
              aria-label={`${pin.count} ${pin.count === 1 ? "comment" : "comments"} on this part of the diagram`}
              aria-expanded={opened === spot.target}
              onClick={() => onToggle(spot.target)}
            >
              {pin.count}
            </button>
            {opened === spot.target && pin.thread !== undefined ? (
              <div
                className="q-thread"
                data-testid="pin-thread"
                style={{
                  position: "relative",
                  left: Math.max(8, spot.left - 300),
                  marginTop: 8,
                }}
              >
                {pin.thread}
              </div>
            ) : null}
          </span>
        )
      })}
    </>
  )
}

export function DiagramFullscreen({
  svg,
  open,
  onClose,
  caption,
}: {
  svg: string
  open: boolean
  onClose: () => void
  caption: KindCaption
}) {
  const pan = usePanZoom()
  const { zoomIn, zoomOut, fit } = pan
  return (
    <FullscreenDialog
      open={open}
      onClose={onClose}
      title="Diagram"
      testId="diagram-fullscreen"
      onKeyDown={pan.onKeyDown}
      bar={
        <span className="visual-kind visual-kind-named" title={caption.tip}>
          <caption.icon aria-hidden="true" />
          {caption.word}
        </span>
      }
      actions={
        <>
          <VisualAction label="Zoom out" hint="Zoom out (−)" onClick={zoomOut}>
            <ZoomOutIcon />
          </VisualAction>
          <span className="w-12 text-center" data-testid="diagram-zoom">
            {pan.percent}%
          </span>
          <VisualAction label="Zoom in" hint="Zoom in (+)" onClick={zoomIn}>
            <ZoomInIcon />
          </VisualAction>
          <VisualAction label="Fit to the screen" hint="Fit (0)" onClick={fit}>
            <ScanIcon />
          </VisualAction>
        </>
      }
    >
      <PanZoomViewport
        pan={pan}
        measure={measureDrawing}
        contentKey={svg}
        label={`${caption.word} diagram: drag or use the arrow keys to move, the wheel or + − to zoom, 0 to fit`}
        testId="diagram-viewport"
      >
        <div
          // biome-ignore lint/security/noDangerouslySetInnerHtml: mermaid's own sanitised SVG, strict security level
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </PanZoomViewport>
    </FullscreenDialog>
  )
}
