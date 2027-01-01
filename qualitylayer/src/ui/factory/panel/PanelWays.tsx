// The ways a factory words, each with the stage it leads to: whoever ends the stage names one.
import { ArrowRightIcon, SplitIcon } from "lucide-react"
import type { FactoryEdgeDef } from "../../../factory-contracts.ts"
import type { PanelModel } from "./panel-model.ts"

export function PanelWays({
  model: { spec, onStage },
  ways,
}: {
  model: PanelModel
  ways: readonly FactoryEdgeDef[]
}) {
  const worded = ways.filter(({ choice }) => choice)
  if (worded.length === 0) return null
  return (
    <section className="fac-pan-group" aria-label="Ways on">
      {worded.map(({ stage, when }) => {
        const target = spec.blueprint.stages[stage]?.displayName ?? "End"
        return (
          <button
            key={stage}
            type="button"
            className="fac-pan-link fac-pan-way"
            title={`${when} → ${target}`}
            disabled={!spec.blueprint.stages[stage]}
            onClick={() => onStage(stage)}
          >
            <SplitIcon size={15} aria-hidden="true" />
            <span>
              {when}
              <ArrowRightIcon size={13} role="img" aria-label="leads to" />
              <b>{target}</b>
            </span>
          </button>
        )
      })}
    </section>
  )
}
