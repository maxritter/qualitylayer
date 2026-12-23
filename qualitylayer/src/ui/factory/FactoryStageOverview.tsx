// What each stage usually takes, over the list of runs: its time and tokens, and how its time
// compares with the longest one. A stage opens its own runs.

import { tokenWords } from "../../core/cost/labels.ts"
import type { FactorySpec } from "../../factory-contracts.ts"
import { formatDuration, usualStage } from "./factory-helpers.ts"
import { iconByName, surfaceIcon, surfaceTone } from "./factory-icons.ts"
import type { ShownRun } from "./run-status.ts"

export function FactoryStageOverview({
  spec,
  runs,
  stageId,
  onStage,
}: {
  spec: FactorySpec
  runs: readonly ShownRun[]
  /** The stage whose runs are listed below; none lists all. */
  stageId: string | null
  onStage: (stageId: string | null) => void
}) {
  const stages = spec.blueprint.stageOrder.flatMap((id) => {
    const stage = spec.blueprint.stages[id]
    return stage ? [{ stage, usual: usualStage(runs, id) }] : []
  })
  const longest = Math.max(...stages.map(({ usual }) => usual?.ms ?? 0))
  if (longest === 0) return null
  return (
    <ul className="fac-usual" aria-label="What each stage usually takes" data-testid="stage-usage">
      {stages.map(({ stage, usual }) => {
        const Icon = iconByName(stage.icon, surfaceIcon(stage.surface))
        return (
          <li key={stage.id}>
            <button
              type="button"
              aria-pressed={stageId === stage.id}
              title={`Runs that reached ${stage.displayName}`}
              onClick={() => onStage(stageId === stage.id ? null : stage.id)}
            >
              <span className="fac-usual-name">
                <span className="fac-bp-ic" data-tone={surfaceTone(stage.surface)}>
                  <Icon size={13} aria-hidden="true" />
                </span>
                <span>{stage.displayName}</span>
              </span>
              <span className="fac-usual-bar" aria-hidden="true">
                <i style={{ width: `${((usual?.ms ?? 0) / longest) * 100}%` }} />
              </span>
              <span className="fac-usual-figs">
                <b>{usual ? formatDuration(usual.ms) : "—"}</b>
                {usual && usual.tokens > 0 ? <span>{tokenWords(usual.tokens)} tokens</span> : null}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
