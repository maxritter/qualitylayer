import { GripHorizontalIcon } from "lucide-react"
import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { markedCanvasSource } from "../../../core/artifact/canvas-source.ts"
import type { CanvasOperation, Placement } from "../../../core/artifact/canvas-types.ts"
import type { ArtifactManager } from "../ArtifactManage.tsx"
import { ArtifactPageFrame } from "../ArtifactPageFrame.tsx"
import { CanvasPicture } from "./CanvasPicture.tsx"
import { viewLabel } from "./canvas-view.ts"
import type { PictureCache } from "./picture-cache.ts"
import {
  inputMemory,
  type PreviewInputs,
  previewSender,
  usePreviewInputs,
} from "./preview-inputs.ts"
import { previewLinks, type transitions } from "./preview-links.ts"

type Props = {
  manager: ArtifactManager
  frames: Placement[]
  active: Placement
  selected: string[]
  html: string
  play: boolean
  inputs: PreviewInputs
  onPan: () => void
  scaleRef: { current: number }
  zoom: number
  select: (frame: Placement, multi?: boolean) => void
  send: (op: CanvasOperation) => void
  cache: PictureCache
  revision: (f: Placement) => string
  routes: ReturnType<typeof transitions>
  navigate: (target: string) => void
  onPick: (text: string, key?: string) => void
  onPage?: (page: string, section?: string) => void
  /** The empty place beside the page while it has no variation. */
  first?: ReactNode
}
function LiveFrame({
  active,
  play,
  html,
  onPick,
  onPage,
  routes,
  navigate,
  onPan,
  revision,
  inputs,
}: Props) {
  const node = useRef<HTMLDivElement>(null)
  const inputKey = JSON.stringify([
    active.id,
    revision(active),
    active.section || "",
    active.state || "",
  ])
  usePreviewInputs(node, inputs, inputKey)
  useLayoutEffect(() => {
    const current = node.current
    if (!current) return
    const remember = () => {
      const values = inputs.get(inputKey) ?? new Map<string, string>()
      values.set("viewport", String(current.scrollTop))
      inputs.set(inputKey, values)
    }
    current.addEventListener("scroll", remember, { passive: true })
    return () => current.removeEventListener("scroll", remember)
  }, [inputKey, inputs])

  useLayoutEffect(() => {
    if (!play || !routes.length) return
    const follow = (event: MessageEvent) => {
      if (!previewSender(node, event) || event.data?.type !== "ql:canvas-link") return
      const target = routes.find((l) => l.element === event.data.element)?.target
      if (target) navigate(target)
    }
    window.addEventListener("message", follow)
    return () => window.removeEventListener("message", follow)
  }, [routes, play, navigate])
  return (
    <div ref={node} className="av-live">
      <ArtifactPageFrame
        title={active.name}
        html={(play ? previewLinks(html, routes) : html) + inputMemory}
        width={active.width}
        height={active.height}
        scale={1}
        theme={active.theme}
        state={active.state}
        query={revision(active) === "demo" ? active.section : undefined}
        armed={!play}
        select={!play}
        multi
        blank="card"
        onMark={(m) => onPick(m.quote, m.canvasElement)}
        onPage={onPage}
        onKey={(key) => {
          if (key === "Escape") onPan()
        }}
        onLayout={(layout) => {
          const target = layout.parts.find((s) => s.id === active.section)
          const el = node.current
          if (target && el && target.width > 0 && el.dataset.anchor !== target.id) {
            el.dataset.anchor = target.id
            const iframe = el.querySelector("iframe")
            if (iframe) {
              iframe.style.height = `${Math.max(active.height, layout.height)}px`
              el.scrollTop = Number(inputs.get(inputKey)?.get("viewport") ?? target.top)
            }
          }
        }}
      />
    </div>
  )
}
/** Between the page and the place for its first variation, in canvas pixels. */
const SLOT_GAP = 80

export function CanvasStage(props: Props) {
  const { frames, active, selected, select, zoom, send, revision, cache, manager } = props
  const room = useRef<HTMLDivElement>(null)
  const marked = useMemo(() => markedCanvasSource(props.html), [props.html])
  const [width, setWidth] = useState(850)
  const [drag, setDrag] = useState<{ ids: string[]; dx: number; dy: number } | null>(null)
  const left = Math.min(0, ...frames.map((f) => f.x)),
    top = Math.min(0, ...frames.map((f) => f.y))
  const end = Math.max(...frames.map((f) => f.x + f.width)) - left
  const beside = props.first ? active : undefined
  const w = beside ? end + SLOT_GAP + beside.width : end,
    h = Math.max(...frames.map((f) => f.y + f.height)) - top
  const scale = zoom || Math.max(0.02, Math.min(1, (width - 64) / w))
  useLayoutEffect(() => {
    props.scaleRef.current = scale
  }, [scale, props.scaleRef])
  useLayoutEffect(() => {
    const el = room.current
    if (!el) return
    const resize = () => setWidth(el.clientWidth)
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    resize()
    return () => observer.disconnect()
  }, [])
  const begin = (e: PointerEvent<HTMLButtonElement>, f: Placement) => {
    if (e.button !== 0) return
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const ids = selected.includes(f.id) ? selected : [f.id]
    const x = e.clientX,
      y = e.clientY
    const delta = (event: globalThis.PointerEvent) => ({
      ids,
      dx: Math.round((event.clientX - x) / scale / 8) * 8,
      dy: Math.round((event.clientY - y) / scale / 8) * 8,
    })
    const finish = () => {
      handle.onpointermove = handle.onpointerup = handle.onpointercancel = null
      setDrag(null)
    }
    handle.onpointermove = (event) => setDrag(delta(event))
    handle.onpointercancel = finish
    handle.onpointerup = (event) => {
      const change = delta(event)
      finish()
      if (change.dx || change.dy) send({ kind: "move", frames: ids, dx: change.dx, dy: change.dy })
    }
  }
  return (
    <div
      className="av-stage"
      ref={room}
      onWheel={props.onPan}
      onPointerDown={(e) => {
        if (e.target !== e.currentTarget) return
        props.onPan()
        const el = e.currentTarget
        el.setPointerCapture(e.pointerId)
        el.onpointermove = (t) => {
          el.scrollLeft -= t.movementX
          el.scrollTop -= t.movementY
        }
        el.onlostpointercapture = () => {
          el.onpointermove = null
        }
      }}
    >
      <div
        style={{
          position: "relative",
          width: w * scale,
          height: h * scale + 36,
          pointerEvents: "none",
        }}
      >
        {beside ? (
          <div
            className="av-slot"
            style={{
              left: (end + SLOT_GAP) * scale,
              top: (beside.y - top) * scale + 30,
              width: beside.width * scale,
              height: beside.height * scale,
            }}
          >
            {props.first}
          </div>
        ) : null}
        {frames.map((f) => {
          const move = drag?.ids.includes(f.id) ? drag : null
          return (
            <section
              className="av-scene"
              key={f.id}
              aria-label={f.name}
              data-selected={selected.includes(f.id)}
              style={{
                width: f.width * scale,
                left: (f.x - left + (move?.dx ?? 0)) * scale,
                top: (f.y - top + (move?.dy ?? 0)) * scale,
              }}
            >
              <button
                type="button"
                className="av-grip"
                title={f.name + " · Arrow keys to move · Option + arrows to resize"}
                onPointerDown={(e) => begin(e, f)}
                onClick={(e) => select(f, e.shiftKey)}
                onKeyDown={(e) => {
                  if (!e.key.startsWith("Arrow")) return
                  e.preventDefault()
                  const step = e.shiftKey ? 40 : 8
                  if (e.altKey) {
                    send({
                      kind: "resize",
                      frame: f.id,
                      width: Math.max(
                        240,
                        Math.min(
                          4000,
                          f.width +
                            (e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0),
                        ),
                      ),
                      height: Math.max(
                        100,
                        Math.min(
                          8000,
                          f.height +
                            (e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0),
                        ),
                      ),
                    })
                    return
                  }
                  send({
                    kind: "move",
                    frames: selected.includes(f.id) ? selected : [f.id],
                    dx: e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0,
                    dy: e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0,
                  })
                }}
              >
                <GripHorizontalIcon />
                <span>
                  {f.group ? `${f.group} / ` : ""}
                  {viewLabel(f)}
                </span>
              </button>
              <div className="av-window" style={{ height: f.height * scale }}>
                {active.id === f.id && !f.note ? (
                  <div
                    style={
                      {
                        width: f.width,
                        height: f.height,
                        transform: `scale(${scale})`,
                        transformOrigin: "top left",
                        "--unscale": 1 / scale,
                      } as CSSProperties
                    }
                  >
                    <LiveFrame {...props} html={marked} />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => select(f, e.shiftKey)}
                    aria-label={`Select ${f.name}`}
                  >
                    <CanvasPicture
                      manager={manager}
                      frame={f}
                      revision={revision(f)}
                      cache={cache}
                    />
                  </button>
                )}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
