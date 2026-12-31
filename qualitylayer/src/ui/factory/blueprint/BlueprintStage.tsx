// One stage of the blueprint: what it is, who runs it, its approvals, and the runs in it now.
import {
  BotIcon,
  FilterIcon,
  MinusIcon,
  MonitorPlayIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SquareTerminalIcon,
} from "lucide-react"
import { needsEnvironment } from "../../../core/factory-runtime/stage-map.ts"
import type { FactorySpec, FactoryStageDef } from "../../../factory-contracts.ts"
import { approvalSkipped } from "../../new-task-factory.ts"
import type { DrawnStage, StageMark } from "../draft-marks.ts"
import { humanGateLabel, plural, type RunTone, stageBlockSummary } from "../factory-helpers.ts"
import { iconByName, surfaceIcon, surfaceTone } from "../factory-icons.ts"
import { runsWithoutAgent, stageLine, stageRunner, whenWords } from "../factory-words.ts"
import { countWaiting, type ShownRun, shownTone, shownWord } from "../run-status.ts"

/** Who runs a stage: an agent in a role, or QualityLayer's own commands. */
function StageRunner({ stage, spec }: { stage: FactoryStageDef; spec: FactorySpec }) {
  const Icon = runsWithoutAgent(stage) ? SquareTerminalIcon : BotIcon
  return (
    <span className="fac-bp-who">
      <Icon size={13} aria-hidden="true" />
      {stageRunner(stage, spec.workers)}
    </span>
  )
}

function StageLine({ stage }: { stage: FactoryStageDef }) {
  const line = stageLine(stage)
  return line ? (
    <span className="fac-bp-line" title={line}>
      {line}
    </span>
  ) : null
}

const MARKS = {
  new: { words: "New", Icon: PlusIcon },
  changed: { words: "Changed", Icon: PencilIcon },
  removed: { words: "Removed", Icon: MinusIcon },
} as const

/** What a draft does to this stage. */
function Mark({ mark }: { mark: StageMark }) {
  const { words, Icon } = MARKS[mark]
  return (
    <span className="fac-bp-mark" data-mark={mark}>
      <Icon size={12} aria-hidden="true" />
      {words}
    </span>
  )
}

/** Where a stage stood that the draft takes out. */
function RemovedStage({ stage }: { stage: FactoryStageDef }) {
  const Icon = iconByName(stage.icon, surfaceIcon(stage.surface))
  return (
    <li>
      <div className="fac-bp-node" data-mark="removed" data-quiet="true">
        <div className="fac-bp-top">
          <span className="fac-bp-ic">
            <Icon size={15} aria-hidden="true" />
          </span>
          <span className="fac-bp-name">{stage.displayName}</span>
          <Mark mark="removed" />
        </div>
      </div>
    </li>
  )
}

function gateSummariesFor(spec: FactorySpec, stage: FactoryStageDef): string[] {
  const labels: string[] = []
  for (const gateId of stage.gateOrder) {
    const gate = stage.gates[gateId]
    if (!gate || approvalSkipped(spec, gate)) continue
    labels.push(humanGateLabel(gateId, gate.final))
  }
  return labels
}

function stageRunChipLabel(runs: readonly ShownRun[]): string {
  const [only] = runs
  if (only && runs.length === 1) return shownWord(only)
  const waiting = countWaiting(runs)
  if (waiting > 0) return `${waiting} ${waiting === 1 ? "needs" : "need"} you`
  return plural(runs.length, "run")
}

/** The dot of the stage's runs: one that waits for the person marks them all. */
function runsTone(runs: readonly ShownRun[]): RunTone {
  if (countWaiting(runs) > 0) return "you"
  return runs[0] ? shownTone(runs[0]) : "past"
}

function RunsChip({ runs }: { runs: readonly ShownRun[] }) {
  if (runs.length === 0) return null
  return (
    <span className="fac-bp-runs-chip" style={{ marginLeft: "auto" }}>
      <span className="fac-bp-run" data-tone={runsTone(runs)} />
      <span>{stageRunChipLabel(runs)}</span>
    </span>
  )
}

function GatePills({ labels }: { labels: readonly string[] }) {
  if (labels.length === 0) return null
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
      {labels.map((label) => (
        <span key={label} className="fac-bp-gate-pill">
          <span className="fac-bp-gate-dot" aria-hidden="true" />
          <span>{label}</span>
        </span>
      ))}
    </div>
  )
}

type StageProps = {
  spec: FactorySpec
  drawn: DrawnStage
  runs: readonly ShownRun[]
  selectedStageId: string | null
  highlighted: boolean
  onSelectStage: (stageId: string | null) => void
}

function StageCard({ spec, drawn, runs, selectedStageId, highlighted, onSelectStage }: StageProps) {
  const { id, stage, mark } = drawn
  const Icon = iconByName(stage.icon, surfaceIcon(stage.surface))
  const blockText = stageBlockSummary(stage)
  const selected = selectedStageId === id
  const reviews = (stage.parallel ?? []).map((review) => spec.reviews[review])
  return (
    <button
      type="button"
      className="fac-bp-node"
      data-bp-node={id}
      data-highlighted={highlighted ? "true" : undefined}
      data-mark={mark}
      aria-pressed={selected}
      onClick={() => onSelectStage(selected ? null : id)}
    >
      <div className="fac-bp-top">
        <span className="fac-bp-ic" data-tone={surfaceTone(stage.surface)}>
          <Icon size={15} aria-hidden="true" />
        </span>
        <span className="fac-bp-name">{stage.displayName}</span>
        {mark ? <Mark mark={mark} /> : null}
        <RunsChip runs={runs} />
      </div>
      <StageLine stage={stage} />
      <GatePills labels={gateSummariesFor(spec, stage)} />
      <div className="fac-bp-sub">
        <StageRunner stage={stage} spec={spec} />
        {blockText ? (
          <>
            <span>·</span>
            <span>{blockText}</span>
          </>
        ) : null}
        {stage.when ? (
          <span className="fac-bp-who">
            <FilterIcon size={13} aria-hidden="true" />
            {whenWords(stage.when)}
          </span>
        ) : null}
        {needsEnvironment(stage, reviews) ? (
          <span className="fac-bp-who">
            <MonitorPlayIcon size={13} aria-hidden="true" />
            Needs the environment
          </span>
        ) : null}
      </div>
    </button>
  )
}

/** A stage inside another one: a click selects the stage that holds it. */
function InnerStage({
  stage,
  spec,
  selected,
  onSelect,
}: {
  stage: FactoryStageDef
  spec: FactorySpec
  selected: boolean
  onSelect: () => void
}) {
  const Icon = iconByName(stage.icon, surfaceIcon(stage.surface))
  return (
    <li>
      <button type="button" className="fac-bp-node" aria-pressed={selected} onClick={onSelect}>
        <div className="fac-bp-top">
          <span className="fac-bp-ic" data-tone={surfaceTone(stage.surface)}>
            <Icon size={14} aria-hidden="true" />
          </span>
          <span className="fac-bp-name">{stage.displayName}</span>
        </div>
        <StageLine stage={stage} />
        <div className="fac-bp-sub">
          <StageRunner stage={stage} spec={spec} />
        </div>
      </button>
    </li>
  )
}

export function BlueprintStage(props: StageProps) {
  const { drawn, selectedStageId, onSelectStage } = props
  const { id, stage, mark } = drawn
  if (mark === "removed") return <RemovedStage stage={stage} />
  const { scope } = stage
  if (!scope)
    return (
      <li>
        <StageCard {...props} />
      </li>
    )
  return (
    <li className="fac-bp-scope">
      <span className="fac-bp-scope-label">
        <RefreshCwIcon size={12} aria-hidden="true" />
        <span>{stage.displayName} scope</span>
      </span>
      <StageCard {...props} />
      <ol className="fac-bp-list">
        {scope.stageOrder.map((childId) => {
          const child = scope.stages[childId]
          return child ? (
            <InnerStage
              key={childId}
              stage={child}
              spec={props.spec}
              selected={selectedStageId === childId}
              onSelect={() => onSelectStage(id)}
            />
          ) : null
        })}
      </ol>
    </li>
  )
}
