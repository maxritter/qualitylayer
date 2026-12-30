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

/** How many facts stand in `room` px. */
export function countThatFits(widths: readonly number[], room: number): number {
  let used = 0
  for (const [at, width] of widths.entries()) {
    used += width
    if (used > room) return at
  }
  return widths.length
}
