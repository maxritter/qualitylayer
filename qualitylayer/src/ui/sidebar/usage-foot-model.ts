// What the sidebar foot's block says. Agents on a plan show the window each has the least left of;
// agents billed by use (an API key, a gateway) show today's estimated cost, and when no agent is on a
// plan the week's estimated cost as a sparkline with its total. The two are never summed: with both,
// each agent is in its own kind. At most two agents show, the ones on a plan first (their limits
// stop work), then the ones that cost the most today. Pure: the block draws this.

import { usageForMoney } from "../../core/cost/display.ts"
import type { AgentUsage, Usage } from "../../core/cost/usage.ts"
import type { AgentLimits } from "../../core/limits/index.ts"
import { type PercentageMode, percentage } from "../../core/usage-display.ts"
import { keyedAgents } from "../usage/facts.ts"
import { dayLong, usd } from "../usage/format.ts"
import { type StripCell, stripCells } from "./limits-face.ts"

export type FootCell =
  | { kind: "limit"; cell: StripCell }
  | {
      kind: "cost"
      agent: AgentUsage["agent"]
      name: string
      billing: AgentUsage["billing"]
      today: number
    }

export type Foot = {
  title: "Usage" | "Plan limits"
  /** At most two. */
  cells: FootCell[]
  /** The week's estimated cost, only while no agent is on a plan. */
  week: { values: number[]; words: string[]; total: number } | null
  /** What a screen reader hears of the block, after its title. */
  words: string
}

const cellWords = (cell: FootCell, mode: PercentageMode): string => {
  if (cell.kind === "cost") return `${cell.name} ${usd(cell.today)} today`
  const inner = cell.cell
  if ("face" in inner)
    return inner.face.credits !== null
      ? `${inner.face.name} ${inner.face.credits}`
      : `${inner.face.name} ${percentage(100 - inner.face.left, mode)} % ${mode} ${inner.face.window.label.toLowerCase()}`
  return inner.unknown.words
}

export function footOf(
  usage: Usage | null,
  limits: readonly AgentLimits[],
  now: number,
  mode: PercentageMode = "used",
): Foot | null {
  if (usage) usage = usageForMoney(usage, "spend")
  const keyed = usage === null ? [] : keyedAgents(usage)
  const billed = new Set(keyed.map((agent) => agent.agent))
  // An agent never read yet has no meter here (the first run reads none): it shows once it has a value.
  const plan: FootCell[] = stripCells(
    limits.filter((agent) => !billed.has(agent.agent)),
    now,
  )
    .filter((cell) => !("unknown" in cell && cell.unknown.cause === "not-read"))
    .map((cell) => ({ kind: "limit", cell }))
  const todayOf = (agent: AgentUsage) => agent.daily.at(-1)?.costUsd ?? 0
  const cost: FootCell[] = [...keyed]
    .sort((a, b) => todayOf(b) - todayOf(a))
    .map((agent) => ({
      kind: "cost",
      agent: agent.agent,
      name: agent.name,
      billing: agent.billing,
      today: todayOf(agent),
    }))
  // Agents with a row and no window are not a block of their own: it needs a figure, or a cost.
  const figure = plan.some((cell) => cell.kind === "limit" && "face" in cell.cell)
  if (!figure && cost.length === 0) return null
  const cells = [...plan, ...cost].slice(0, 2)
  let week: Foot["week"] = null
  if (usage !== null && keyed.length > 0 && plan.length === 0) {
    const days = usage.days.slice(-7)
    const values = days.map((_, d) =>
      keyed.reduce(
        (n, agent) => n + (agent.daily[usage.days.length - days.length + d]?.costUsd ?? 0),
        0,
      ),
    )
    const today = usage.days.at(-1) ?? ""
    week = {
      values,
      words: days.map((day, d) => `${dayLong(day, today)} ${usd(values[d] ?? 0)}`),
      total: values.reduce((n, v) => n + v, 0),
    }
  }
  return {
    title: keyed.length > 0 ? "Usage" : "Plan limits",
    cells,
    week,
    words:
      cells.map((cell) => cellWords(cell, mode)).join(", ") +
      (week === null ? "" : ` · ${usd(week.total)} in 7 days, estimate`),
  }
}
