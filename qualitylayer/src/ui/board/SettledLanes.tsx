// The lanes of finished cards, one quiet line each: Shipped by when it went out, and Archived.

import { Archive, ChevronDown } from "lucide-react"
import { Fragment, type ReactNode, useState } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { PREF, usePref } from "../prefs.ts"
import { LANES } from "./BoardParts.tsx"
import { MenuChoice } from "./MenuChoice.tsx"
import { LaneHead } from "./OverviewLane.tsx"
import type { Entry } from "./overview-model.ts"
import { inRange, periodOf, SHIPPED_RANGES, type ShippedRange } from "./shipped-range.ts"

type SettledProps = { cards: Entry[]; tile: (entry: Entry) => ReactNode }

function RangeMenu({ range, pick }: { range: ShippedRange; pick: (range: ShippedRange) => void }) {
  const { name, Icon } = SHIPPED_RANGES.find(({ id }) => id === range) ?? SHIPPED_RANGES[0]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="bb-lane-action bb-range bb-push"
        aria-label={`Shipped work shown: ${name}`}
        title="How far back shipped work shows"
      >
        <Icon size={13} aria-hidden="true" />
        {name}
        <ChevronDown size={13} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {SHIPPED_RANGES.map(({ id, name: label, Icon: Mark }) => (
          <MenuChoice
            key={id}
            icon={<Mark aria-hidden="true" />}
            name={label}
            on={id === range}
            pick={() => pick(id)}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Shipped work of the chosen days. A search or filter shows every match, however old. */
export function ShippedLane({ cards, tile, filtered }: SettledProps & { filtered: boolean }) {
  const [kept, keep] = usePref(
    PREF.boardShipped,
    "7",
    SHIPPED_RANGES.map(({ id }) => id),
  )
  // "N older" opens the rest for now; only a choice in the menu is remembered.
  const [opened, setOpened] = useState(false)
  const range = opened ? "all" : kept
  const now = Date.now()
  const shown = filtered ? cards : cards.filter(({ card }) => inRange(card, range, now))
  const older = cards.length - shown.length
  const [title, , empty] = LANES[3]
  return (
    <section aria-label={title} className="bb-column">
      <LaneHead lane={LANES[3]} count={cards.length}>
        {!filtered && cards.length > 0 && (
          <RangeMenu
            range={range}
            pick={(next) => {
              setOpened(false)
              keep(next)
            }}
          />
        )}
      </LaneHead>
      {shown.map((entry, at) => {
        const before = shown[at - 1]
        const period = periodOf(entry.card, now)
        return (
          <Fragment key={`${entry.owner.project}~${entry.card.id}`}>
            {(!before || periodOf(before.card, now) !== period) && (
              <div className="bb-tier-sep">{period}</div>
            )}
            {tile(entry)}
          </Fragment>
        )
      })}
      {!shown.length && !filtered && (
        <p className="bb-empty">{older ? `Nothing in the last ${kept} days.` : empty}</p>
      )}
      {older > 0 && (
        <button type="button" className="bb-shipped-more" onClick={() => setOpened(true)}>
          <ChevronDown size={14} aria-hidden="true" />
          {older} older
        </button>
      )}
    </section>
  )
}

/** The archived cards, which stand in no lane: Restore brings one back, opening it also offers Delete. */
export function ArchivedLane({ cards, tile }: SettledProps) {
  return (
    <section aria-label="Archived" className="bb-column bb-archived">
      <LaneHead lane={["Archived", Archive]} count={cards.length} />
      {cards.map((entry) => tile(entry))}
    </section>
  )
}
