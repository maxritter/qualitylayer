// One view on the canvas: its grip with the name, and the window the page or its picture stands in.

import { GripHorizontalIcon } from "lucide-react"
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from "react"
import type { Placement } from "../../../core/artifact/canvas-types.ts"
import { viewLabel } from "./canvas-view.ts"
import type { SceneDrag } from "./stage-moves.ts"

type GripEvents = {
  onGrab: (e: PointerEvent<HTMLButtonElement>, frame: Placement) => void
  onKey: (e: KeyboardEvent<HTMLButtonElement>, frame: Placement) => void
  select: (frame: Placement, multi?: boolean) => void
}

function SceneGrip({ frame: f, onGrab, onKey, select }: GripEvents & { frame: Placement }) {
  return (
    <button
      type="button"
      className="av-grip"
      title={`${f.name} · Arrow keys to move · Option + arrows to resize`}
      onPointerDown={(e) => onGrab(e, f)}
      onClick={(e) => select(f, e.shiftKey)}
      onKeyDown={(e) => onKey(e, f)}
    >
      <GripHorizontalIcon />
      <span>
        {f.group ? `${f.group} / ` : ""}
        {viewLabel(f)}
      </span>
    </button>
  )
}

/** The page at its own size, drawn at the canvas' scale. */
export function ScaledPage({
  frame,
  scale,
  children,
}: {
  frame: Placement
  scale: number
  children: ReactNode
}) {
  return (
    <div
      style={
        {
          width: frame.width,
          height: frame.height,
          transform: `scale(${scale})`,
          transformOrigin: "top left",
          "--unscale": 1 / scale,
        } as CSSProperties
      }
    >
      {children}
    </div>
  )
}

export function CanvasScene({
  frame,
  scale,
  origin,
  drag,
  selected,
  children,
  ...events
}: GripEvents & {
  frame: Placement
  scale: number
  /** The canvas' top left corner. */
  origin: { left: number; top: number }
  drag: SceneDrag | null
  selected: boolean
  children: ReactNode
}) {
  const move = drag?.ids.includes(frame.id) ? drag : { dx: 0, dy: 0 }
  return (
    <section
      className="av-scene"
      aria-label={frame.name}
      data-selected={selected}
      style={{
        width: frame.width * scale,
        left: (frame.x - origin.left + move.dx) * scale,
        top: (frame.y - origin.top + move.dy) * scale,
      }}
    >
      <SceneGrip frame={frame} {...events} />
      <div className="av-window" style={{ height: frame.height * scale }}>
        {children}
      </div>
    </section>
  )
}
