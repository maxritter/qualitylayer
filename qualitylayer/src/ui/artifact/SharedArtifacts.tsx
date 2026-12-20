import { FrameIcon, MonitorIcon, MoveVerticalIcon, SmartphoneIcon, ZoomInIcon } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import type { ComponentSectionView } from "../../factory-contracts.ts"
import { renderStaticComponentFallback } from "../components-protocol/index.ts"
import { FieldSelect } from "../kit/FieldSelect.tsx"
import { useFragments } from "../reader/fragments.ts"
import {
  hasSharedPreview,
  type SharedArtboard,
  type SharedCapture,
  sharedArtboards,
} from "./shared-artifact-model.ts"
import "./shared-artifacts.css"

export type SharedArtifactComment = {
  id: string
  doc: string
  remark: string
  author?: string
  resolved?: number
}

const EMPTY_STILLS: Record<string, SharedCapture> = {}

function useViewport(fit: boolean, hasArtifacts: boolean) {
  const [width, setWidth] = useState(() =>
    fit && typeof window !== "undefined" && window.innerWidth < 600 ? 390 : 1280,
  )
  const [height, setHeight] = useState(fit ? 480 : 800)
  const [zoom, setZoom] = useState(0)
  const [naturalWidth, setNaturalWidth] = useState(0)
  const [available, setAvailable] = useState(0)
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!fit || !hasArtifacts || !container.current) return
    let frame = 0
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setAvailable(entry.contentRect.width))
    })
    observer.observe(container.current)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [fit, hasArtifacts])
  const scale = fit && zoom === 0 && available ? Math.min(1, available / width) : 1
  const reset = () => {
    setZoom(0)
    setNaturalWidth(0)
  }
  return {
    width,
    setWidth,
    height,
    setHeight,
    zoom,
    setZoom,
    naturalWidth,
    setNaturalWidth,
    container,
    scale,
    reset,
  }
}

type Viewport = ReturnType<typeof useViewport>
type Gallery = { artifacts: SharedArtboard[]; current: SharedArtboard; fit: boolean }

function ArtifactTools({
  gallery,
  viewport,
  select,
  comment,
}: {
  gallery: Gallery
  viewport: Viewport
  select(file: string): void
  comment(): void
}) {
  const { artifacts, current, fit } = gallery
  return (
    <div className="shared-artifact-tools">
      <div className="shared-artifact-field">
        <FieldSelect
          label="Artboard"
          icon={<FrameIcon aria-hidden="true" />}
          value={current.file}
          options={artifacts.map((board) => ({ value: board.file, label: board.title }))}
          onChange={(file) => {
            select(file)
            viewport.reset()
          }}
        />
      </div>
      {!current.image && hasSharedPreview(current) ? (
        <>
          <div className="shared-artifact-field">
            <FieldSelect
              label="Width"
              icon={
                viewport.width === 390 ? (
                  <SmartphoneIcon aria-hidden="true" />
                ) : (
                  <MonitorIcon aria-hidden="true" />
                )
              }
              value={String(viewport.width)}
              options={[
                { value: "1280", label: "Desktop" },
                { value: "390", label: "Phone" },
              ]}
              onChange={(next) => viewport.setWidth(Number(next))}
            />
          </div>
          <div className="shared-artifact-field">
            <FieldSelect
              label="Height"
              icon={<MoveVerticalIcon aria-hidden="true" />}
              value={String(viewport.height)}
              options={[
                ...(fit ? [{ value: "480", label: "480 px" }] : []),
                { value: "800", label: "800 px" },
                { value: "1600", label: "1600 px" },
                { value: "2400", label: "2400 px" },
              ]}
              onChange={(next) => viewport.setHeight(Number(next))}
            />
          </div>
        </>
      ) : null}
      {fit && hasSharedPreview(current) ? (
        <div className="shared-artifact-field">
          <FieldSelect
            label="Zoom"
            icon={<ZoomInIcon aria-hidden="true" />}
            value={String(viewport.zoom)}
            options={[
              { value: "0", label: "Fit" },
              { value: "1", label: "Actual size" },
            ]}
            onChange={(next) => viewport.setZoom(Number(next))}
          />
        </div>
      ) : null}
      <button type="button" onClick={comment}>
        Give feedback
      </button>
    </div>
  )
}

function CapturedPreview({ board, viewport }: { board: SharedArtboard; viewport: Viewport }) {
  return (
    // biome-ignore lint/performance/noImgElement: decrypted data-URI captures stay local and need their native pixel width
    <img
      key={board.file}
      alt={board.title}
      src={board.image}
      onLoad={(event) => viewport.setNaturalWidth(event.currentTarget.naturalWidth)}
      style={
        viewport.zoom === 1
          ? { width: viewport.naturalWidth || "auto", maxWidth: "none" }
          : { width: "100%", maxWidth: viewport.naturalWidth || "100%", marginInline: "auto" }
      }
    />
  )
}

function HtmlPreview({
  board,
  viewport,
  source,
  fit,
}: {
  board: SharedArtboard
  viewport: Viewport
  source: string
  fit: boolean
}) {
  return (
    <div
      style={
        fit
          ? {
              width: viewport.width * viewport.scale,
              height: viewport.height * viewport.scale,
              marginInline: "auto",
            }
          : undefined
      }
    >
      <iframe
        title={`Shared artifact: ${board.title}`}
        srcDoc={source}
        sandbox=""
        referrerPolicy="no-referrer"
        style={{
          width: viewport.width,
          height: viewport.height,
          ...(fit ? { transform: `scale(${viewport.scale})`, transformOrigin: "top left" } : {}),
        }}
      />
    </div>
  )
}

function ArtifactPreview({
  gallery,
  viewport,
  source,
  owner,
}: {
  gallery: Gallery
  viewport: Viewport
  source: string
  owner: string
}) {
  const { current, fit } = gallery
  return (
    <div
      ref={viewport.container}
      data-fit-width={fit ? viewport.width : undefined}
      data-fit-height={fit ? viewport.height : undefined}
      data-fit-zoom={fit ? viewport.zoom : undefined}
    >
      <section
        className="shared-artifact-scroll focus-visible:-outline-offset-2"
        aria-label={`Shared artifact preview: ${current.title}`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: this overflow region receives keyboard scrolling keys
        tabIndex={0}
      >
        {current.image ? (
          <CapturedPreview board={current} viewport={viewport} />
        ) : current.html && !current.needsCapture ? (
          <HtmlPreview board={current} viewport={viewport} source={source} fit={fit} />
        ) : (
          <p className="shared-artifact-unavailable">
            This artboard has no captured preview. Ask {owner} to refresh the shared link.
          </p>
        )}
      </section>
    </div>
  )
}

export function SharedArtifacts({
  docs,
  theme,
  comments = [],
  onComment,
  fit = false,
  stills = EMPTY_STILLS,
  owner = "the owner",
  artboards,
  componentSections,
}: {
  docs: Record<string, string>
  theme: string
  comments?: SharedArtifactComment[]
  onComment: (file: string, title: string) => void
  fit?: boolean
  stills?: Record<string, SharedCapture>
  owner?: string
  /** Already validated standalone pages; workflow publications keep the existing source filter. */
  artboards?: SharedArtboard[]
  /** Optional custom component sections rendered strictly as static Tier 1 fallbacks (zero scripts/iframes). */
  componentSections?: readonly ComponentSectionView[]
}) {
  const artifacts = useMemo(
    () => artboards ?? sharedArtboards(docs, stills, fit),
    [artboards, docs, stills, fit],
  )
  const [selected, setSelected] = useState("")
  const current = artifacts.find((board) => board.file === selected) ?? artifacts[0]
  const viewport = useViewport(fit, artifacts.length > 0)
  const html = current?.html
  // The inert preview is made by /fragments.js; until it has arrived the frame stays empty.
  const { fragments } = useFragments()
  const source = useMemo(
    () => (html && fragments !== null ? fragments.sharedArtifactHtml(html, theme) : ""),
    [html, theme, fragments],
  )
  const staticTheme: "light" | "dark" = theme === "dark" ? "dark" : "light"
  const staticComponents =
    componentSections && componentSections.length > 0 ? (
      <div className="shared-component-sections" data-testid="shared-component-sections">
        {componentSections.map((section) => (
          <section
            key={`${section.component}:${section.componentDigest}`}
            className="shared-component-section"
            aria-label={section.title}
          >
            <h3>{section.title}</h3>
            {renderStaticComponentFallback(section, staticTheme)}
          </section>
        ))}
      </div>
    ) : null
  if (!current && !staticComponents) return null
  if (!current) {
    return (
      <section
        className={`shared-artifacts${fit ? " shared-artifacts-fit" : ""}`}
        aria-label="Shared components"
        data-testid="shared-artifacts"
      >
        <header>
          <h2>Components</h2>
          <span>Static preview · scripts stay disabled</span>
        </header>
        {staticComponents}
      </section>
    )
  }
  const gallery = { artifacts, current, fit }
  const said = comments.filter((comment) => comment.doc === current.file)
  const label = !fit
    ? "Shared preview · scripts stay disabled"
    : current.image
      ? "Captured preview"
      : "Shared preview"
  return (
    <section
      className={`shared-artifacts${fit ? " shared-artifacts-fit" : ""}`}
      aria-label="Shared artifacts"
      data-testid="shared-artifacts"
    >
      <header>
        <h2>{fit ? current.title : "Artifacts"}</h2>
        <span>{label}</span>
      </header>
      <ArtifactTools
        gallery={gallery}
        viewport={viewport}
        select={setSelected}
        comment={() => onComment(current.file, current.title)}
      />
      {current.purpose ? <p>{current.purpose}</p> : null}
      <ArtifactPreview gallery={gallery} viewport={viewport} source={source} owner={owner} />
      {staticComponents}
      {said.length ? (
        <ul aria-label={`Feedback on ${current.title}`}>
          {said.map((comment) => (
            <li key={comment.id}>
              <b>{comment.author ?? "Reviewer"}</b> · {comment.remark}
              {comment.resolved !== undefined ? <small> · Resolved</small> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
