// QualityLayer's line of facts above a stop's page. It comes from the records only, and stands outside
// the page's own frame, so it is what an approval rests on. A click shows the rows behind it.

import {
  CircleSlashIcon,
  HistoryIcon,
  type LucideIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import { KEPT_RED } from "../../../core/stop/facts-words.ts"
import type { ProofRow, StopFacts } from "../../../core/stop/types.ts"

/** What stands behind a count: how to get there, and whether a list under the header shows it now. */
export type Behind = { open: () => void; expanded?: boolean }

/** More points than this are a bar nobody can count; the number says it alone. */
const TICKS_UP_TO = 24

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

/** What the line says, worst first after the count: failed, not run, red before, moved code. */
export function factChips(facts: StopFacts): FactChip[] {
  const { points, checks, notRun, red, moved } = facts
  const chips: FactChip[] = []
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
      strong: notRun.length + red.length > 0 ? plural(checks.passed, "check") : "All checks",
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
  const kept = red.filter(({ why }) => why === KEPT_RED)
  const before = red.filter(({ why }) => why !== KEPT_RED)
  for (const [key, checks, words] of [
    ["red", before, "red before this change"],
    ["kept", kept, "kept red by you"],
  ] as const)
    if (checks.length > 0)
      chips.push({
        key,
        strong: plural(checks.length, "check"),
        words,
        tone: "warn",
        opens: "checks",
        title: checks.map(({ name, why }) => `${name}: ${why}`).join("\n"),
      })
  if (moved)
    chips.push({
      key: "moved",
      strong: "Code changed",
      words: "since this was checked",
      tone: "warn",
    })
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

const PROVEN = new Set<ProofRow["state"]>(["proven", "confirmed"])

function Ticks({ rows }: { rows: readonly ProofRow[] }) {
  if (rows.length < 2 || rows.length > TICKS_UP_TO) return null
  return (
    <i className="bd-ticks" aria-hidden="true">
      {rows.map(({ point, state }) => (
        <i key={point} className={PROVEN.has(state) ? undefined : "todo"} />
      ))}
    </i>
  )
}

export function StopFactsLine({
  facts,
  proof,
  behind,
}: {
  facts: StopFacts
  proof: readonly ProofRow[]
  /** A count with nothing behind it is plain text. */
  behind: { proof?: Behind | undefined; checks?: Behind | undefined }
}): ReactNode {
  const chips = factChips(facts)
  if (chips.length === 0) return null
  return (
    <ul className="bd-facts stop-facts" aria-label={facts.words} data-testid="stop-facts">
      {chips.map(({ key, strong, words, tone, opens, title }) => {
        const Icon = ICONS[key]
        const to = opens === undefined ? undefined : behind[opens]
        const body = (
          <>
            <Icon aria-hidden="true" />
            <b>{strong}</b>
            <span>{words}</span>
            {key === "points" ? <Ticks rows={proof} /> : null}
          </>
        )
        return (
          <li key={key} data-tone={tone} title={title}>
            {to === undefined ? (
              body
            ) : (
              <button
                type="button"
                className="bd-fjump"
                onClick={to.open}
                aria-expanded={to.expanded}
              >
                {body}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
