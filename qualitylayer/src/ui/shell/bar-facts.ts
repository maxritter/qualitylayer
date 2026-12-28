// What a task's first row says beside its name: the facts a decision rests on, or how far the agents
// are. A failed check, or code changed since it was checked, stands first and never folds.

import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"

export type Fact = {
  key: string
  icon?: LucideIcon | undefined
  /** Said in full ink, before the other words. */
  strong?: string | undefined
  words: string
  /** Only where the person should know it before they decide. */
  tone?: "bad" | "warn" | undefined
  title?: string | undefined
  /** What a click does. */
  open?: (() => void) | undefined
  /** What a click shows under the row. */
  panel?: ReactNode
}

const RANK = { bad: 0, warn: 1 }
const rankOf = ({ tone }: Pick<Fact, "tone">) => (tone ? RANK[tone] : 2)

/** Problems first; the rest keeps the order it was given in. */
export const byWeight = <T extends Pick<Fact, "tone">>(facts: readonly T[]): T[] =>
  [...facts].sort((a, b) => rankOf(a) - rankOf(b))

export const factWords = ({ strong, words }: Pick<Fact, "strong" | "words">) =>
  [strong, words].filter(Boolean).join(" ")

/** The room the button for the rest takes. */
export const REST = 58

/** How many facts stand in `room` px, with the button for the rest where some do not. */
export function countThatFits(widths: readonly number[], room: number): number {
  let used = 0
  for (const [at, width] of widths.entries()) {
    used += width
    const last = at === widths.length - 1
    if (used + (last ? 0 : REST) > room) return at
  }
  return widths.length
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`

/** What the button for the rest says: a count beside facts that stand, else that there are details. */
export const restLabel = (shown: number, rest: number) =>
  shown > 0
    ? { words: `+${rest}`, name: plural(rest, "more fact") }
    : { words: "Details", name: "Details" }
