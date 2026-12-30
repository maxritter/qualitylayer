import { useMemo, useRef, useState } from "react"
import { withBridge } from "../../server/artifact-bridge.ts"
import { useQuery } from "../hooks.ts"
import { type ArtifactLayout, ArtifactPageFrame } from "./ArtifactPageFrame.tsx"
import { scrollAsAsked } from "./artifact-page-keys.ts"
import type { ArtifactViewer } from "./use-artifact-viewer.ts"
import { packedVisit, visitIdentity } from "./visit-store.ts"

const MISSING = "The version you last saw is unavailable."

function previousCaption(state: string | undefined, layout: ArtifactLayout | undefined) {
  if (!state || !layout || layout.states?.includes(state)) return "Last seen"
  return `Last seen · No “${state}” state in this version`
}

export function LastVisit({ viewer }: { viewer: ArtifactViewer }) {
  const { comparison, view } = viewer
  const { scale, width, theme } = view
  const [layout, setLayout] = useState<ArtifactLayout>()
  const height = layout?.height ?? 900
  const state = view.activeState
  const box = useRef<HTMLElement>(null)
  const manager = viewer.folder.pageManager
  const visit = comparison.snapshot
  const { data: recovered, error } = useQuery(
    async (signal) => {
      if (visit?.html !== undefined) return null
      if (!visit?.source || !manager?.api.artifactHistory || !manager.api.artifactRevision)
        throw new Error(MISSING)
      const { where, file } = manager
      const history = await manager.api.artifactHistory(where, file)
      const match = history.find((entry) => entry.revision === visit.source)
      signal.throwIfAborted()
      if (!match) throw new Error(MISSING)
      const packed = packedVisit(await manager.api.artifactRevision(where, file, match.id))
      if ((await visitIdentity(packed)) !== visit.identity) throw new Error(MISSING)
      signal.throwIfAborted()
      return packed
    },
    [
      manager?.where.scope,
      manager?.where.id,
      manager?.file,
      visit?.identity,
      visit?.html !== undefined,
    ],
  )
  const packed = visit?.html ?? recovered
  const html = useMemo(() => (packed === null ? null : withBridge(packed)), [packed])
  return (
    <section ref={box} className="dg-cvs ar-last" aria-label="Last seen">
      <div className="ar-caption">{previousCaption(state, layout)}</div>
      {error && !html ? (
        <div className="ar-history-missing" role="status">
          {MISSING}{" "}
          <button
            type="button"
            className="q-btn sm"
            onClick={() => {
              comparison.close()
              viewer.setManaging(true)
            }}
          >
            Source and history
          </button>
        </div>
      ) : null}
      {!html && !error ? <p role="status">Loading last visit…</p> : null}
      {html ? (
        <div className="dg-stage" style={{ width: width * scale, height: height * scale }}>
          <ArtifactPageFrame
            title="Last seen"
            html={html}
            className="dg-frame"
            width={width}
            height={height}
            scale={scale}
            theme={theme}
            {...(state ? { state } : {})}
            onLayout={setLayout}
            onScroll={(scroll) => scrollAsAsked(box.current, scroll, scale)}
            blank="card"
          />
        </div>
      ) : null}
    </section>
  )
}
