// The built-in factories for one kind of work, in groups: a row that narrows them to one group, and
// under it each group with its heading.
import {
  BotIcon,
  CopyIcon,
  GitPullRequestIcon,
  HammerIcon,
  LayoutGridIcon,
  ListChecksIcon,
  type LucideIcon,
  ShieldIcon,
  WrenchIcon,
} from "lucide-react"
import { useState } from "react"
import type { FactoryDiscoveryEntry, FactoryGroup } from "../../factory-contracts.ts"
import { FactoryCard, type StartFactory } from "./FactoryCards.tsx"

const GROUPS: readonly { id: FactoryGroup; label: string; Icon: LucideIcon }[] = [
  { id: "build", label: "Build", Icon: HammerIcon },
  { id: "quality", label: "Quality", Icon: ListChecksIcon },
  { id: "security", label: "Security", Icon: ShieldIcon },
  { id: "upkeep", label: "Upkeep", Icon: WrenchIcon },
  { id: "requests", label: "Issues and pull requests", Icon: GitPullRequestIcon },
]

function GroupButton({
  label,
  Icon,
  count,
  on,
  onClick,
}: {
  label: string
  Icon: LucideIcon
  count: number
  on: boolean
  onClick: () => void
}) {
  return (
    <button type="button" className="fac-group-btn" aria-pressed={on} onClick={onClick}>
      <Icon size={14} aria-hidden="true" />
      {label}
      <span>{count}</span>
    </button>
  )
}

/** What New task needs from a card; empty where no task can start. */
export type StartProps = { onNewTask?: StartFactory; projectId?: string }

type CardProps = {
  usedBy: (factoryId: string) => string
  start: StartProps
  onOpen: (factoryId: string) => void
  onCopy: (entry: FactoryDiscoveryEntry) => void
  onAsk: (entry: FactoryDiscoveryEntry) => void
}

function GroupCards({
  cards,
  usedBy,
  start,
  onOpen,
  onCopy,
  onAsk,
}: CardProps & { cards: readonly FactoryDiscoveryEntry[] }) {
  return (
    <div className="fac-bpc-grid">
      {cards.map((entry) => (
        <FactoryCard
          key={entry.id}
          entry={entry}
          usedBy={usedBy(entry.id)}
          onOpen={() => onOpen(entry.id)}
          actions={[
            { label: "Copy to repository…", Icon: CopyIcon, onSelect: () => onCopy(entry) },
            { label: "Adapt with agent", Icon: BotIcon, onSelect: () => onAsk(entry) },
          ]}
          {...start}
        />
      ))}
    </div>
  )
}

export function BuiltinFactories({
  cards,
  ...card
}: CardProps & { cards: readonly FactoryDiscoveryEntry[] }) {
  const [chosen, setChosen] = useState<FactoryGroup | null>(null)
  const groups = GROUPS.map((group) => ({
    ...group,
    cards: cards.filter((entry) => (entry.group ?? "build") === group.id),
  })).filter((group) => group.cards.length > 0)
  // A search that finds nothing in the chosen group shows where it did.
  const only = groups.find(({ id }) => id === chosen)
  return (
    <section className="fac-dir-sec" aria-label="Built-in factories">
      <h2 className="fac-grp-h">For one kind of work</h2>
      {groups.length > 1 ? (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset would read as a form
        <div className="fac-group-row" role="group" aria-label="Show">
          <GroupButton
            label="All"
            Icon={LayoutGridIcon}
            count={cards.length}
            on={only === undefined}
            onClick={() => setChosen(null)}
          />
          {groups.map(({ id, label, Icon, cards: own }) => (
            <GroupButton
              key={id}
              {...{ label, Icon }}
              count={own.length}
              on={only?.id === id}
              onClick={() => setChosen(id)}
            />
          ))}
        </div>
      ) : null}
      {(only ? [only] : groups).map(({ id, label, Icon, cards: own }) => (
        <section key={id} className="fac-group" aria-label={label}>
          <h3>
            <Icon size={15} aria-hidden="true" />
            {label}
          </h3>
          <GroupCards cards={own} {...card} />
        </section>
      ))}
    </section>
  )
}
