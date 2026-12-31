// How far back the Board's Shipped lane goes, and the headings its cards stand under.

import { CalendarDays, CalendarRange, Layers, type LucideIcon } from "lucide-react"
import type { BoardCard } from "../../core/board/types.ts"

export type ShippedRange = "7" | "30" | "all"

export const SHIPPED_RANGES = [
  { id: "7", name: "7 days", Icon: CalendarDays },
  { id: "30", name: "30 days", Icon: CalendarRange },
  { id: "all", name: "All", Icon: Layers },
] as const satisfies readonly { id: ShippedRange; name: string; Icon: LucideIcon }[]

/** Midnight at the start of the last `days` days, today included. */
function startOf(days: number, now: number) {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  return day.setDate(day.getDate() - days + 1)
}

const shippedAt = ({ shippedAt: at, shipped }: BoardCard) => at ?? (Date.parse(shipped ?? "") || 0)

export const inRange = (card: BoardCard, range: ShippedRange, now: number) =>
  range === "all" || shippedAt(card) >= startOf(Number(range), now)

const PERIODS = [
  ["Today", 1],
  ["This week", 7],
  ["This month", 30],
] as const

/** The heading a shipped card stands under; the periods are as long as the ranges. */
export const periodOf = (card: BoardCard, now: number) =>
  PERIODS.find(([, days]) => shippedAt(card) >= startOf(days, now))?.[0] ?? "Earlier"
