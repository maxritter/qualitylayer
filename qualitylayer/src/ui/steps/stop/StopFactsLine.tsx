// QualityLayer's own facts of a stop, in the task's first row. They come from the records only, and
// stand outside the page's own frame, so they are what an approval rests on. A click shows what is behind.

import {
  CircleSlashIcon,
  HistoryIcon,
  type LucideIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import { KEPT_RED, PLAN_MOVED } from "../../../core/stop/facts-words.ts"
import type { StopFacts } from "../../../core/stop/types.ts"
import { BarFact } from "../../shell/bar-slots.tsx"

/** What stands behind a count: a place further down the page, or a list under the row. */
export type Behind = { open: () => void } | { panel: ReactNode }

type FactKey = "points" | "checks" | "failed" | "not-run" | "red" | "kept" | "moved"

/** One thing the line says; `tone` only where the person should know before they approve. */
export type FactChip = {
  key: FactKey
  strong: string
  words: string
  tone?: "danger" | "warn"
  /** What a click shows: the rows of proof further down, or the checks under the header. */
  opens?: "proof" | "checks"
  title?: string
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** The checks that are red and hold nothing: from before this change, and those the person kept. */
function redChips(red: StopFacts["red"]): FactChip[] {
  const kept = red.filter(({ why }) => why === KEPT_RED)
  const before = red.filter(({ why }) => why !== KEPT_RED)
  const groups = [
    { key: "red", checks: before, words: "red before this change" },
    { key: "kept", checks: kept, words: "kept red by you" },
  ] as const
  return groups
    .filter(({ checks }) => checks.length > 0)
    .map(({ key, checks, words }) => ({
      key,
      strong: plural(checks.length, "check"),
      words,
      tone: "warn",
      opens: "checks",
      title: checks.map(({ name, why }) => `${name}: ${why}`).join("\n"),
    }))
}

function movedChips({ moved, words }: StopFacts): FactChip[] {
  if (!moved) return []
  const strong = words.includes(PLAN_MOVED) ? "Plan or review changed" : "Code changed"
  return [{ key: "moved", strong, words: "since this was checked", tone: "warn" }]
}

/** What the line says, worst first after the count: failed, not run, red before, what moved. */
export function factChips(facts: StopFacts): FactChip[] {
  const { points, checks, notRun, red, moved } = facts
  const chips: FactChip[] = []
  // Only a result without a stain has passed "all" of them.
  const clean = notRun.length + red.length === 0 && !moved && (points?.failed ?? 0) === 0
  if (points !== null && points.total > 0)
    chips.push({
      key: "points",
      strong: `${points.proven} of ${points.total}`,
      // A review of somebody's change says which promises hold: the word is the server's own.
      words: /^\d+ of \d+ (\w+)/.exec(facts.words)?.[1] ?? "proven",
      opens: "proof",
      ...(points.failed > 0 ? { tone: "danger" as const } : {}),
    })
  if (checks !== null && checks.failed > 0)
    chips.push({
      key: "failed",
      strong: plural(checks.failed, "check"),
      words: "failed",
      tone: "danger",
      opens: "checks",
    })
  else if (checks !== null && checks.passed > 0)
    chips.push({
      key: "checks",
      strong: clean ? "All checks" : plural(checks.passed, "check"),
      words: "passed",
      opens: "checks",
    })
  if (notRun.length > 0)
    chips.push({
      key: "not-run",
      strong: plural(notRun.length, "check"),
      words: "not run",
      tone: "warn",
      opens: "checks",
      title: notRun.map(({ name, why }) => (why ? `${name}: ${why}` : name)).join("\n"),
    })
  chips.push(...redChips(red), ...movedChips(facts))
  return chips
}

const ICONS: Record<FactKey, LucideIcon> = {
  points: ShieldCheckIcon,
  checks: ShieldCheckIcon,
  failed: ShieldAlertIcon,
  "not-run": CircleSlashIcon,
  red: ShieldAlertIcon,
  kept: ShieldAlertIcon,
  moved: HistoryIcon,
}

const TONE = { danger: "bad", warn: "warn" } as const

export function StopFactsLine({
  facts,
  behind,
}: {
  facts: StopFacts
  /** A count with nothing behind it is plain text. */
  behind: { proof?: Behind | undefined; checks?: Behind | undefined }
}): ReactNode {
  return factChips(facts).map(({ key, strong, words, tone, opens, title }, at) => {
    const to = opens === undefined ? undefined : behind[opens]
    return (
      <BarFact
        key={key}
        id={`stop-${key}`}
        rank={at}
        icon={ICONS[key]}
        strong={strong}
        words={words}
        tone={tone && TONE[tone]}
        title={title}
        onOpen={to && "open" in to ? to.open : undefined}
      >
        {to && "panel" in to ? to.panel : undefined}
      </BarFact>
    )
  })
}
