import type { Ctx } from "../../ctx.ts"
import type { CrossReviewPoint } from "../config-values.ts"
import type { Comment } from "../gate/comments.ts"
import type { GateFile } from "../gate/gate.ts"
import { type AnswerKind, type Item, KIND_LABEL } from "../items.ts"
import { readRun, reviewFile } from "../review/cross.ts"
import { clipText, FINAL, makeItem, plainText, readOptionalText } from "./items-helpers.ts"
import { type Finding, reviewFindings } from "./review-findings.ts"
import type { Task } from "./store.ts"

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
): Promise<Item[]> {
  const run = await readRun(ctx, task, point)
  if (run === null || run.state !== "done") return []
  const found = reviewFindings(await readOptionalText(ctx, reviewFile(task, point)))
  const step = point === "plan" ? "plan" : "verify"
  return found.map((finding, index) =>
    findingToItem(finding, { index, total: found.length, step, reviewer: run.name }),
  )
}

function isPlanNoteComment(c: Comment, decided: number | undefined): boolean {
  if (c.delivered !== true || c.answer === undefined) return false
  if (c.item !== undefined || c.build !== undefined || c.source !== undefined) return false
  if (decided !== undefined && c.created > decided) return false
  return c.doc !== FINAL && c.doc !== "build"
}

/**
 * Answers to feedback stay in the document thread. They are information, never another
 * mandatory planning choice; a new unresolved choice uses the question transport.
 */
export function noteItems(comments: Comment[], gate: GateFile | null | true): Item[] {
  if (gate === null) return []
  const decided = gate !== true && gate.decision === "approved" ? gate.decided : undefined
  return comments
    .filter((c) => isPlanNoteComment(c, decided))
    .map((c) => {
      const passage = c.quote.trim() !== ""
      return makeItem({
        id: `plan:note:${c.id}`,
        step: "plan",
        kind: "note",
        uncounted: true,
        blocking: false,
        kindLabel: `${passage ? "Your comment" : KIND_LABEL.note} · answered`,
        what: clipText(plainText(c.answer ?? ""), 220),
        why: passage
          ? `On “${clipText(plainText(c.quote), 90)}” you wrote: ${clipText(plainText(c.remark), 160)}`
          : `You asked: “${clipText(plainText(c.remark), 160)}”`,
        answers: { options: passage ? (["resolve", "reply"] as AnswerKind[]) : [] },
      })
    })
}
