// Pure parsing helpers for Plan review status pills, reviewer identity, and finding stances.

import { AGENT_NAMES } from "../../../core/agents/ids.ts"
import type { ReviewView } from "./plan-model.ts"

export type ReviewStatus = {
  tone: "running" | "waiting" | "done" | "muted"
  label: string
  needsWake: boolean
}

export type FindingStance = "taken" | "kept" | "ask" | "pending"

/** The agent a reviewer's name belongs to ("Codex" is `codex`), for its mark. */
export const agentOf = (name: string): string | null =>
  (Object.entries(AGENT_NAMES).find(([, shown]) => shown === name)?.[0] ?? null) as string | null

export function parseReviewerIdentity(label: string) {
  const second = /^Second opinion\s*·\s*/i.test(label)
  const raw = second ? label.replace(/^Second opinion\s*·\s*/i, "").trim() : label.trim()
  const parts = raw.split(/,\s*/)
  const first = parts[0]?.trim() ?? ""
  const agent = agentOf(first)
  const title = parts.length > 1 ? `${first} · ${parts.slice(1).join(", ")}` : raw
  return { tag: second ? "Second opinion" : null, agent, title }
}

export function parseFindingAnswer(answer: string): {
  stance: FindingStance
  chip: string
  detail: string
} {
  const trimmed = answer.trim()
  const match = /^(Taken|Kept|Asked of you|Ask)\b/i.exec(trimmed)
  if (!match) return { stance: "pending", chip: "Pending", detail: "" }
  const kind = (match[1] ?? "Pending").toLowerCase()
  const stance: FindingStance = kind === "taken" ? "taken" : kind === "kept" ? "kept" : "ask"
  const chip = stance === "taken" ? "Taken" : stance === "kept" ? "Kept" : "Ask"
  const rest = trimmed.slice(match[0].length).trimStart()
  const detail =
    rest.startsWith(":") || rest.startsWith("·") || rest.startsWith("-")
      ? rest.slice(1).trimStart()
      : rest
  return { stance, chip, detail }
}

function reviewTally(summary: string) {
  return {
    taken: Number(/\b(\d+)\s+taken\b/i.exec(summary)?.[1] ?? 0),
    kept: Number(/\b(\d+)\s+kept\b/i.exec(summary)?.[1] ?? 0),
    asked: Number(/\b(\d+)\s+asked\b/i.exec(summary)?.[1] ?? 0),
  }
}

function resolvedLabel(total: number, tally: { taken: number; kept: number; asked: number }) {
  const parts = [
    tally.taken > 0 ? `${tally.taken} taken` : "",
    tally.kept > 0 ? `${tally.kept} kept` : "",
    tally.asked > 0 ? `${tally.asked} asked` : "",
  ].filter(Boolean)
  return `${total} resolved (${parts.join(", ")})`
}

/** Whether the document says the review still runs, in the two lines QualityLayer writes for that. */
export const reviewRuns = (review: ReviewView): boolean =>
  /^(?:round [12] of 2\b|reading .+ now\b)/.test(review.summary.trim())

/** Semantic status pill for a Plan review, derived from its recorded summary and findings. */
export function reviewStatusOf(
  review: ReviewView,
  working = false,
  running = reviewRuns(review),
): ReviewStatus {
  const summary = review.summary.trim()
  if (running) {
    return { tone: "running", label: "Reviewing…", needsWake: false }
  }
  const tally = review.findings.length ? { taken: 0, kept: 0, asked: 0 } : reviewTally(summary)
  let pending = 0
  for (const f of review.findings) {
    const { stance } = parseFindingAnswer(f.answer)
    if (stance === "pending") pending++
    else tally[stance === "ask" ? "asked" : stance]++
  }
  if (pending)
    return working
      ? { tone: "running", label: "Incorporating…", needsWake: false }
      : { tone: "waiting", label: `${pending} pending`, needsWake: false }
  const answeredTotal = tally.taken + tally.kept + tally.asked
  if (review.findings.length === 0 && /\b(nothing found|approved?)\b/i.test(summary)) {
    return { tone: "done", label: "Passed", needsWake: false }
  }
  if (answeredTotal > 0) {
    return {
      tone: "done",
      label: resolvedLabel(Math.max(review.findings.length, answeredTotal), tally),
      needsWake: false,
    }
  }
  return { tone: "muted", label: summary || "Recorded", needsWake: false }
}
