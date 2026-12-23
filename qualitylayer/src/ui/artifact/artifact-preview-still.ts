import { useCallback, useEffect, useRef, useState } from "react"
import { parseArtifactReference } from "../../core/artifact/reference.ts"

export function planStillUrl(task: string, reference: string, version?: number) {
  return `/api/tasks/${encodeURIComponent(task)}/artifacts/${encodeURIComponent(reference)}/plan-still?v=${version ?? 0}`
}

export const isPlanStill = (url: string) => /\/plan-still\?/.test(url)

export function frozenPlanReference(reference: string) {
  const file = parseArtifactReference(reference)?.file
  return /(?:^|\/)selection-[a-f0-9]{20}\.html$/.test(file ?? "")
}

/** What a picture is of: its address without the counter that moves with every event of the task. */
const subjectOf = (url: string) => url.replace(/([?&])v=\d+&?/, "$1")

type Still = { subject: string; blob: Blob | null; src: string | null }

async function sameBytes(a: Blob | null, b: Blob): Promise<boolean> {
  if (a === null || a.size !== b.size) return false
  const [one, two] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()])
  const left = new Uint8Array(one)
  return new Uint8Array(two).every((byte, at) => byte === left[at])
}

/** The server's picture, or null when it keeps none; a request that got no answer throws. */
async function readStill(url: string, signal: AbortSignal): Promise<Blob | null> {
  const response = await fetch(url, { signal, cache: "no-store" })
  if (response.status !== 200 || response.headers.get("content-type") !== "image/png") return null
  return response.blob()
}

/** Asks for the picture and shows it, unless it has the bytes of the one already shown. */
async function refreshStill(
  url: string,
  signal: AbortSignal,
  held: () => Still | null,
  show: (next: Still) => void,
): Promise<void> {
  const none: Still = { subject: subjectOf(url), blob: null, src: null }
  const blob = await readStill(url, AbortSignal.any([signal, AbortSignal.timeout(10_000)])).catch(
    // Without an answer the picture already shown stays; only a first request shows that there is none.
    () => (held()?.src ? undefined : null),
  )
  if (blob === undefined) return
  const same = blob !== null && (await sameBytes(held()?.blob ?? null, blob))
  if (signal.aborted || same) return
  show(blob === null ? none : { ...none, blob, src: URL.createObjectURL(blob) })
}

/** The picture on the page, whose address is given back when another takes its place. */
function useHeldStill(url: string | null, subject: string | null, near: boolean) {
  const [result, setResult] = useState<Still | null>(null)
  const held = useRef<Still | null>(null)
  const show = useCallback((next: Still | null) => {
    const old = held.current?.src
    if (old && old !== next?.src) URL.revokeObjectURL(old)
    held.current = next
    setResult(next)
  }, [])
  // Leaving the reading area, another artifact and the page's end let the picture go.
  useEffect(() => (near && subject !== null ? () => show(null) : undefined), [near, subject, show])
  useEffect(() => {
    const controller = new AbortController()
    if (near && url !== null) void refreshStill(url, controller.signal, () => held.current, show)
    return () => controller.abort()
  }, [near, url, show])
  return { result, show }
}

/**
 * The retained picture of a Plan's artifact. It is asked for again after every event of the task,
 * and stays on the page meanwhile: only a picture with other bytes, or none, takes its place.
 */
export function usePlanStill(url: string | null, near: boolean) {
  const subject = url === null ? null : subjectOf(url)
  const { result, show } = useHeldStill(url, subject, near)
  const [image, setImage] = useState<{ subject: string; width: number; height: number }>()
  const current = result?.subject === subject ? result : null
  const src = current?.src ?? null
  const dimensions = image?.subject === subject ? image : undefined
  const available = url !== null && (current === null || src !== null)
  return {
    available,
    dimensions,
    still:
      src && subject !== null
        ? {
            url: src,
            ready: (width: number, height: number) => {
              if (width > 0 && height > 0) setImage({ subject, width, height })
            },
            failed: () => show({ subject, blob: null, src: null }),
          }
        : undefined,
  }
}
