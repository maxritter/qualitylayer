// The steps of a build as a graph, left to right in the order they can be built: the steps of one wave
// can run side by side. Calm: only the step in work has a colour. A click shows a step under the graph.

import { CheckIcon } from "lucide-react"
import { type CSSProperties, useMemo, useRef, useState } from "react"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { GraphViewport } from "../../step-page/GraphViewport.tsx"
import {
  dependencyEdgesOf,
  type GraphEdge,
  GraphEdges,
  lineageOf,
  stripInlineCode,
} from "../../step-page/graph-edges.tsx"
import { StepDetail } from "./StepDetail.tsx"
import type { BoardStep, BuildView } from "./view.ts"
import { standsWords } from "./view-read.ts"

/** Wide graphs scroll instead of getting smaller than this. */
const SMALLEST = 0.85

/** The steps by wave; without recorded waves they follow each other. */
export function wavesOf({ steps, columns }: BuildView): BoardStep[][] {
  const waves = columns
    .map((wave) => wave.flatMap(({ n }) => steps.find((step) => step.n === n) ?? []))
    .filter((wave) => wave.length > 0)
  return waves.length > 0 ? waves : steps.map((step) => [step])
}

type Lineage = {
  selected: number
  /** The steps the one in focus rests on or leads to; empty when it stands alone. */
  related: ReadonlySet<number>
}

function nodeClass({ n, status }: BoardStep, { selected, related }: Lineage): string {
  const kin = related.has(n) ? "rel" : "dim"
  const mark = n === selected ? "sel" : related.size > 0 ? kin : ""
  return `ib-gnode ${status} ${mark}`.trimEnd()
}

type NodeActs = { onSelect: (n: number) => void; onHover: (n: number | null) => void }

function StepNode({
  step,
  lineage,
  onSelect,
  onHover,
}: { step: BoardStep; lineage: Lineage } & NodeActs) {
  const { n, title, status } = step
  return (
    <button
      type="button"
      className={nodeClass(step, lineage)}
      aria-pressed={n === lineage.selected}
      data-graph-node={n}
      data-graph-focus={n === lineage.selected || undefined}
      data-testid={`implement-graph-step-${n}`}
      onClick={() => onSelect(n)}
      onMouseEnter={() => onHover(n)}
      onMouseLeave={() => onHover(null)}
    >
      <span className="ib-gnode-h">
        <span className="ib-gnode-badge" aria-hidden="true">
          {status === "done" ? <CheckIcon className="size-3" strokeWidth={2.5} /> : n}
        </span>
        <b title={stripInlineCode(title)}>
          <InlineMarkdown text={title} />
        </b>
      </span>
      <span className="ib-gnode-sub">{standsWords(step)}</span>
    </button>
  )
}

function Canvas({
  waves,
  edges,
  lineage,
  ...acts
}: {
  waves: readonly (readonly BoardStep[])[]
  edges: readonly GraphEdge[]
  lineage: Lineage
} & NodeActs) {
  const canvas = useRef<HTMLDivElement | null>(null)
  return (
    <div className="ib-graph" ref={canvas} style={{ "--waves": waves.length } as CSSProperties}>
      <GraphEdges
        canvasRef={canvas}
        edges={edges}
        related={lineage.related}
        hasFocus={lineage.related.size > 0}
      />
      {waves.map((wave, at) => (
        <div key={wave[0]?.n} className="ib-gcol" data-testid="implement-stack-wave">
          <span className="ib-gcol-h">{`Wave ${at + 1} · ${wave.length}`}</span>
          {wave.map((step) => (
            <StepNode key={step.n} step={step} lineage={lineage} {...acts} />
          ))}
        </div>
      ))}
    </div>
  )
}

/** The graph starts at the step in work or stopped in, else at the first one that is not done. */
export const startOf = (steps: readonly BoardStep[]) =>
  steps.find(({ status }) => status === "run") ??
  steps.find(({ cards }) => cards.some(({ state }) => state === "stopped")) ??
  steps.find(({ status }) => status !== "done") ??
  steps[0]

export function StackGraph({
  view,
  onCode,
  onShow,
}: {
  view: BuildView
  onCode: (step: number) => void
  /** Shows the step in the list. */
  onShow: (step: number) => void
}) {
  const { steps } = view
  const waves = wavesOf(view)
  const edges = useMemo(() => dependencyEdgesOf(steps), [steps])
  const [picked, setPicked] = useState<number | null>(null)
  const [hovered, setHovered] = useState<number | null>(null)
  const active = steps.find(({ n }) => n === picked) ?? startOf(steps)
  if (active === undefined) return null
  const { related } = lineageOf(edges, hovered ?? active.n)
  const lineage = { selected: active.n, related: related.size > 1 ? related : new Set<number>() }
  const detail = (
    <StepDetail
      step={active}
      unlocks={edges.filter(({ from }) => from === active.n).map(({ to }) => to)}
      onCode={onCode}
      onPick={setPicked}
      onShow={onShow}
    />
  )
  return (
    <div className="ib-graph-wrap" data-testid="implement-stack-graph">
      <GraphViewport
        title={`Order of the ${steps.length} steps`}
        contentKey={`${waves.length}:${steps.map(({ n }) => n).join(",")}`}
        barTestId="implement-stack-bar"
        minFitScale={SMALLEST}
        detail={detail}
        renderCanvas={() => (
          <Canvas
            waves={waves}
            edges={edges}
            lineage={lineage}
            onSelect={setPicked}
            onHover={setHovered}
          />
        )}
      />
      {detail}
    </div>
  )
}
