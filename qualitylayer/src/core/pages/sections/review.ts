// The sections QualityLayer writes in a task's Review document (03-verify.md), one writer per `ql:`
// marker: What changed (the drawn page's words), Changed from the Plan, the Code line (the points that pass, the task's own commits and the
// security counts), the Screens designed beside built, and the Plan's Acceptance test as it ran. Ship
// is drawn by `fallbackOf` (render.ts). Everything above Ship is the pull request's body, exported as
// written (core/ship/pr-body.ts): names only, no pictures. Review opens when every point passes, so no
// section lists what is left.

import { judgedOnWords, type PassJudgedOn } from "../../proof-words.ts"
import type { RiskAtMerge, Walkthrough } from "../../review/walkthrough.ts"
import { countProven } from "../../stop/count.ts"
import { openChecks } from "../../stop/facts-words.ts"
import { resultState } from "../../stop/result-state.ts"
import { countedFacts } from "../lanes.ts"
import type { PageState, SectionWriters } from "../render.ts"
import { acceptanceMarkdown, screensMarkdown } from "./review-format.ts"

export { acceptanceMarkdown, screensMarkdown } from "./review-format.ts"

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

/**
 * *Changed from the Plan*: the files outside the cards and the amendments, in one line when there are none.
 * The agent reads it and names where to look first under *Code*.
 */
export function riskMarkdown(risk: RiskAtMerge, pending = false): string {
  const dependencies = risk.dependencies.filter((path) => risk.outside.includes(path))
  const names = (files: readonly string[]) =>
    `${files
      .slice(0, 3)
      .map((f) => `\`${f}\``)
      .join(", ")}${files.length > 3 ? ` and ${files.length - 3} more` : ""}`
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const lines = [
    ...(risk.outside.length > 0
      ? [
          `- ${count(risk.outside.length, "file", "files")} outside the task cards: ${names(risk.outside)}`,
        ]
      : []),
    ...(dependencies.length > 0
      ? [
          `- ${count(dependencies.length, "dependency file", "dependency files")} changed: ${names(dependencies)}`,
        ]
      : []),
    ...(risk.amendments > 0
      ? [`- ${count(risk.amendments, "amendment", "amendments")} to the approved Plan`]
      : []),
  ]
  if (lines.length > 0) return lines.join("\n")
  // Only what the records show: what the change does differently is told by the result page.
  return pending ? "" : "No file outside the task cards, no amendment to the approved Plan."
}

/** The points line as `codeMarkdown` writes it while the pass stands, at the start of the Code line. */
const POINTS_PASS = /^(All \d+ points?|\d+ of \d+ points?) pass(?= · |$)/

/**
 * A Code line written while the pass stood, said again for an approval of code the judge did not
 * pass: the same counts, with the commit they were judged on. A line that claims no pass stays.
 */
export function codeLineJudgedOn(written: string, judged: PassJudgedOn): string {
  const [first = "", ...rest] = written.split("\n")
  return [
    first.replace(POINTS_PASS, (_, counted: string) => `${counted} ${judgedOnWords(judged)}`),
    ...rest,
  ].join("\n")
}

/** The points that pass, or that nobody judged them, where no fresh reviewer was due. */
function pointsWords(view: Walkthrough, judged: PassJudgedOn | undefined): string {
  const total = plural(view.points.length, "point")
  const passing = countProven(
    view.points.map(({ status }) => ({ state: resultState(status) })),
  ).proven
  if (passing === 0 && view.acceptance.moved === true)
    return `${total} not proven since the last change`
  if (passing === 0 && view.acceptance.unjudged !== undefined)
    return `${total} not judged by a fresh reviewer`
  const counted = passing === view.points.length ? `All ${total}` : `${passing} of ${total}`
  return `${counted} ${judged === undefined ? "pass" : judgedOnWords(judged)}`
}

/**
 * *Code*: the points that pass, the checks that are open as the facts line says them, the task's own
 * commits and the security counts, in one line. With `judged`, the passes are named with the commit
 * they were given on, because the code approved is not the code the judge passed.
 */
export function codeMarkdown(
  view: Walkthrough,
  security: PageState["checks"][number] | undefined,
  judged?: PassJudgedOn,
  open: readonly string[] = [],
): string {
  const facts = security === undefined ? [] : countedFacts(security.result)
  return [
    ...(view.points.length > 0 ? [pointsWords(view, judged)] : []),
    ...open,
    ...(view.totals.commits > 0 ? [plural(view.totals.commits, "commit")] : []),
    ...(security === undefined
      ? []
      : [`Security: ${facts.length > 0 ? facts.join(", ") : security.result.trim()}`]),
  ].join(" · ")
}

export const reviewSections: SectionWriters = {
  /** What left the approved Plan. */
  risk: (state) =>
    state.walkthrough?.risk !== undefined
      ? riskMarkdown(
          state.walkthrough.risk,
          (state.walkthrough.changeScope?.pending.length ?? 0) > 0,
        )
      : null,
  /** The points that pass, the open checks, the task's own commits and the security counts. */
  code: (state) =>
    state.walkthrough === undefined
      ? null
      : codeMarkdown(
          state.walkthrough,
          state.checks.find((check) => check.label === "Security review"),
          state.passedOn,
          state.facts === undefined ? [] : openChecks(state.facts),
        ),
  /** The drawn result page in words: the file tells the same story when the page is gone. */
  page: (state) => state.resultStory ?? null,
  /** The Plan's screens, designed beside built. */
  screens: (state) => (state.walkthrough === undefined ? null : screensMarkdown(state.walkthrough)),
  /** The Plan's acceptance test as the run that passed ran it. */
  acceptance: (state) =>
    state.walkthrough === undefined ? null : acceptanceMarkdown(state.walkthrough.acceptance),
}
