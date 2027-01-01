import { verdictWords } from "../../../core/pages/verdict-words.ts"
import { disagreement, gapTail, reviewHead, reviewItem } from "./plan-scan.ts"
import { verdictLength } from "./plan-scan-core.ts"

/** Who backs a panel's finding: the backers, each objector with its reason, and what else the line says. */
export type Backing = {
  kind: "all" | "split" | "one"
  backers: string[]
  objections: { name: string; reason: string }[]
  /** The reviewer raised it in the second round, so nobody answered it. */
  secondRound?: true
  /** Reviewers whose second-round answer could not be read for this finding. */
  silent: string[]
}

export type ReviewView = {
  /** "Second opinion · Codex, GPT-6.1 Sol", or "Plan review · Sonnet 5.6 (no second vendor installed)". */
  label: string
  /** What follows the label on the same line: the verdict and the tally, or what the reviewer is doing. */
  summary: string
  /** A review panel's reviewers by name ("Codex", "Grok", "Pi"); absent for one reviewer. */
  panel?: string[]
  findings: { what: string; answer: string; backing?: Backing }[]
  /** Who was named to read it and did not, each with the reason (core/pages/plan-sections.ts). */
  without?: string[]
}

/** A finding's `Panel:` words ("Grok, Pi · Codex disagrees: needs the time; Pi gave no readable answer") as parts. */
export function backingOf(kind: Backing["kind"], who: string): Backing {
  const late = who.match(/^(.+), second round$/)
  if (late?.[1] !== undefined)
    return { kind, backers: [late[1].trim()], objections: [], secondRound: true, silent: [] }
  // Only the closing "; <name> gave no readable answer" parts are gaps: a reason may hold a semicolon.
  const tail = gapTail(who)
  const main = tail === "" ? who : who.slice(0, -tail.length)
  const gaps = tail
    .split(/;\s*/)
    .map((gap) => gap.trim())
    .filter((gap) => gap !== "")
  const [names = "", ...against] = main.split(/\s·\s/)
  return {
    kind,
    backers: names
      .split(/,\s*/)
      .map((n) => n.trim())
      .filter((n) => n !== ""),
    objections: against.flatMap((part) => {
      const said = disagreement(part)
      return said !== null ? [{ name: said.name.trim(), reason: said.reason?.trim() ?? "" }] : []
    }),
    silent: gaps.flatMap((gap) => {
      const name = gap.match(/^(.+?) gave no readable answer$/)?.[1]
      return name !== undefined ? [name.trim()] : []
    }),
  }
}

/** A finding line's rest after its text: a panel's backing, then the planner's answer. */
const BACKED =
  /^Panel: (all|split|one) · (.*?) · ((?:Taken|Kept|Asked of you|answered|not answered yet)\b.*)$/

/** The text of *Reviews*, or null while no review stands in it. */
export function reviewOf(fallback: string): ReviewView | null {
  const lines = fallback.split(/\r?\n/).filter((l) => l.trim() !== "")
  const head = lines[0] === undefined ? null : reviewHead(lines[0])
  if (head === null) return null
  const [label, said] = head
  const findings = lines.slice(1).flatMap((l) => {
    const item = reviewItem(l)
    if (item === null) return []
    const [what, rest] = item
    const backed = rest.match(BACKED)
    return backed !== null
      ? [
          {
            what,
            answer: backed[3] ?? "",
            backing: backingOf(backed[1] as Backing["kind"], backed[2] ?? ""),
          },
        ]
      : [{ what, answer: rest }]
  })
  const without = /^Did not read it: (.+)\.$/m.exec(fallback)?.[1]?.split("; ")
  const panel = label.match(/^Review panel · (.+)$/)?.[1]
  const trimmed = said.trim()
  const cut = verdictLength(trimmed)
  const verdict = trimmed.slice(0, cut)
  const summary = cut < 0 ? trimmed : `${verdictWords(verdict) ?? verdict}${trimmed.slice(cut)}`
  return {
    label,
    summary,
    ...(panel !== undefined ? { panel: panel.split(/,\s*/).map((n) => n.trim()) } : {}),
    findings,
    ...(without === undefined ? {} : { without }),
  }
}

function settledReviewMeta(did: string, summary: string, before: boolean): string {
  if (before) return `${did} before the last change`
  const taken = Number(/(?<!\d)(\d+)\s+taken/i.exec(summary)?.[1] ?? Number.NaN)
  if (!Number.isNaN(taken) && taken > 0) {
    return `${did}, ${taken} ${taken === 1 ? "change" : "changes"} taken`
  }
  if (/(?:^approved)|(?:nothing to change)|(?:\b0 findings)/i.test(summary)) {
    return `${did}, no changes`
  }
  return did
}

/**
 * The review in the header's meta line: "Codex reviewed it, 2 changes taken". Null while no review
 * stands, so the line says nothing rather than guess.
 */
export function reviewMeta(
  review: ReviewView | null,
  /** The Plan changed after the review settled: no reviewer read the last change. */
  before = false,
): string | null {
  if (review === null) return null
  // Until version 17: 16.2 wrote the design review of a Plan's page under Reviews.
  if (/^design reviewed$/i.test(review.label.trim())) {
    return `design reviewed, ${review.summary.replace(/\.\s*$/, "")}`
  }
  const who = /·\s*([^,(]+)/.exec(review.label)?.[1]?.trim() ?? "the reviewer"
  if (/could not run/i.test(review.label)) return `${who} could not run the review`
  if (review.panel !== undefined && /\bround [12] of 2\b/.test(review.summary)) return null
  const did =
    review.panel !== undefined ? `${review.panel.length} reviewers read it` : `${who} reviewed it`
  return settledReviewMeta(did, review.summary, before)
}

/** The slug the Reader scrolls to for a heading. */
export const slugOf = (heading: string): string =>
  heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
