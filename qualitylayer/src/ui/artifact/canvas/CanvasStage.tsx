import { type ReactNode, type RefObject, useLayoutEffect, useMemo, useRef, useState } from "react"
import { markedCanvasSource } from "../../../core/artifact/canvas-source.ts"
import type { CanvasOperation, Placement } from "../../../core/artifact/canvas-types.ts"
import type { ArtifactManager } from "../artifact-manager.ts"
import { CanvasPicture } from "./CanvasPicture.tsx"
import { CanvasScene, ScaledPage } from "./CanvasScene.tsx"
import { LiveFrame, type LiveFrameProps } from "./LiveFrame.tsx"
import type { PictureCache } from "./picture-cache.ts"
import { moveByKey, pan, useSceneDrag } from "./stage-moves.ts"

type Props = LiveFrameProps & {
  manager: ArtifactManager
  frames: Placement[]
  selected: string[]
  scaleRef: { current: number }
  zoom: number
  select: (frame: Placement, multi?: boolean) => void
  send: (op: CanvasOperation) => void
  cache: PictureCache
  /** The empty place beside the page while it has no variation. */
  first?: ReactNode
}
/** Between the page and the place for its first variation, in canvas pixels. */
const SLOT_GAP = 80

/** The room all views take, in canvas pixels: from its top left corner to where the last view ends. */
function stageBounds(frames: readonly Placement[]) {
  const left = Math.min(0, ...frames.map((f) => f.x))
  const top = Math.min(0, ...frames.map((f) => f.y))
  return {
    left,
    top,
    end: Math.max(...frames.map((f) => f.x + f.width)) - left,
    height: Math.max(...frames.map((f) => f.y + f.height)) - top,
  }
}

/** The scale the canvas is drawn at: the chosen zoom, else what fits `span` into the room's width. */
function useStageScale(
  room: RefObject<HTMLDivElement | null>,
  { zoom, span, scaleRef }: { zoom: number; span: number; scaleRef: { current: number } },
) {
  const [width, setWidth] = useState(850)
  const scale = zoom || Math.max(0.02, Math.min(1, (width - 64) / span))
  useLayoutEffect(() => {
    scaleRef.current = scale
  }, [scale, scaleRef])
  useLayoutEffect(() => {
    const el = room.current
    if (!el) return
    const resize = () => setWidth(el.clientWidth)
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    resize()
    return () => observer.disconnect()
  }, [room])
  return scale
}

/** A view that is not the active one: its picture, which selects it. */
function SceneCover({
  frame,
  manager,
  revision,
  cache,
  select,
}: Pick<Props, "manager" | "revision" | "cache" | "select"> & { frame: Placement }) {
  return (
    <button
      type="button"
      onClick={(e) => select(frame, e.shiftKey)}
      aria-label={`Select ${frame.name}`}
    >
      <CanvasPicture manager={manager} frame={frame} revision={revision(frame)} cache={cache} />
    </button>
  )
}

export function CanvasStage(props: Props) {
  const { frames, active, selected, zoom, send, scaleRef } = props
  const room = useRef<HTMLDivElement>(null)
  const marked = useMemo(() => markedCanvasSource(props.html), [props.html])
  const bounds = stageBounds(frames)
  const slot = bounds.end + SLOT_GAP
  const span = props.first ? slot + active.width : bounds.end
  const scale = useStageScale(room, { zoom, span, scaleRef })
  const { drag, begin } = useSceneDrag({ selected, send, scale })
  return (
    <div
      className="av-stage"
      ref={room}
      onWheel={props.onPan}
      onPointerDown={(e) => pan(e, props.onPan)}
    >
      <div
        style={{
          position: "relative",
          width: span * scale,
          height: bounds.height * scale + 36,
          pointerEvents: "none",
        }}
      >
        {props.first ? (
          <div
            className="av-slot"
            style={{
              left: slot * scale,
              top: (active.y - bounds.top) * scale + 30,
              width: active.width * scale,
              height: active.height * scale,
            }}
          >
            {props.first}
          </div>
        ) : null}
        {frames.map((f) => (
          <CanvasScene
            key={f.id}
            frame={f}
            scale={scale}
            origin={bounds}
            drag={drag}
            selected={selected.includes(f.id)}
            select={props.select}
            onGrab={begin}
            onKey={(e) => moveByKey(e, f, { selected, send })}
          >
            {active.id === f.id && !f.note ? (
              <ScaledPage frame={f} scale={scale}>
                <LiveFrame {...props} html={marked} />
              </ScaledPage>
            ) : (
              <SceneCover {...props} frame={f} />
            )}
          </CanvasScene>
        ))}
      </div>
    </div>
  )
}
