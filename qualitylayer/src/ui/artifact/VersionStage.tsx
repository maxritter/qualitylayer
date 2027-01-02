// One version drawn in the page's place, and an older one on its own, to read.

import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react"
import { useQuery } from "../hooks.ts"
import { LoadingState } from "../kit/LoadingState.tsx"
import { type ArtifactLayout, ArtifactPageFrame, CANVAS_PAD } from "./ArtifactPageFrame.tsx"
import { scrollAsAsked } from "./artifact-page-keys.ts"
import type { ArtifactViewer } from "./use-artifact-viewer.ts"
import { OlderLine } from "./VersionLine.tsx"

export function usePageOf(viewer: ArtifactViewer, version: number | undefined) {
  const { versions, folder } = viewer
  const manager = folder.pageManager
  const id = version === undefined ? undefined : versions.idOf(version)
  return useQuery(async () => {
    if (version === undefined || !manager) return null
    if (version === 0) return (await versions.base?.load()) ?? null
    if (id === undefined) throw new Error("This version is no longer kept.")
    if (!manager.api.artifactRevision) throw new Error("This version cannot be opened here.")
    return manager.api.artifactRevision(manager.where, manager.file, id)
  }, [manager?.where.scope, manager?.where.id, manager?.file, id])
}

/** As the viewer draws a page: fitted into the room there is, or as large as was chosen. */
export function scaleOf({ viewport, zoom }: ArtifactViewer["view"], space: number, width: number) {
  if (zoom !== "fit") return zoom
  if (space <= 0) return 0.5
  return viewport === "desktop" ? space / width : Math.min(1, space / width)
}

export function useRoom(box: RefObject<HTMLElement | null>) {
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setRoom(el.clientWidth)
    measure()
    const watcher = new ResizeObserver(measure)
    watcher.observe(el)
    return () => watcher.disconnect()
  }, [box])
  return room
}

type Stage = {
  html: string
  title: string
  width: number
  scale: number
  layout: ArtifactLayout | undefined
  onLayout: (layout: ArtifactLayout) => void
}

export function VersionStage({
  viewer,
  stage,
  box,
  children,
}: {
  viewer: ArtifactViewer
  stage: Stage
  box: RefObject<HTMLElement | null>
  children?: ReactNode
}) {
  const { html, title, width, scale, layout } = stage
  const { theme, activeState } = viewer.view
  const height = layout?.height ?? 900
  return (
    <div className="dg-stage" style={{ width: width * scale, height: height * scale }}>
      <ArtifactPageFrame
        title={title}
        html={html}
        className="dg-frame"
        width={width}
        height={height}
        scale={scale}
        theme={theme}
        full
        {...(activeState ? { state: activeState } : {})}
        onLayout={stage.onLayout}
        onScroll={(scroll) => scrollAsAsked(box.current, scroll, scale)}
        blank="card"
      />
      {children}
    </div>
  )
}

export function Waiting({
  error,
  retry,
  close,
}: {
  error: Error | null
  retry: () => void
  close: () => void
}) {
  return (
    <LoadingState
      kind="artifact"
      what="Opening the version"
      error={error}
      failedTitle="This version didn't load"
      onRetry={retry}
      back={{ label: "the current version", onClick: close }}
    />
  )
}

/** An older version in the page's place, to read. */
export function OlderVersion({ viewer, version }: { viewer: ArtifactViewer; version: number }) {
  const { view, versions } = viewer
  const box = useRef<HTMLElement>(null)
  const page = usePageOf(viewer, version)
  const [layout, setLayout] = useState<ArtifactLayout>()
  const room = useRoom(box)
  const width = Math.max(view.width, layout?.width ?? 0)
  const scale = scaleOf(view, room - CANVAS_PAD * 2 - 2, width)
  return (
    <div className="av-view">
      <OlderLine viewer={viewer} version={version} />
      <section
        ref={box}
        className="dg-cvs"
        aria-label={`Version ${version}`}
        data-testid="artifact-version"
      >
        {page.data === null ? (
          <Waiting error={page.error} retry={page.reload} close={versions.reset} />
        ) : (
          <VersionStage
            key={version}
            viewer={viewer}
            stage={{
              html: page.data,
              title: `Version ${version}`,
              width,
              scale,
              layout,
              onLayout: setLayout,
            }}
            box={box}
          />
        )}
      </section>
    </div>
  )
}
