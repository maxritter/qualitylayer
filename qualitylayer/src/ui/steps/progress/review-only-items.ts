// A review of a branch or pull request as rows: read the change, its checks, the fresh reviewer with
// the points it rules on. From records QualityLayer keeps anyway (core/review/review-only-progress.ts).
// Once it is saved: its checks with what did not run, and each point with whether it holds.

import type { ReviewOnlyRecord } from "../../../core/review/review-only.ts"
import type { ReviewProgress, ReviewStage } from "../../../core/review/review-only-progress.ts"
import type { StopFacts } from "../../../core/stop/types.ts"
import type { TaskDetail } from "../../api.ts"
import { filledDetail, type StageItem, type StageItemState, type StageItems } from "./items.ts"

const STAGES: readonly { id: ReviewStage; title: string }[] = [
  { id: "read", title: "Read the change" },
  { id: "checks", title: "Checks" },
  { id: "reviewer", title: "Independent review" },
]

/** "cat a.ts > out" reads "cat a.ts": a trailing redirect to one file is dropped. */
function withoutRedirect(command: string): string {
  const at = command.lastIndexOf(">")
  if (at < 0) return command
  const target = command.slice(at + 1).trim()
  return target.includes(" ") ? command : command.slice(0, at).trimEnd()
}

/**
 * The agent's latest action, as its hooks report it: the tool running now, else the last one. A shell
 * line keeps its first command only ("git show ad86597 ran"), not its chain or heredoc.
 */
export function activityOf(task: Pick<TaskDetail, "live">): string | null {
  const signals = task.live?.signals
  const words = signals?.tool?.words ?? signals?.hook?.words ?? ""
  const [head = "", ...rest] = words.split(/;|&&|\|\||\||<<|\n/)
  const ending = / (ran|started)$/.exec(words)?.[0] ?? ""
  const line =
    rest.length === 0 ? words : `${withoutRedirect(head.trim().replace(/…$/, ""))}${ending}`
  return line === "" ? null : line.charAt(0).toLowerCase() + line.slice(1)
}

export function reviewOnlyItems(
  progress: ReviewProgress | null,
  activity: string | null,
): StageItem[] {
  if (progress === null) return []
  const at = STAGES.findIndex((stage) => stage.id === progress.stage)
  return STAGES.map(({ id, title }, index): StageItem => {
    const over: StageItemState = id === "checks" && progress.checks === null ? "not-run" : "done"
    const state = index < at ? over : index === at ? "working" : "waiting"
    const points = id === "reviewer" ? progress.points : []
    return {
      key: `review-${id}`,
      title,
      state,
      ...(id === "checks" && state === "working" && progress.checks !== null
        ? { since: progress.checks }
        : {}),
      detail: filledDetail({
        ...(state === "working" && activity !== null ? { text: activity } : {}),
        parts: points.map((point) => ({ key: point.id, title: point.text, state: "waiting" })),
      }),
    }
  })
}

/** A saved review's checks, and what its facts say did not run. */
export const reviewedItems = (
  { checks }: Pick<ReviewOnlyRecord, "checks">,
  notRun: StopFacts["notRun"],
): StageItem[] => [
  ...checks.map(
    ({ name, result, detail }): StageItem => ({
      key: `check-${name}`,
      title: name,
      state: result === "passed" ? "done" : "failed",
      gist: detail,
    }),
  ),
  ...notRun.map(
    ({ name, why }): StageItem => ({
      key: `check-not-run-${name}`,
      title: name,
      state: "not-run",
      ...(why ? { gist: why } : {}),
    }),
  ),
]

/** What the review says of each point: how its reviewer saw that it holds, or what it saw instead. */
export const reviewedPoints = ({ points }: Pick<ReviewOnlyRecord, "points">): StageItems => ({
  title: "Points",
  items: points.map(({ id, text, state, how, seen = "" }): StageItem => {
    const at = { key: `point-${id}`, title: text }
    if (state === "holds")
      return { ...at, state: "done", gist: how === "ran" ? "ran it" : "read the code" }
    const saw = how === "ran" ? "The reviewer ran it." : "The reviewer read it in the code."
    return {
      ...at,
      state: "failed",
      word: "Does not hold",
      detail: { text: `${seen} ${saw}`.trim() },
    }
  }),
})
