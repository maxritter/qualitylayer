// Deterministic interactive left-to-right Slice Flow architecture graph (Workflow model: Verify › Diagrams
// and App Model: ReviewWorkspace › Diagrams). Draws exact dependency waves from `Walkthrough.columns`
// and `Walkthrough.slices` with SVG Bezier connectors and lineage highlighting; zero LLM bookkeeping.

import { CheckIcon, CodeIcon, LayersIcon, ListIcon } from "lucide-react"
import { useMemo, useRef, useState } from "react"
import { isGeneratedPath } from "../../../core/review/generated.ts"
import type { WalkFile, WalkSlice, Walkthrough } from "../../../core/review/walkthrough.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { GraphViewport } from "../../step-page/GraphViewport.tsx"
import {
  dependencyEdgesOf,
  type GraphEdge,
  GraphEdges,
  lineageOf,
  provesLabel,
  stripInlineCode,
} from "../../step-page/graph-edges.tsx"

const readableOf = (slice: WalkSlice) => slice.files.filter((f) => !isGeneratedPath(f.path))

function waveColumnsOf(walk: Pick<Walkthrough, "slices" | "columns">): WalkSlice[][] {
  const byN = new Map(walk.slices.map((s) => [s.n, s]))
  if (walk.columns && walk.columns.length > 0) {
    const waves = walk.columns
      .map((col) =>
        col
          .map((entry) => byN.get(entry.n))
          .filter((slice): slice is WalkSlice => slice !== undefined),
      )
      .filter((col) => col.length > 0)
    if (waves.length > 0) return waves
  }
  return walk.slices.map((slice) => [slice])
}

function NodeMeta({ slice, readable }: { slice: WalkSlice; readable: readonly WalkFile[] }) {
  const proves = slice.points?.length ? provesLabel(slice.points) : null
  const add = slice.additions ?? 0
  const del = slice.deletions ?? 0
  const countLabel =
    readable.length > 0
      ? readable.length === 1
        ? "1 file"
        : `${readable.length} files`
      : slice.tasks.length === 1
        ? "1 task"
        : `${slice.tasks.length} tasks`
  return (
    <span className="rvw-flow-node-meta">
      <span>{countLabel}</span>
      {add > 0 ? <span className="plus">+{add}</span> : null}
      {del > 0 ? <span className="minus">−{del}</span> : null}
      {proves ? (
        <span className="rvw-chip" title={proves.title}>
          {proves.label}
        </span>
      ) : null}
    </span>
  )
}

function SliceFlowNode({
  slice,
  active,
  related,
  dimmed,
  done,
  onSelect,
  onHover,
}: {
  slice: WalkSlice
  active: boolean
  related: boolean
  dimmed: boolean
  done: boolean
  onSelect: () => void
  onHover: (n: number | null) => void
}) {
  const readable = readableOf(slice)
  const cls = [
    "rvw-flow-node",
    active ? "on" : "",
    !active && related ? "rel" : "",
    dimmed ? "dim" : "",
    done ? "viewed" : "",
  ]
    .filter(Boolean)
    .join(" ")
  return (
    <button
      type="button"
      className={cls}
      aria-pressed={active}
      data-graph-node={slice.n}
      data-testid={`slice-flow-node-${slice.n}`}
      onClick={onSelect}
      onMouseEnter={() => onHover(slice.n)}
      onMouseLeave={() => onHover(null)}
    >
      <span className="rvw-flow-node-h">
        <span className={`rvw-stack-num${done ? " done" : ""}`} aria-hidden="true">
          {done ? <CheckIcon className="size-3" strokeWidth={2.5} /> : slice.n}
        </span>
        <b>
          <InlineMarkdown text={slice.title} />
        </b>
      </span>
      <NodeMeta slice={slice} readable={readable} />
    </button>
  )
}

function SliceFlowFiles({
  sliceN,
  files,
  onOpenSlice,
}: {
  sliceN: number
  files: readonly WalkFile[]
  onOpenSlice?: (slice: number, file?: string | null) => void
}) {
  if (files.length === 0) return null
  return (
    <ul className="rvw-flow-files">
      {files.slice(0, 6).map((file) => {
        const add = file.additions ?? 0
        const del = file.deletions ?? 0
        return (
          <li key={file.path}>
            {onOpenSlice ? (
              <button
                type="button"
                className="q-link rvw-flow-file"
                onClick={() => onOpenSlice(sliceN, file.path)}
              >
                <code>{file.path}</code>
              </button>
            ) : (
              <code>{file.path}</code>
            )}
            {file.note ? <span className="rvw-flow-fnote">{file.note}</span> : null}
            <span className="rvw-flow-fstat">
              {add > 0 ? <span className="plus">+{add}</span> : null}
              {del > 0 ? <span className="minus">−{del}</span> : null}
            </span>
          </li>
        )
      })}
      {files.length > 6 ? (
        <li className="rvw-flow-more">+{files.length - 6} more files in this step</li>
      ) : null}
    </ul>
  )
}

function SliceFlowDetail({
  active,
  unlocks,
  onSelect,
  onOpenSlice,
}: {
  active: WalkSlice
  unlocks: readonly number[]
  onSelect: (n: number) => void
  onOpenSlice?: (slice: number, file?: string | null) => void
}) {
  const activeFiles = readableOf(active)
  const deps = active.dependsOn ?? []
  const proves = active.points?.length ? provesLabel(active.points) : null
  const hasLinks = deps.length > 0 || unlocks.length > 0 || Boolean(active.dependsReason)
  return (
    <div className="rvw-flow-detail" data-testid="slice-flow-detail">
      <div className="rvw-flow-detail-h">
        <div className="rvw-flow-detail-title">
          <b>
            Step {active.n} · {active.title}
          </b>
          {proves ? (
            <span className="rvw-chip pass" title={proves.title}>
              {proves.label}
            </span>
          ) : null}
        </div>
        {onOpenSlice ? (
          <button
            type="button"
            className="q-btn sm"
            onClick={() => onOpenSlice(active.n, activeFiles[0]?.path ?? null)}
          >
            <CodeIcon className="size-3.5" aria-hidden="true" />
            Open in Code
          </button>
        ) : null}
      </div>
      {active.summary !== "" ? (
        <p className="rvw-flow-sum">{stripInlineCode(active.summary)}</p>
      ) : null}
      {hasLinks ? (
        <div className="rvw-flow-links">
          {deps.map((n) => (
            <button key={`dep-${n}`} type="button" className="rvw-jump" onClick={() => onSelect(n)}>
              After step {n}
            </button>
          ))}
          {unlocks.map((n) => (
            <button key={`un-${n}`} type="button" className="rvw-jump" onClick={() => onSelect(n)}>
              Before step {n}
            </button>
          ))}
          {active.dependsReason ? (
            <span className="rvw-flow-note">{active.dependsReason}</span>
          ) : null}
        </div>
      ) : null}
      <SliceFlowFiles sliceN={active.n} files={activeFiles} onOpenSlice={onOpenSlice} />
    </div>
  )
}

function SliceFlowCanvas({
  visibleWaves,
  totalWaves,
  edges,
  activeN,
  related,
  hasLineage,
  isViewed,
  onSelect,
  onHover,
}: {
  visibleWaves: readonly { wave: readonly WalkSlice[]; index: number }[]
  totalWaves: number
  edges: readonly GraphEdge[]
  activeN: number
  related: ReadonlySet<number>
  hasLineage: boolean
  isViewed?: (file: WalkFile) => boolean
  onSelect: (n: number) => void
  onHover: (n: number | null) => void
}) {
  const canvasRef = useRef<HTMLDivElement | null>(null)
  return (
    <div className="rvw-flow-canvas" ref={canvasRef}>
      <GraphEdges canvasRef={canvasRef} edges={edges} related={related} hasFocus={hasLineage} />
      {visibleWaves.map(({ wave, index: waveIndex }) => (
        <div key={waveIndex} className="rvw-flow-col" data-testid="slice-flow-wave">
          <span className="rvw-flow-col-h">
            {totalWaves > 1 ? `Wave ${waveIndex + 1} · ${wave.length}` : "Steps"}
          </span>
          {wave.map((slice) => {
            const readable = readableOf(slice)
            const done = isViewed !== undefined && readable.length > 0 && readable.every(isViewed)
            return (
              <SliceFlowNode
                key={slice.n}
                slice={slice}
                active={slice.n === activeN}
                related={hasLineage && related.has(slice.n)}
                dimmed={hasLineage && !related.has(slice.n)}
                done={done}
                onSelect={() => onSelect(slice.n)}
                onHover={onHover}
              />
            )
          })}
        </div>
      ))}
    </div>
  )
}

export function SliceFlowGraph({
  walk,
  isViewed,
  onOpenSlice,
  initialSlice,
}: {
  walk: Pick<Walkthrough, "slices" | "columns">
  isViewed?: (file: WalkFile) => boolean
  onOpenSlice?: (slice: number, file?: string | null) => void
  initialSlice?: number | null
}) {
  const waves = useMemo(() => waveColumnsOf(walk), [walk])
  const edges = useMemo(() => dependencyEdgesOf(walk.slices), [walk.slices])
  const [selected, setSelected] = useState<number>(() => initialSlice ?? walk.slices[0]?.n ?? 1)
  const [hovered, setHovered] = useState<number | null>(null)
  const [waveFilter, setWaveFilter] = useState<"all" | number>("all")

  const active = walk.slices.find((s) => s.n === selected) ?? walk.slices[0] ?? null
  const focus = hovered ?? active?.n ?? null
  const lineage = useMemo(() => lineageOf(edges, focus), [edges, focus])
  const hasLineage = lineage.related.size > 1
  const unlocks = useMemo(
    () => (active ? edges.filter((e) => e.from === active.n).map((e) => e.to) : []),
    [edges, active],
  )
  const showWaveBar = waves.length >= 2 && walk.slices.length >= 6
  const visibleWaves =
    waveFilter === "all"
      ? waves.map((wave, index) => ({ wave, index }))
      : waves.map((wave, index) => ({ wave, index })).filter(({ index }) => index === waveFilter)

  if (walk.slices.length === 0 || active === null) return null

  const jumpTo = (n: number) => {
    setWaveFilter("all")
    setSelected(n)
  }

  const waveFilters = showWaveBar ? (
    <fieldset className="rvw-flow-waves" aria-label="Show one wave">
      <button
        type="button"
        className="rvw-flow-wave-btn"
        aria-pressed={waveFilter === "all"}
        onClick={() => setWaveFilter("all")}
      >
        <LayersIcon className="size-3" aria-hidden="true" />
        All {waves.length} waves
      </button>
      {waves.map((_, waveIndex) => (
        <button
          // biome-ignore lint/suspicious/noArrayIndexKey: ordered build waves
          key={waveIndex}
          type="button"
          className="rvw-flow-wave-btn"
          aria-pressed={waveFilter === waveIndex}
          onClick={() => setWaveFilter(waveIndex)}
        >
          <ListIcon className="size-3" aria-hidden="true" />
          Wave {waveIndex + 1}
        </button>
      ))}
    </fieldset>
  ) : null

  const detail = (
    <SliceFlowDetail
      active={active}
      unlocks={unlocks}
      onSelect={jumpTo}
      onOpenSlice={onOpenSlice}
    />
  )
  const contentKey = `${waveFilter}:${visibleWaves.map((w) => w.wave.map((s) => s.n).join(".")).join("|")}`

  return (
    <div className="rvw-flow" data-testid="slice-flow-graph">
      <GraphViewport
        title={`Change flow · ${walk.slices.length} ${walk.slices.length === 1 ? "step" : "steps"}`}
        contentKey={contentKey}
        barTestId="slice-flow-bar"
        filters={waveFilters}
        detail={detail}
        renderCanvas={() => (
          <SliceFlowCanvas
            visibleWaves={visibleWaves}
            totalWaves={waves.length}
            edges={edges}
            activeN={active.n}
            related={lineage.related}
            hasLineage={hasLineage}
            isViewed={isViewed}
            onSelect={setSelected}
            onHover={setHovered}
          />
        )}
      />
      {detail}
    </div>
  )
}
