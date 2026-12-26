import { ImageOffIcon } from "lucide-react"
import { type CSSProperties, type RefObject, useEffect, useRef, useState } from "react"
import type { Placement } from "../../../core/artifact/canvas-types.ts"
import { canvasPicture } from "../../api-artifacts.ts"
import type { ArtifactManager } from "../ArtifactManage.tsx"
import type { PictureCache } from "./picture-cache.ts"

type Job = { run: () => Promise<void>; signal: AbortSignal }
const queue: Job[] = []
let working = 0
function next() {
  while (working < 2 && queue.length) {
    const job = queue.shift()
    if (!job || job.signal.aborted) continue
    working++
    void job.run().finally(() => {
      working--
      next()
    })
  }
}

/** The colour of the picture's lower left corner, so the room around a small one reads as its page. */
function groundOf(image: HTMLImageElement): string | undefined {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 1
  const draw = canvas.getContext("2d")
  if (!draw) return undefined
  draw.drawImage(image, 0, image.naturalHeight - 1, 1, 1, 0, 0, 1, 1)
  const [r, g, b, a] = draw.getImageData(0, 0, 1, 1).data
  return a === 255 ? `rgb(${r} ${g} ${b})` : undefined
}

/** A strip this low in its box shows at its drawn size from its top left, instead of as a thin line. */
const SHORT = 0.45
/** One this much higher than its box shows its top at the box's width. */
const TALL = 1.5

type Fit = { src: string; shape?: "short" | "tall"; ground?: string }

function shapeOf(image: HTMLImageElement, box: HTMLElement): Fit["shape"] {
  const width = Math.min(image.naturalWidth, box.clientWidth)
  const share = (image.naturalHeight / image.naturalWidth) * (width / box.clientHeight)
  if (share < SHORT) return "short"
  return share > TALL ? "tall" : undefined
}

function measure(image: HTMLImageElement): Fit {
  const box = image.parentElement
  return {
    src: image.src,
    shape: box?.clientHeight ? shapeOf(image, box) : undefined,
    ground: groundOf(image),
  }
}

type Address = {
  scope: "task" | "project"
  id: string
  file: string
  query: Record<"source" | "revision" | "width" | "theme" | "section" | "state", string>
}
type Drawn = { src?: string; error?: string }

/** The picture as kept, or drawn now; an aborted request says nothing. */
async function draw(
  key: string,
  { scope, id, file, query }: Address,
  cache: PictureCache,
  signal: AbortSignal,
): Promise<Drawn | null> {
  const ready = cache.read(key)
  if (ready) return { src: ready }
  try {
    const result = await canvasPicture({ scope, id }, file, query, signal)
    if (signal.aborted) return null
    cache.store(key, result.image)
    return { src: result.image }
  } catch (cause) {
    if (signal.aborted) return null
    return { error: cause instanceof Error ? cause.message : "Preview unavailable" }
  }
}

/** The picture of `address`, drawn once `node` comes near the view; undefined while it draws. */
function usePicture(
  node: RefObject<HTMLElement | null>,
  address: Address | null,
  cache: PictureCache,
): Drawn | undefined {
  const [image, setImage] = useState<Drawn & { key: string }>()
  const key = JSON.stringify(address)
  useEffect(() => {
    const wanted = JSON.parse(key) as Address | null
    if (!node.current || !wanted) return
    const controller = new AbortController()
    const { signal } = controller
    const load = () => {
      const run = async () => {
        const drawn = await draw(key, wanted, cache, signal)
        if (drawn) setImage({ key, ...drawn })
      }
      if (cache.peek(key)) void run()
      else {
        queue.push({ signal, run })
        next()
      }
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        observer.disconnect()
        load()
      },
      { rootMargin: "160px" },
    )
    observer.observe(node.current)
    return () => {
      observer.disconnect()
      controller.abort()
    }
  }, [node, key, cache])
  if (image?.key === key) return image
  const kept = cache.peek(key)
  return kept ? { src: kept } : undefined
}

const flag = (on: boolean) => (on ? "" : undefined)

export function CanvasPicture({
  manager,
  frame,
  revision,
  cache,
  settle = false,
}: {
  manager: ArtifactManager
  frame: Placement
  revision: string
  cache: PictureCache
  /** In a thumbnail: the room around the picture takes its page's colour and a short one is cropped. */
  settle?: boolean
}) {
  const [fit, setFit] = useState<Fit>()
  const ref = useRef<HTMLSpanElement>(null)
  const { width, source, theme, section = "", state = "" } = frame
  const { scope, id } = manager.where
  const query = { source, revision, width: String(width), theme, section, state }
  const found = usePicture(ref, frame.note ? null : { scope, id, file: manager.file, query }, cache)
  const settled = found?.src !== undefined && fit?.src === found.src ? fit : undefined
  return (
    <span
      ref={ref}
      className="av-picture"
      data-short={flag(settled?.shape === "short")}
      data-tall={flag(settled?.shape === "tall")}
      style={settled?.ground ? ({ "--ground": settled.ground } as CSSProperties) : undefined}
    >
      <PictureContent
        frame={frame}
        found={found}
        onLoad={settle ? (image) => setFit(measure(image)) : undefined}
      />
    </span>
  )
}

function PictureContent({
  frame,
  found,
  onLoad,
}: {
  frame: Placement
  found: Drawn | undefined
  onLoad?: (image: HTMLImageElement) => void
}) {
  // biome-ignore lint/performance/noImgElement: a reference picture, kept as data in the canvas
  if (frame.image) return <img src={frame.image} alt={frame.note} />
  if (frame.note) return <span className="av-note">{frame.note}</span>
  if (found?.src)
    return (
      // biome-ignore lint/performance/noImgElement: the App's own drawing of this view
      <img
        loading="lazy"
        decoding="async"
        alt={frame.name}
        src={found.src}
        onLoad={(event) => onLoad?.(event.currentTarget)}
      />
    )
  if (found?.error)
    return (
      <span className="av-picture-note" title={found.error}>
        <ImageOffIcon aria-hidden="true" />
        Preview unavailable
      </span>
    )
  return (
    <span className="av-picture-note" role="status">
      Drawing…
    </span>
  )
}
