// A stage's building blocks with what each still needs from the person.
import { ShieldCheckIcon } from "lucide-react"
import type { ComponentDescriptor } from "../../../factory-contracts.ts"
import { Button } from "../../components/ui/button.tsx"
import { blockIcon, catalogKindIcon } from "../factory-icons.ts"
import { askingBlocks, type Block, type BlockGroup } from "./stage-blocks.ts"
import type { ComponentConsent } from "./use-component-consent.ts"

/** What a building block still needs from the person; one that ships with QualityLayer needs nothing. */
const TRUST_WORDS: Partial<Record<ComponentDescriptor["trust"], string>> = {
  allowed: "Allowed here",
  "needs-consent": "Asks first",
  drifted: "Changed since you allowed it",
  unresolved: "Not found",
}

function ConsentRow({
  component,
  consent,
}: {
  component: ComponentDescriptor
  consent: ComponentConsent
}) {
  const { pending } = consent
  const busy = consent.busyId === component.ref
  if (pending?.componentId === component.ref)
    return (
      <div className="fac-consent-row" data-testid={`consent-confirm-${component.ref}`}>
        <span>{pending.summary}</span>
        <Button
          size="xs"
          variant="default"
          disabled={busy}
          onClick={() => void consent.confirm(pending)}
        >
          {busy ? "Confirming…" : "Confirm on this computer"}
        </Button>
        <Button size="xs" variant="ghost" onClick={consent.cancel}>
          Cancel
        </Button>
      </div>
    )
  return (
    <div className="fac-consent-row">
      <span>Uses {component.capabilities.join(", ") || "a prompt"}. You allow it once.</span>
      <Button
        size="xs"
        variant="outline"
        disabled={busy}
        onClick={() => void consent.start(component)}
      >
        <ShieldCheckIcon size={12} aria-hidden="true" />
        <span>{busy ? "Preparing…" : "Allow on this computer"}</span>
      </Button>
    </div>
  )
}

function BlockRow({
  block: { ref, name },
  component,
  asks,
  consent,
}: {
  block: Block
  component: ComponentDescriptor | undefined
  asks: boolean
  consent: ComponentConsent
}) {
  const Icon = component ? catalogKindIcon(component.kind) : blockIcon(ref)
  const trust = component && TRUST_WORDS[component.trust]
  return (
    <li className="fac-blk-row">
      <div className="fac-blk-main">
        <Icon size={13} aria-hidden="true" />
        <span title={ref}>{name}</span>
        {trust ? <span className="fac-kind fac-blk-trust">{trust}</span> : null}
      </div>
      {asks && component ? <ConsentRow component={component} consent={consent} /> : null}
    </li>
  )
}

export function BlockGroups({
  groups,
  components,
  consent,
}: {
  groups: readonly BlockGroup[]
  components: readonly ComponentDescriptor[]
  consent: ComponentConsent
}) {
  const byRef = new Map<string, ComponentDescriptor>(components.map((c) => [c.ref, c]))
  const asking = askingBlocks(groups, byRef)
  return groups.map(({ title, blocks }) => (
    <div className="fac-blk-group" key={title}>
      <span className="fac-blk-title">{title}</span>
      <ul className="fac-blk-list">
        {blocks.map((each) => (
          <BlockRow
            key={each.id}
            block={each}
            component={byRef.get(each.ref)}
            asks={asking.has(each)}
            consent={consent}
          />
        ))}
      </ul>
    </div>
  ))
}
