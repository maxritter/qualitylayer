// What a factory's stage pages and the final review call things: a check by what it looks at, a
// result by what it means for the change, a decision by who took it. Never a step id, a component
// ref or a commit.

import type {
  ComponentCheckRecord,
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../../factory-contracts.ts"
import { plural } from "../../factory/factory-helpers.ts"
import { blockName } from "../../factory/factory-words.ts"
import { paramLabel } from "../../factory/standard-config.ts"

type Spec = ResolvedFactoryRun["pinnedSpec"]
type NamedRecord = Pick<ComponentCheckRecord, "stepId" | "component">

function labelOf(spec: Spec, stepId: string): string | undefined {
  const review = spec.reviews?.[stepId]?.label
  if (review) return review
  return Object.values(spec.suites ?? {})
    .flatMap((suite) => suite.steps)
    .find((step) => step.id === stepId)?.label
}

/** A check or review as a person knows it: the factory's own label, else what it looks at. */
export function checkName(spec: Spec, { stepId, component }: NamedRecord): string {
  return labelOf(spec, stepId) ?? blockName(component?.startsWith("ql/") ? component : stepId)
}

/** The checks a stage will run, before it has recorded any. */
export function plannedChecks(spec: Spec, stage: FactoryStageDef): { id: string; name: string }[] {
  const suite = stage.suite ? spec.suites?.[stage.suite] : undefined
  return (suite?.steps ?? [])
    .filter((step) => step.enabled !== false)
    .map((step) => ({
      id: step.id,
      name: checkName(spec, {
        stepId: step.id,
        component: step.kind === "component" ? step.component : null,
      }),
    }))
}

/** `Runs only when riskyChange is true.` names the switch as New task does. */
function switchWords(spec: Spec, text: string): string | null {
  const id = /^Runs only when (\w+) is /.exec(text)?.[1]
  const def = id ? spec.parameters?.[id] : undefined
  return def ? `only with ${paramLabel(def)}` : null
}

const firstClause = (text: string) => text.split(/[;\n]|\.(?:\s|$)/, 1)[0]?.trim() ?? ""

/** Words that only repeat the result the row already shows. */
const REPEATS = /^(?:check (?:passed|failed) \(exit \d+\)|passed|failed|not run|not needed)\.?$/i

/** Why a check was not needed. */
function skippedWords(spec: Spec, why: string): string {
  if (/^Nothing changed in /.test(why)) return "nothing it reads changed"
  return switchWords(spec, why) ?? (REPEATS.test(why) ? "" : firstClause(why))
}

/** One short line on a row: what was found, or why the check did not run. */
export function gistOf(spec: Spec, record: ComponentCheckRecord): string {
  const { outcome, findings, summary, reason = "" } = record
  if (outcome === "not-needed") return skippedWords(spec, reason || summary)
  if (outcome === "failed" && findings.length > 0) return plural(findings.length, "finding")
  const didNotRun = outcome === "unavailable" || outcome === "unverified"
  if (didNotRun || (record.point === "review" && reason)) return firstClause(reason)
  return REPEATS.test(summary) ? "" : summary
}

/** What the row opens to beside its findings: the output or the reviewer's words, when the gist cut them. */
export function detailOf(spec: Spec, record: ComponentCheckRecord): string | null {
  const text = (record.reason ?? (record.outcome === "not-needed" ? record.summary : "")).trim()
  if (text === "" || text.replace(/\.$/, "") === gistOf(spec, record)) return null
  return text
}

type Gate = StageAttemptRecord["gates"][number]

/** A settled gate as a sentence part: who decided and what. */
export function decisionWords({ state, kind, decidedBy }: Gate): string {
  if (decidedBy === "parameter" || state === "skipped") return "approval switched off"
  if (state === "changes-requested") return "you asked for changes"
  if (kind === "publish") return state === "declined" ? "no pull request" : "pull request created"
  return state === "declined" ? "you declined it" : "approved by you"
}

export const settledGates = (attempt: StageAttemptRecord | undefined): Gate[] =>
  attempt?.gates.filter((gate) => gate.state !== "pending") ?? []

const STATUS_WORDS: Readonly<Record<StageAttemptRecord["status"], string>> = {
  passed: "done",
  incomplete: "done",
  running: "in work",
  queued: "starting",
  failed: "failed",
  cancelled: "stopped",
  skipped: "not needed",
  "not-needed": "not needed",
  "waiting-human": "waits for you",
  "blocked-recovery": "waits for you",
}

/** Where a stage stands; `idle` when no agent works on the task, so an open stage is only the current one. */
export const statusWords = (attempt: StageAttemptRecord, idle = false): string =>
  idle && isOpen(attempt) ? "current" : STATUS_WORDS[attempt.status]

export const isOpen = (attempt: StageAttemptRecord | undefined): boolean =>
  attempt?.status === "running" || attempt?.status === "queued"

/** The first sentence that says something: headings, code, lists and lead-ins ("Run this:") left out. */
export function firstSentence(markdown: string): string {
  const prose = markdown
    .replace(/```[\s\S]*?```/g, "")
    .split("\n")
    .find((line) => /^[^\s#\-*|>].*[^:\s]\s*$/.test(line) && !/^\d+\./.test(line))
  return firstClause((prose ?? "").replace(/[`*_]/g, ""))
}
