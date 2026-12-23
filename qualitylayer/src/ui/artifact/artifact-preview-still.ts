import { useEffect, useState } from "react"
import { parseArtifactReference } from "../../core/artifact/reference.ts"

export function planStillUrl(task: string, reference: string, version?: number) {
  return `/api/tasks/${encodeURIComponent(task)}/artifacts/${encodeURIComponent(reference)}/plan-still?v=${version ?? 0}`
}

export function frozenPlanReference(reference: string) {
  const file = parseArtifactReference(reference)?.file
  return /(?:^|\/)selection-[a-f0-9]{20}\.html$/.test(file ?? "")
}

type Still = { url: string; src: string | null }

export function usePlanStill(url: string | null, near: boolean) {
  const [result, setResult] = useState<Still | null>(null)
  const [image, setImage] = useState<{ url: string; width: number; height: number }>()
  useEffect(() => {
    if (!near || url === null) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)])
    let src: string | undefined
    void (async () => {
      try {
        const response = await fetch(url, { signal, cache: "no-store" })
        if (response.status !== 200 || response.headers.get("content-type") !== "image/png")
          throw new Error("No retained picture")
        const blob = await response.blob()
        if (controller.signal.aborted) return
        src = URL.createObjectURL(blob)
        setResult({ url, src })
      } catch {
        if (!controller.signal.aborted) setResult({ url, src: null })
      }
    })()
    return () => {
      controller.abort()
      if (src) URL.revokeObjectURL(src)
      setResult((previous) => (previous?.src === src ? null : previous))
    }
  }, [near, url])
  const current = result?.url === url ? result : null
  const src = current?.src ?? null
  const dimensions = image?.url === url ? image : undefined
  const available = url !== null && (current === null || src !== null)
  return {
    available,
    dimensions,
    still:
      src && url
        ? {
            url: src,
            ready: (width: number, height: number) => {
              if (width > 0 && height > 0) setImage({ url, width, height })
            },
            failed: () => setResult({ url, src: null }),
          }
        : undefined,
  }
}
