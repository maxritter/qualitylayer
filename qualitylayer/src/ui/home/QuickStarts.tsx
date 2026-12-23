// The three starts under the New task card on Home, each with the stages it goes through.
import type { FactoryDiscoveryEntry } from "../../factory-contracts.ts"
import { blueprintIcon } from "../factory/FactoryCards.tsx"
import { factoryLabel } from "../factory/factory-helpers.ts"
import { iconByName, surfaceIcon, surfaceTone } from "../factory/factory-icons.ts"
import "../factory/factory.css"

/** A factory's stages as the Factories page draws them. */
function Strip({ entry }: { entry: FactoryDiscoveryEntry }) {
  return (
    <span className="fac-strip" aria-hidden="true">
      {entry.stages.map((stage) => {
        const Icon = iconByName(stage.icon, surfaceIcon(stage.surface))
        return (
          <span className="hp-dot" key={stage.id}>
            <span className="fac-bp-ic" data-tone={surfaceTone(stage.surface)}>
              <Icon size={13} />
            </span>
          </span>
        )
      })}
    </span>
  )
}

/** Three ways to start: the project's factory (or the one chosen in the full card), a bug, a pull request. */
export function QuickStarts({
  factories,
  ids,
  value,
  disabled,
  onChange,
}: {
  factories: readonly FactoryDiscoveryEntry[]
  ids: readonly string[]
  value: string
  disabled: boolean
  onChange: (id: string) => void
}) {
  return (
    <fieldset className="hp-quick" aria-label="Start with">
      {ids.map((id) => {
        const entry = factories.find((one) => one.id === id)
        if (!entry) return null
        const Icon = blueprintIcon(id)
        return (
          <button
            key={id}
            type="button"
            className="hp-start"
            aria-pressed={value === id}
            disabled={disabled || !entry.valid}
            title={entry.stages.map((stage) => stage.displayName).join(" · ")}
            onClick={() => onChange(id)}
          >
            <Icon size={16} aria-hidden="true" />
            <b>{factoryLabel(entry)}</b>
            <Strip entry={entry} />
          </button>
        )
      })}
    </fieldset>
  )
}
