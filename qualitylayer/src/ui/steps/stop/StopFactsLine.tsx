// QualityLayer's own facts of a stop. They come from the records only, and stand outside the page's own
// frame, so they are what an approval rests on. The task's first row holds the count, and beside it one
// problem that can change the decision; the others, a check that did not run among them, stand under the
// page with their reason (BehindPage.tsx). Once the person has approved, all of them do.

import {
  CircleSlashIcon,
  FileWarningIcon,
  HistoryIcon,
  type LucideIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import {
  besideWords,
  changedWords,
  PLAN_MOVED,
  redBefore,
  secretWords,
} from "../../../core/stop/facts-words.ts"
import type { StopFacts } from "../../../core/stop/types.ts"
import { BarFact } from "../../shell/bar-slots.tsx"

/** What stands behind a count: a place further down the page, or a list under the row. */
export type Behind = { open: () => void } | { panel: ReactNode }

type FactKey =
  | "points"
  | "checks"
  | "failed"
  | "not-run"
  | "red"
  | "kept"
  | "secrets"
  | "beside"
  | "smaller"
  | "moved"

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

/** The checks no agent could fix: those not shown to be red before this change come first. */
function redChips(red: StopFacts["red"]): FactChip[] {
  const groups = [
    {
      key: "kept",
      checks: red.filter((each) => !redBefore(each)),
      words: "still red",
      tone: "danger",
    },
    { key: "red", checks: red.filter(redBefore), words: "red before this change", tone: "warn" },
  ] as const
  return groups
    .filter(({ checks }) => checks.length > 0)
    .map(({ key, checks, words, tone }) => ({
      key,
      strong: plural(checks.length, "check"),
      words,
      tone,
      opens: "checks",
      title: checks.map(({ name, why }) => `${name}: ${why}`).join("\n"),
    }))
}

function movedChips(facts: StopFacts): FactChip[] {
  if (!facts.moved) return []
  const strong = facts.words.includes(PLAN_MOVED) ? "Plan or review changed" : "Code changed"
  const title = changedWords(facts)
  return [
    {
      key: "moved",
      strong,
      words: "since this was checked",
      tone: "warn",
      ...(title ? { title: `${title}.` } : {}),
    },
  ]
}

/** What a reviewer found and nobody has to wait for: read before the approval all the same. */
function smallerChips({ smaller = [] }: StopFacts): FactChip[] {
  if (smaller.length === 0) return []
  const title = smaller.map(({ what }) => what).join("\n")
  const strong = plural(smaller.length, "smaller finding")
  return [{ key: "smaller", strong, words: "to read", tone: "warn", opens: "checks", title }]
}

/** A push would publish a secret, or the checks saw files that do not go out with the change. */
function fileChips(facts: StopFacts): FactChip[] {
  const { secrets = [], beside = [] } = facts
  return [
    ...(secrets.length === 0
      ? []
      : [
          {
            key: "secrets" as const,
            strong: plural(secrets.length, "secret"),
            words: "in the commits",
            tone: "danger" as const,
            title: `${secretWords(secrets)}.`,
          },
        ]),
    ...(beside.length === 0
      ? []
      : [
          {
            key: "beside" as const,
            strong: `Checks ran with ${plural(beside.length, "file")}`,
            words: "not in this change",
            tone: "warn" as const,
            title: `${besideWords(facts)}.`,
          },
        ]),
  ]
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
  // A check that did not run changes no count into a pass: it is said with those that did, and why.
  const missed = notRun.map(({ name, why }) => (why ? `${name}: ${why}` : name)).join("\n")
  const passed = checks !== null && checks.failed === 0 && checks.passed > 0
  if (checks !== null && checks.failed > 0)
    chips.push({
      key: "failed",
      strong: plural(checks.failed, "check"),
      words: "failed",
      tone: "danger",
      opens: "checks",
    })
  else if (passed)
    chips.push({
      key: "checks",
      strong: clean ? "All checks" : plural(checks.passed, "check"),
      words: notRun.length > 0 ? `passed, ${notRun.length} not run` : "passed",
      opens: "checks",
      ...(missed ? { title: missed } : {}),
    })
  if (notRun.length > 0 && !passed)
    chips.push({
      key: "not-run",
      strong: plural(notRun.length, "check"),
      words: "not run",
      tone: "warn",
      opens: "checks",
      title: missed,
    })
  chips.push(...redChips(red), ...fileChips(facts), ...smallerChips(facts), ...movedChips(facts))
  return chips
}

/** A check that failed or is red, or code nobody checked: worth knowing before the approval. */
const DECIDES: readonly FactKey[] = [
  "failed",
  "secrets",
  "kept",
  "red",
  "beside",
  "smaller",
  "moved",
]

/** What the first row says: how much is proven, and the worst of what can change the decision. */
export function headKeys(chips: readonly FactChip[], rechecking = false): ReadonlySet<FactKey> {
  const said = chips.map(({ key }) => key)
  const calm = said.includes("points") ? "points" : "checks"
  const worst = DECIDES.find((key) => said.includes(key))
  // The count was given on the code before it changed: it stands with the proof, not beside this.
  if (worst === "moved") return new Set([worst])
  const kept: FactKey[] = rechecking ? [] : [calm]
  return new Set(worst ? [...kept, worst] : kept)
}

const ICONS: Record<FactKey, LucideIcon> = {
  points: ShieldCheckIcon,
  checks: ShieldCheckIcon,
  failed: ShieldAlertIcon,
  "not-run": CircleSlashIcon,
  red: ShieldAlertIcon,
  kept: ShieldAlertIcon,
  secrets: ShieldAlertIcon,
  beside: FileWarningIcon,
  smaller: ShieldAlertIcon,
  moved: HistoryIcon,
}

const TONE = { danger: "bad", warn: "warn" } as const

export function StopFactsLine({
  facts,
  approved,
  rechecking,
  behind,
}: {
  facts: StopFacts
  /** The decision is made: nothing here can change it. */
  approved: boolean
  /** An agent changes the result: the count was given on what stood before. */
  rechecking: boolean
  /** A count with nothing behind it is plain text. */
  behind: { proof?: Behind | undefined; checks?: Behind | undefined }
}): ReactNode {
  const chips = factChips(facts)
  const head = headKeys(chips, rechecking)
  return chips.map(({ key, strong, words, tone, opens, title }, at) => {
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
        behind={approved || !head.has(key)}
        onOpen={to && "open" in to ? to.open : undefined}
      >
        {to && "panel" in to ? to.panel : undefined}
      </BarFact>
    )
  })
}
