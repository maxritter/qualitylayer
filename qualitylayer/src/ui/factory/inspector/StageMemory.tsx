// What a stage does with the project's lessons, and the switches behind it.
import { BrainIcon, CircleOffIcon, EyeIcon, SparklesIcon } from "lucide-react"
import type { FactoryStageDef, MemoryStagePolicy } from "../../../factory-contracts.ts"
import { describeMemoryPolicy } from "../factory-helpers.ts"
import { InspectorSection } from "./InspectorSection.tsx"

const MEMORY_CHOICES = [
  ["auto", "Auto", SparklesIcon],
  ["read-only", "Read-only", EyeIcon],
  ["off", "Off", CircleOffIcon],
] as const

function MemoryDetails({ memory }: { memory: MemoryStagePolicy }) {
  const { mode } = describeMemoryPolicy(memory)
  const writes = mode === "auto"
  const { read, capture, maintain } =
    typeof memory === "object"
      ? memory
      : { read: mode !== "off", capture: writes, maintain: writes }
  return (
    <dl className="fac-kv">
      <dt>Read</dt>
      <dd>
        <code>{JSON.stringify(read)}</code>
      </dd>
      <dt>Capture</dt>
      <dd>
        <code>{String(capture)}</code>
      </dd>
      <dt>Maintain</dt>
      <dd>
        <code>{String(maintain)}</code>
      </dd>
    </dl>
  )
}

export function StageMemory({
  stage,
  locked,
  detailsShown,
  onPolicy,
  onToggleDetails,
}: {
  stage: FactoryStageDef
  locked: boolean
  detailsShown: boolean
  onPolicy: ((stageId: string, policy: MemoryStagePolicy) => void) | undefined
  onToggleDetails: () => void
}) {
  const { mode, summary } = describeMemoryPolicy(stage.memory)
  return (
    <InspectorSection Icon={BrainIcon} title="Memory" open>
      <div className="fac-insp-section-body">
        <fieldset className="fac-seg" aria-label="Memory policy">
          {MEMORY_CHOICES.map(([option, label, MemoryIcon]) => (
            <button
              key={option}
              type="button"
              className="fac-seg-btn"
              aria-pressed={mode === option}
              disabled={locked || !onPolicy}
              onClick={() => onPolicy?.(stage.id, option)}
            >
              <MemoryIcon size={13} aria-hidden="true" />
              {label}
            </button>
          ))}
        </fieldset>
        <p className="fac-note">{summary}</p>
        <button
          type="button"
          className="fac-inline-link"
          style={{ width: "fit-content", fontSize: 12 }}
          onClick={onToggleDetails}
        >
          {detailsShown ? "Hide memory details" : "Customize"}
        </button>
        {detailsShown ? <MemoryDetails memory={stage.memory} /> : null}
      </div>
    </InspectorSection>
  )
}
