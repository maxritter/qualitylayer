// The factory drawn as a column of stages between Start and End, with the lines between them.
import { CheckCircle2Icon, LaptopIcon, PlusIcon } from "lucide-react"
import { useMemo, useRef } from "react"
import type { FactorySpec } from "../../../factory-contracts.ts"
import type { DrawnStage } from "../draft-marks.ts"
import { plural, stageActiveTriggers } from "../factory-helpers.ts"
import { triggerIcon } from "../factory-icons.ts"
import type { ShownRun } from "../run-status.ts"
import { BlueprintStage } from "./BlueprintStage.tsx"
import type { EdgeSvg } from "./edge-routes.ts"
import { foldShortForm, heldWords, holderOf } from "./fold.ts"
import { useBlueprintEdges } from "./use-blueprint-edges.ts"
import "./blueprint.css"

function collectRunsByStage(
  spec: FactorySpec,
  runs: readonly ShownRun[],
): { byStage: Map<string, ShownRun[]>; doneCount: number } {
  const byStage = new Map<string, ShownRun[]>()
  let doneCount = 0
  for (const run of runs) {
    if (run.status === "completed" || run.shown === "completed") {
      doneCount += 1
      continue
    }
    const at = run.executingStageId ?? spec.blueprint.stageOrder[0]
    if (!at) continue
    const target = holderOf(spec, at)
    const list = byStage.get(target) ?? []
    list.push(run)
    byStage.set(target, list)
  }
  return { byStage, doneCount }
}

const LEGEND = [
  ["you", "needs you"],
  ["work", "building"],
  ["check", "checking"],
  ["todo", "no agent"],
  ["done", "done"],
  ["stop", "blocked"],
] as const

/** What the dots on the stages mean, once there are runs to mark. */
function RunLegend({ runs }: { runs: readonly ShownRun[] }) {
  if (runs.length === 0) return null
  return (
    <ul className="fac-bp-legend" aria-label="Run status legend">
      {LEGEND.map(([tone, words]) => (
        <li key={tone}>
          <span className="fac-bp-run" data-tone={tone} />
          {words}
        </li>
      ))}
    </ul>
  )
}

/** What starts the factory; opens its automations. */
function TriggerPill({ spec, onOpen }: { spec: FactorySpec; onOpen: () => void }) {
  const triggers = stageActiveTriggers(spec)
  const first = triggers[0] ?? "App"
  const Icon = triggerIcon(first)
  return (
    <button
      type="button"
      className="fac-bp-trig-pill"
      data-bp-node="__trig__"
      onClick={onOpen}
      title={`Triggers: ${triggers.join(" · ")}`}
    >
      <Icon size={14} aria-hidden="true" />
      <span>
        {first}
        {triggers.length > 1 ? ` +${triggers.length - 1}` : ""}
      </span>
    </button>
  )
}

function EdgeLines({
  edges,
  width,
  height,
}: {
  edges: readonly EdgeSvg[]
  width: number
  height: number
}) {
  return (
    <svg
      className="fac-bp-svg"
      width={width || undefined}
      height={height || undefined}
      aria-hidden="true"
    >
      {edges.map((e) => (
        <g key={e.id}>
          <path
            className="fac-bp-edge"
            d={e.d}
            data-kind={e.kind}
            data-active={e.active ? "true" : undefined}
            data-way={e.kind === "branch" ? e.pill?.way : undefined}
          />
          <path
            className="fac-bp-arrow"
            d={e.arrow}
            data-kind={e.kind === "loop" ? "loop" : undefined}
            data-active={e.active ? "true" : undefined}
            data-way={e.kind === "branch" ? e.pill?.way : undefined}
          />
        </g>
      ))}
    </svg>
  )
}

/** The words on the lines; each selects the stage it leads from. */
function EdgePills({
  edges,
  onSelectStage,
}: {
  edges: readonly EdgeSvg[]
  onSelectStage: (stageId: string) => void
}) {
  return (
    <div className="fac-bp-labels">
      {edges.map(({ id, pill }) =>
        pill ? (
          <button
            key={`pill-${id}`}
            type="button"
            className="fac-bp-epill"
            data-kind={pill.kind}
            data-way={pill.way}
            title={pill.way ? pill.text : undefined}
            style={{ left: pill.x, top: pill.y }}
            onClick={() => onSelectStage(pill.stageId)}
          >
            {pill.text}
          </button>
        ) : null,
      )}
    </div>
  )
}

function StartNode() {
  return (
    <li>
      <div className="fac-bp-node" data-bp-node="__start__" data-quiet="true">
        <div className="fac-bp-top">
          <span className="fac-bp-ic">
            <PlusIcon size={14} aria-hidden="true" />
          </span>
          <span className="fac-bp-name">Start</span>
        </div>
        <div className="fac-bp-sub">
          <span className="fac-bp-who">
            <LaptopIcon size={13} aria-hidden="true" />
            On your computer
          </span>
        </div>
      </div>
    </li>
  )
}

const DONE_DOTS = 6

function DoneDots({ count }: { count: number }) {
  const shown = Math.min(count, DONE_DOTS)
  return (
    <div className="fac-bp-runs">
      {Array.from({ length: shown }).map((_, idx) => {
        const key = `done-dot-${count}-${idx}`
        return (
          <span key={key} className="fac-bp-run" data-tone={idx === shown - 1 ? "done" : "past"} />
        )
      })}
      {count > DONE_DOTS ? <span className="fac-bp-rcount">+{count - DONE_DOTS}</span> : null}
    </div>
  )
}

function EndNode({ doneCount }: { doneCount: number }) {
  return (
    <li>
      <div className="fac-bp-node" data-bp-node="__end__" data-quiet="true">
        <div className="fac-bp-top">
          <span className="fac-bp-ic">
            <CheckCircle2Icon size={14} aria-hidden="true" />
          </span>
          <span className="fac-bp-name">End</span>
          <span className="fac-bp-rcount">{plural(doneCount, "run")}</span>
        </div>
        {doneCount > 0 ? <DoneDots count={doneCount} /> : null}
      </div>
    </li>
  )
}

export function BlueprintGraph({
  spec,
  stages,
  runs,
  selectedStageId,
  highlightedStageId,
  onSelectStage,
  onOpenAutomations,
}: {
  spec: FactorySpec
  stages: readonly DrawnStage[]
  runs: readonly ShownRun[]
  selectedStageId: string | null
  highlightedStageId: string | null | undefined
  onSelectStage: (stageId: string | null) => void
  onOpenAutomations: () => void
}) {
  const graphRef = useRef<HTMLDivElement | null>(null)
  // A short form's checks and review stand on their stage, as the factory's file writes them.
  const folded = useMemo(() => foldShortForm(spec), [spec])
  const selected = selectedStageId === null ? null : holderOf(spec, selectedStageId)
  const { edges, width, height } = useBlueprintEdges(graphRef, folded, selected)
  const { byStage, doneCount } = collectRunsByStage(spec, runs)
  const drawnOwn = stages.filter(({ id }) => holderOf(spec, id) === id)
  /** What a draft does to a stage's checks is a change of that stage. */
  const drawn = drawnOwn.map((entry): DrawnStage => {
    const held = stages.some(
      (part) => part.id !== entry.id && part.mark && holderOf(spec, part.id) === entry.id,
    )
    const stage = folded.blueprint.stages[entry.id] ?? entry.stage
    return { ...entry, stage, ...(held && !entry.mark ? { mark: "changed" as const } : {}) }
  })

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: background click mirrors "All stages"; every node stays a button
    <div
      className="fac-bp"
      role="presentation"
      ref={graphRef}
      // A way that skips ahead runs beside the stages and needs the room.
      data-side={edges.some(({ kind }) => kind === "branch") || undefined}
      data-testid="factory-blueprint-graph"
      onClick={(e) => {
        const hit = (e.target as HTMLElement).closest("button, a, input, textarea, select")
        if (!hit && selectedStageId) onSelectStage(null)
      }}
    >
      <TriggerPill spec={spec} onOpen={onOpenAutomations} />
      <EdgeLines edges={edges} width={width} height={height} />
      <EdgePills edges={edges} onSelectStage={onSelectStage} />

      <ol className="fac-bp-list">
        <StartNode />
        {drawn.map((entry) => (
          <BlueprintStage
            key={entry.id}
            spec={folded}
            drawn={entry}
            goes={heldWords(spec, folded, entry.id)}
            runs={byStage.get(entry.id) ?? []}
            selectedStageId={selected}
            highlighted={highlightedStageId === entry.id}
            onSelectStage={onSelectStage}
          />
        ))}
        <EndNode doneCount={doneCount} />
      </ol>

      <RunLegend runs={runs} />
    </div>
  )
}
