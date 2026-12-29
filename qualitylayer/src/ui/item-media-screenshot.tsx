import { Maximize2Icon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import type { ItemMedia as Media } from "../core/items.ts"
import type { Evidence } from "./api.ts"
import { FullscreenDialog } from "./reader/VisualParts.tsx"

type Shot = Extract<Media, { kind: "screenshot" }>

function useEvidenceImage(name: string, load?: (name: string) => Promise<Evidence>) {
  const [src, setSrc] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: Retry deliberately reloads the same evidence name.
  useEffect(() => {
    let live = true
    setSrc(null)
    setError(false)
    if (!load) {
      setError(true)
      return () => {
        live = false
      }
    }
    load(name)
      .then((found) => {
        if (!live) return
        if (found.kind === "image") setSrc(`data:${found.type};base64,${found.base64}`)
        else setError(true)
      })
      .catch(() => {
        if (live) setError(true)
      })
    return () => {
      live = false
    }
  }, [name, load, retry])
  return { src, error, retryLoad: () => setRetry((old) => old + 1) }
}

function ScreenshotCaption({ media }: { media: Shot }) {
  const proves = media.proves ?? []
  return (
    <figcaption className="side">
      {media.caption !== undefined ? <span>{media.caption}</span> : null}
      {proves.length > 0 ? (
        <span data-testid="proves">
          Proves {proves.map((p) => `Done ${p.n}: ${p.point.replace(/\.$/, "")}`).join("; ")}.
        </span>
      ) : null}
      {media.also !== undefined && media.also.length > 0 ? (
        <span>Also cited by {media.also.join(", ")}.</span>
      ) : null}
    </figcaption>
  )
}

/** A picture the checks saved, read from the task's evidence folder, with what it proves beside it. */
export function Screenshot({
  media,
  load,
}: {
  media: Shot
  load?: (name: string) => Promise<Evidence>
}) {
  const { name, caption } = media
  const { src, error, retryLoad } = useEvidenceImage(name, load)
  const [open, setOpen] = useState(false)
  const [actual, setActual] = useState(false)
  const thumbnail = useRef<HTMLButtonElement>(null)
  const enlarge = () => {
    setActual(false)
    setOpen(true)
  }
  return (
    <figure className="q-see m-0" data-testid="item-screenshot">
      <div className="rp-shot">
        {src !== null ? (
          <button
            type="button"
            className="shot"
            ref={thumbnail}
            aria-label={`Enlarge screenshot: ${caption ?? name}`}
            onClick={enlarge}
          >
            <img src={src} alt={caption ?? name} />
            <span className="item-screenshot-enlarge">
              <Maximize2Icon size={14} /> Enlarge screenshot
            </span>
          </button>
        ) : (
          <div className="item-screenshot-loading" role="status">
            {error ? (
              <div>
                <p>Could not load this screenshot.</p>
                <button type="button" className="q-btn sm" onClick={retryLoad}>
                  Try again
                </button>
              </div>
            ) : (
              "Loading screenshot…"
            )}
          </div>
        )}
      </div>
      <ScreenshotCaption media={media} />
      {src ? (
        <FullscreenDialog
          open={open}
          onClose={() => setOpen(false)}
          title={caption ?? name}
          bar={<b>{caption ?? name}</b>}
          returnFocus={thumbnail}
          testId="screenshot-overlay"
          style={{ width: "min(1800px, 96vw)", height: "auto", maxHeight: "92vh" }}
          actions={
            <button
              type="button"
              className="q-btn sm"
              aria-pressed={actual}
              onClick={() => setActual(!actual)}
            >
              {actual ? "Fit image" : "Actual size"}
            </button>
          }
        >
          <div className="item-screenshot-viewport" data-actual={actual}>
            <img src={src} alt={caption ?? name} />
          </div>
        </FullscreenDialog>
      ) : null}
    </figure>
  )
}
