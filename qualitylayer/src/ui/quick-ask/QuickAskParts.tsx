import {
  CheckIcon,
  ClockIcon,
  FileTextIcon,
  ImageIcon,
  MessageSquareIcon,
  XIcon,
} from "lucide-react"
import { useEffect, useMemo } from "react"
import type { CanvasRequest } from "../../core/artifact/canvas-assignment-types.ts"
import type { QuickAskResult } from "./deliver.ts"
import type { QuickAskMark, ScreenBox } from "./store.ts"

const WIDTH = 380

export type Landed = Extract<QuickAskResult, { where: string }>
export type Status = { at: QuickAskMark["at"] } & (
  | { kind: "sending" }
  | { kind: "done"; result: Landed }
)
export type Failed = {
  /** The message's own id: each one that failed opens a field of its own. */
  id: string
  mark: QuickAskMark
  text: string
  files: readonly File[]
  reason: string
  /** They were to go at once, not with the decision. */
  now?: boolean
  canvas?: CanvasRequest
  /** The place the person was writing at when it failed: that field is not taken from them. */
  after?: string
}

const kb = (n: number) =>
  n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`

/** A pasted picture has no useful name: it gets one, numbered after the first. */
export function named(files: readonly File[], pasted: boolean, before: number): File[] {
  return files.map((file, index) =>
    pasted && file.type.startsWith("image/")
      ? new File(
          [file],
          `Pasted image${before + index ? ` ${before + index + 1}` : ""}.${file.type.split("/")[1] || "png"}`,
          { type: file.type },
        )
      : file,
  )
}

const EDGE = 12
const GAP = 8

/** The largest share of any one place the field would hide at `top`. */
function hidden(top: number, height: number, places: readonly ScreenBox[]): number {
  return Math.max(
    ...places.map((box) => {
      const covered = Math.min(top + height, box.y + box.height) - Math.max(top, box.y)
      return covered <= 0 ? 0 : covered / Math.max(1, box.height)
    }),
  )
}

/**
 * Where the field opens: at `at`, inside `bounds` (the artifact's canvas, else the window). With places
 * to `avoid`: below all of them, else above all of them, else in the gap between places that hides
 * the least of any one place (the newest place's side first), so it never covers the App's header.
 */
export function place(
  at: QuickAskMark["at"],
  height = 200,
  width = WIDTH,
  avoid: readonly ScreenBox[] = [],
  bounds?: ScreenBox,
) {
  if (window.innerWidth <= 640) return { left: 8, right: 8, bottom: 16 }
  const area = bounds ?? { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }
  const right = Math.min(area.x + area.width, window.innerWidth)
  const floor = Math.min(area.y + area.height, window.innerHeight)
  const ceiling = Math.max(0, area.y) + EDGE
  const left = Math.max(Math.max(0, area.x) + EDGE, Math.min(at.x, right - width - EDGE))
  const low = Math.max(ceiling, floor - height - EDGE)
  const inside = (top: number) => Math.min(Math.max(top, ceiling), low)
  const shown = avoid.filter((box) => box.width > 0 || box.height > 0)
  if (!shown.length) return { left, top: inside(at.y) }
  const newestFirst = [...shown].reverse()
  const candidates = [
    Math.max(...shown.map((box) => box.y + box.height)) + GAP,
    Math.min(...shown.map((box) => box.y)) - GAP - height,
    ...newestFirst.map((box) => box.y + box.height + GAP),
    ...newestFirst.map((box) => box.y - GAP - height),
    low,
    ceiling,
  ].map(inside)
  let best = candidates[0] as number
  for (const top of candidates)
    if (hidden(top, height, shown) < hidden(best, height, shown)) best = top
  return { left, top: best }
}

export { boundsOf } from "./bounds.ts"

function statusIcon(result: Landed | null) {
  if (result === null) return <span className="qa-spin" aria-hidden="true" />
  if (result.status === "queued" || result.status === "staged")
    return <ClockIcon size={14} aria-hidden="true" />
  return <CheckIcon size={14} aria-hidden="true" />
}

export function statusLabel(result: Landed | null, agentName: string) {
  if (result?.status === "kept") return "Comment added · goes back with your decision"
  if (result === null) return `Sending to ${agentName}…`
  if (result.status === "queued") return `Queued · ${agentName} reads it after this step`
  if (result.status === "staged") return "Ready in the agent panel · Start sends it"
  return result.where === "terminal"
    ? `Typed into ${agentName}’s terminal`
    : `In ${agentName}’s conversation`
}

export function StatusLine({
  status,
  agentName,
  show,
  onOpen,
}: {
  status: Status
  agentName: string
  show?: () => void
  onOpen: () => void
}) {
  const result = status.kind === "done" ? status.result : null
  const phase = result === null ? "sending" : result.status
  return (
    <div
      className={`qa-status ${phase}`}
      data-testid="quick-ask-status"
      role="status"
      style={place(status.at, 60)}
    >
      {statusIcon(result)}
      <span>{statusLabel(result, agentName)}</span>
      {result !== null && result.status !== "kept" && show ? (
        <button
          type="button"
          className="q-link"
          onClick={() => {
            onOpen()
            show()
          }}
        >
          Open
        </button>
      ) : null}
    </div>
  )
}

function ChipThumb({ file, url }: { file: File; url: string | null }) {
  if (url) return <img src={url} alt="" className="qa-thumb" />
  if (file.type.startsWith("image/")) return <ImageIcon size={13} aria-hidden="true" />
  return <FileTextIcon size={13} aria-hidden="true" />
}

export function Chips({
  files,
  fresh,
  onRemove,
}: {
  files: readonly File[]
  fresh: number
  onRemove: (index: number) => void
}) {
  const urls = useMemo(
    () => files.map((file) => (file.type.startsWith("image/") ? URL.createObjectURL(file) : null)),
    [files],
  )
  useEffect(
    () => () => {
      for (const url of urls) if (url) URL.revokeObjectURL(url)
    },
    [urls],
  )
  if (!files.length) return null
  return (
    <ul className="qa-files edit" aria-label="Attached files">
      {files.map((file, index) => (
        <li
          key={`${file.name}:${file.size}:${file.lastModified}`}
          title={`${file.name} · ${kb(file.size)}`}
          className={index >= files.length - fresh ? "fresh" : undefined}
        >
          <ChipThumb file={file} url={urls[index] ?? null} />
          <span>{file.name}</span>
          <button
            type="button"
            className="qa-x sm"
            aria-label={`Remove ${file.name}`}
            onClick={() => onRemove(index)}
          >
            <XIcon size={12} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  )
}

export function MarkOverlays({ mark }: { mark: QuickAskMark }) {
  const boxClass =
    mark.kind === "artifact" && mark.boxes?.length === 1 && mark.region ? "qa-region" : "qa-hl"
  return (
    <>
      {mark.boxes?.map((box) => (
        <i
          key={`${box.x}:${box.y}:${box.width}`}
          className={boxClass}
          aria-hidden="true"
          style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
        />
      ))}
      {mark.pin ? (
        <i className="qa-pin" aria-hidden="true" style={{ left: mark.pin.x, top: mark.pin.y }}>
          <MessageSquareIcon size={12} />
        </i>
      ) : null}
    </>
  )
}
