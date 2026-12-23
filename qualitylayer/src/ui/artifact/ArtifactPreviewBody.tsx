import { LoaderCircleIcon, ScanIcon } from "lucide-react"
import type { MouseEvent, RefObject } from "react"
import { useQuery } from "../hooks.ts"
import { type ArtifactLayout, ArtifactPageFrame } from "./ArtifactPageFrame.tsx"
import { stillVersion, subjectOf } from "./artifact-preview-still.ts"
import { PreviewScrollHint } from "./PreviewControls.tsx"
import { previewAtEnd, previewWindow, type sectionPreview } from "./preview-layout.ts"

type SectionPreview = ReturnType<typeof sectionPreview>

type Evidence = { ref: string; title: string; text: string; role: string; source?: string }

export function PlanPinnedEvidence({ url }: { url: string | null }) {
  // The counter is a number of its own, so what stands here stays while it is read again.
  const { data } = useQuery(async () => {
    if (url === null) return null
    const response = await fetch(`${url}&evidence=1`, {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok || response.status === 204) return null
    return (await response.json()) as { evidence: Evidence[] }
  }, [url && subjectOf(url), url === null ? 0 : stillVersion(url)])
  if (!data?.evidence.length) return null
  return (
    <section className="space-y-2 border-t border-line p-3" aria-label="Product evidence">
      {data.evidence.map((item) => (
        <div key={item.ref} className="space-y-1">
          <strong className="text-sm">{item.title}</strong>
          <div className="text-xs text-muted-foreground">
            {[item.source, item.role].filter(Boolean).join(" · ")}
          </div>
          <p className="whitespace-pre-wrap break-words text-sm">{item.text}</p>
        </div>
      ))}
    </section>
  )
}

function PreviewFrameCrop({
  htmlText,
  state,
  name,
  width,
  layout,
  sized,
  drawn,
  sectionProblem,
  theme,
  onLayout,
}: {
  state?: string
  htmlText: string
  name: string
  width: number
  layout: ArtifactLayout | null
  sized: SectionPreview
  drawn: boolean
  sectionProblem: string | null
  theme: "light" | "dark" | undefined
  onLayout: (next: ArtifactLayout) => void
}) {
  const { scale, inset, region } = sized
  return (
    <span
      className="dg-prv-focus-window"
      style={{
        ...previewWindow(region, scale, inset),
        ...(drawn && !sectionProblem ? {} : { visibility: "hidden" }),
      }}
    >
      <span
        className="dg-prv-crop"
        inert
        style={{
          left: region ? -region.left * scale : 0,
          top: region ? -region.top * scale : 0,
        }}
      >
        <ArtifactPageFrame
          still
          state={state}
          html={htmlText}
          title={`${name}, a preview`}
          width={width}
          height={Math.max(900, layout?.height ?? 900)}
          scale={scale}
          theme={theme}
          onLayout={onLayout}
        />
      </span>
    </span>
  )
}

function PreviewWaitOverlay({ near }: { near: boolean }) {
  return (
    <span
      className="dg-prv-wait"
      data-loading={near ? "true" : undefined}
      {...(near ? { role: "status" } : { "aria-hidden": true })}
    >
      {near ? (
        <span>
          <LoaderCircleIcon size={13} aria-hidden="true" />
          Loading preview
        </span>
      ) : null}
    </span>
  )
}

export function ArtifactPreviewBody({
  viewport,
  name,
  section,
  width,
  layout,
  sized,
  scrolls,
  atEnd,
  onAtEnd,
  canEnlarge,
  onEnlarge,
  near,
  htmlText,
  drawn,
  sectionProblem,
  theme,
  onLayout,
  still,
}: {
  viewport: RefObject<HTMLDivElement | null>
  name: string
  section: string | undefined
  width: number
  layout: ArtifactLayout | null
  sized: SectionPreview
  scrolls: boolean
  atEnd: boolean
  onAtEnd: (value: boolean) => void
  canEnlarge: boolean
  onEnlarge: (event: MouseEvent<HTMLButtonElement>) => void
  near: boolean
  htmlText: string | null
  drawn: boolean
  sectionProblem: string | null
  theme: "light" | "dark" | undefined
  onLayout: (next: ArtifactLayout) => void
  still?: { url: string; ready: (width: number, height: number) => void; failed: () => void }
}) {
  const { pictureHeight, pictureWidth, shownHeight } = sized
  return (
    <div className="dg-prv-box">
      <div
        ref={viewport}
        className="dg-prv-view"
        data-testid="artifact-preview-viewport"
        data-scrolls={scrolls ? "true" : undefined}
        style={{ height: shownHeight }}
        onScroll={(event) => onAtEnd(previewAtEnd(event.currentTarget, false))}
        {...(scrolls
          ? {
              tabIndex: 0,
              role: "group",
              "aria-label": `${name}, a preview that scrolls`,
            }
          : {})}
      >
        <button
          type="button"
          className="shot"
          aria-label={`Enlarge ${name}`}
          disabled={!canEnlarge}
          onClick={onEnlarge}
          style={{
            height: pictureHeight,
            ...(section || still
              ? { width: pictureWidth, maxWidth: "100%", marginInline: "auto" }
              : {}),
          }}
          data-focused={section ? "true" : undefined}
        >
          {near && still ? (
            // biome-ignore lint/performance/noImgElement: this endpoint serves the immutable captured PNG
            <img
              key={still.url}
              src={still.url}
              alt=""
              decoding="async"
              style={{
                display: "block",
                width: "100%",
                height: "auto",
                visibility: drawn ? "visible" : "hidden",
              }}
              onLoad={(event) =>
                still.ready(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)
              }
              onError={still.failed}
            />
          ) : !still && near && htmlText !== null ? (
            <PreviewFrameCrop
              htmlText={htmlText}
              state={layout?.parts.find((p) => p.id === section)?.state}
              name={name}
              width={width}
              layout={layout}
              sized={sized}
              drawn={drawn}
              sectionProblem={sectionProblem}
              theme={theme}
              onLayout={onLayout}
            />
          ) : null}
          {sized.mode === "focus" && drawn ? (
            <span className="dg-prv-tag">
              <ScanIcon size={12} aria-hidden="true" />
              Focus area
            </span>
          ) : null}
          {sectionProblem ? (
            <span className="dg-prv-problem" role="status">
              {sectionProblem}
            </span>
          ) : null}
        </button>
      </div>
      {drawn || sectionProblem ? null : <PreviewWaitOverlay near={near} />}
      <PreviewScrollHint vertical={scrolls} atEnd={atEnd} />
    </div>
  )
}
