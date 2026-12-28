import {
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import {
  type Content,
  centreOf,
  fitView,
  keyTravel,
  moveBy,
  type Point,
  type Size,
  type View,
  wheelFactor,
  ZOOM_STEP,
  zoomInBounds,
  zoomLevel,
} from "./pan-zoom.ts"

export { usePointerPan } from "./use-pointer-pan.ts"

export type PanZoomModel = {
  room: Size | null
  content: Content | null
  free: View | null
  smooth: boolean
  panning: boolean
}

/** What Safari sends for a trackpad's pinch, in place of a wheel with Ctrl held. */
type Gesture = Event & { scale: number; clientX: number; clientY: number }

export function sameSize(a: Size | null, b: Size): boolean {
  return a !== null && a.width === b.width && a.height === b.height
}

function handlePanZoomKey(
  event: KeyboardEvent,
  actions: {
    moveView: (dx: number, dy: number, smooth: boolean) => void
    zoomIn: () => void
    zoomOut: () => void
    fit: () => void
  },
): void {
  if (event.metaKey || event.ctrlKey || event.altKey) return
  const travel = keyTravel(event.key, event.shiftKey)
  if (travel !== null) {
    event.preventDefault()
    actions.moveView(travel.x, travel.y, true)
  } else if (event.key === "+" || event.key === "=") actions.zoomIn()
  else if (event.key === "-" || event.key === "−") actions.zoomOut()
  else if (event.key === "0") actions.fit()
}

/** The pan and zoom of one drawing, shared by the viewport and the controls beside it. */
export function usePanZoom(options?: { maxFitScale?: number; minFitScale?: number }) {
  const maxFitScale = options?.maxFitScale ?? Number.POSITIVE_INFINITY
  const minFitScale = options?.minFitScale ?? 0
  const [model, setModel] = useState<PanZoomModel>({
    room: null,
    content: null,
    free: null,
    smooth: false,
    panning: false,
  })
  const latest = useRef(model)
  const update = useCallback((patch: Partial<PanZoomModel>) => {
    latest.current = { ...latest.current, ...patch }
    setModel(latest.current)
  }, [])

  const current = useCallback((): View | null => {
    const { room, content, free } = latest.current
    return room === null || content === null
      ? null
      : (free ?? fitView(room, content, maxFitScale, minFitScale))
  }, [maxFitScale, minFitScale])

  const zoomAround = useCallback(
    (factor: number, at: Point | null, smooth: boolean) => {
      const { room, content } = latest.current
      const view = current()
      if (view !== null && room !== null && content !== null)
        update({
          free: zoomInBounds(view, view.scale * factor, at ?? centreOf(room), {
            room,
            content,
            maxScale: maxFitScale,
            minScale: minFitScale,
          }),
          smooth,
        })
    },
    [current, maxFitScale, minFitScale, update],
  )
  const zoomIn = useCallback(() => zoomAround(ZOOM_STEP, null, true), [zoomAround])
  const zoomOut = useCallback(() => zoomAround(1 / ZOOM_STEP, null, true), [zoomAround])
  const fit = useCallback(() => update({ free: null, smooth: true }), [update])
  const moveView = useCallback(
    (dx: number, dy: number, smooth: boolean) => {
      const { room, content } = latest.current
      const view = current()
      if (view !== null && room !== null && content !== null)
        update({ free: moveBy(view, dx, dy, room, content), smooth })
    },
    [current, update],
  )

  const onKeyDown = (event: KeyboardEvent) =>
    handlePanZoomKey(event, { moveView, zoomIn, zoomOut, fit })

  const { room, content, free } = model
  const view =
    room !== null && content !== null
      ? (free ?? fitView(room, content, maxFitScale, minFitScale))
      : null
  const percent =
    view !== null && room !== null && content !== null
      ? Math.round(zoomLevel(view, room, content, maxFitScale, minFitScale) * 100)
      : 100

  return {
    view,
    content,
    percent,
    smooth: model.smooth,
    panning: model.panning,
    zoomIn,
    zoomOut,
    fit,
    onKeyDown,
    /** For PanZoomViewport only. */
    inner: { latest, update, current, zoomAround, maxFitScale, minFitScale },
  }
}

export type PanZoom = ReturnType<typeof usePanZoom>

export function useViewportSizeObservers(args: {
  frame: HTMLDivElement | null
  layer: RefObject<HTMLDivElement | null>
  measure: (layer: HTMLElement) => Content | null
  contentKey: string
  inner: PanZoom["inner"]
}) {
  const { frame, layer, measure, contentKey, inner } = args
  const { latest, update } = inner
  // biome-ignore lint/correctness/useExhaustiveDependencies: another drawing (contentKey) is measured again
  useLayoutEffect(() => {
    const element = layer.current
    if (element === null) return
    let live = true
    const take = () => {
      const size = live ? measure(element) : null
      if (size !== null && !sameSize(latest.current.content, size)) update({ content: size })
    }
    take()
    void document.fonts?.ready.then(take)
    return () => {
      live = false
    }
  }, [layer, measure, contentKey, latest, update])

  useLayoutEffect(() => {
    if (frame === null) return
    const take = () => {
      const size = { width: frame.clientWidth, height: frame.clientHeight }
      if (size.width > 0 && size.height > 0 && !sameSize(latest.current.room, size))
        update({ room: size })
    }
    take()
    if (typeof ResizeObserver === "undefined") return
    const watch = new ResizeObserver(take)
    watch.observe(frame)
    return () => watch.disconnect()
  }, [frame, latest, update])
}

export function useViewportWheelGestures(
  frame: HTMLDivElement | null,
  inner: PanZoom["inner"],
  wheel: "all" | "pinch" = "all",
) {
  const { latest, update, current, zoomAround, maxFitScale, minFitScale } = inner
  useEffect(() => {
    if (frame === null) return
    const at = (event: { clientX: number; clientY: number }): Point => {
      const box = frame.getBoundingClientRect()
      return { x: event.clientX - box.left, y: event.clientY - box.top }
    }
    const onWheel = (event: WheelEvent) => {
      if (wheel === "pinch" && !event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      zoomAround(wheelFactor(event), at(event), false)
    }
    let from = 1
    const onGestureStart = (event: Event) => {
      event.preventDefault()
      from = current()?.scale ?? 1
    }
    const onGestureChange = (event: Event) => {
      event.preventDefault()
      const gesture = event as Gesture
      const { room, content } = latest.current
      const view = current()
      if (view === null || room === null || content === null) return
      update({
        free: zoomInBounds(view, from * gesture.scale, at(gesture), {
          room,
          content,
          maxScale: maxFitScale,
          minScale: minFitScale,
        }),
        smooth: false,
      })
    }
    frame.addEventListener("wheel", onWheel, { passive: false })
    frame.addEventListener("gesturestart", onGestureStart)
    frame.addEventListener("gesturechange", onGestureChange)
    return () => {
      frame.removeEventListener("wheel", onWheel)
      frame.removeEventListener("gesturestart", onGestureStart)
      frame.removeEventListener("gesturechange", onGestureChange)
    }
  }, [frame, current, latest, maxFitScale, minFitScale, update, wheel, zoomAround])
}
