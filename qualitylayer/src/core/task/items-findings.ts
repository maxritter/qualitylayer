import type { Ctx } from "../../ctx.ts"
import type { CrossReviewPoint } from "../config-values.ts"
import type { Item } from "../items.ts"
import { readRun, reviewFile } from "../review/cross.ts"
import { makeItem, readOptionalText } from "./items-helpers.ts"
import { type Finding, reviewFindings } from "./review-findings.ts"
import type { Task } from "./store.ts"

export { checkFacts, noteItems } from "./items-facts.ts"
export { reviewFindings } from "./review-findings.ts"

function findingToItem(
  finding: Finding,
  params: { index: number; total: number; step: "plan" | "verify"; reviewer: string },
): Item {
  const { index, total, step, reviewer } = params
  const settled =
    finding.answer !== undefined && (finding.stance === "taken" || finding.stance === "kept")
  const why = settled
    ? `${finding.stance === "taken" ? "Taken" : "Kept"} · ${finding.answer}`
    : finding.stance === "ask"
      ? finding.answer
      : finding.detail
  return makeItem({
    id: `${step}:finding:${index + 1}`,
    step,
    kind: "finding",
    blocking: step === "verify" && !settled,
    ...(step === "plan" ? { uncounted: true as const } : {}),
    kindLabel: `${reviewer}'s review · ${index + 1} of ${total}`,
    what: finding.what,
    answers: { options: [] },
    ...(settled ? { state: "settled" as const } : {}),
    ...(why !== undefined && why !== "" ? { why } : {}),
  })
}

/**
 * Each finding of the other agent's review of the Plan or of the change.
 */
export async function findingItems(
  ctx: Ctx,
  task: Task,
  point: CrossReviewPoint = "plan",
): Promise<{ items: Item[]; line: string | null }> {
  const run = await readRun(ctx, task, point)
  if (run === null || run.state !== "done") return { items: [], line: null }
  const found = reviewFindings(await readOptionalText(ctx, reviewFile(task, point)))
  const step = point === "plan" ? "plan" : "verify"
  const taken = found.filter((finding) => finding.stance === "taken").length
  const summary =
    found.length === 0
      ? "nothing to change"
      : `${found.length} ${found.length === 1 ? "finding" : "findings"}, ${taken} taken`
  return {
    line: `${run.name} reviewed it: ${summary}`,
    items: found.map((finding, index) =>
      findingToItem(finding, { index, total: found.length, step, reviewer: run.name }),
    ),
  }
}
