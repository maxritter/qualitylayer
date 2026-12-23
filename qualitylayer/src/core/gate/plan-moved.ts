// What moved since the person approved the Plan, in words an agent can act on: which part (what
// they agreed, Decided with you, the rest of the Plan) and a few changed lines against the copy kept
// at approval, so the passages the person owns can be put back without digging the old text out of a
// transcript.

import type { Ctx } from "../../ctx.ts"
import { sectionText } from "../docs/build-log.ts"
import { parseDoc } from "../docs/frontmatter.ts"
import { withoutMarkerText } from "../docs/markers.ts"
import { folderDoc } from "../docs/names.ts"
import { type Task, taskDocPath } from "../task/store.ts"
import { movedPage } from "./approved-page.ts"
import { changedLines, readApprovedPlan } from "./approved-plan.ts"
import { agreedOf, type Baseline, DECIDED_BY_YOU, readBaseline, userDecisions } from "./baseline.ts"

/** Lines of the diff the message shows. */
const SHOWN = 10
const WIDTH = 150

const clip = (line: string) => (line.length > WIDTH ? `${line.slice(0, WIDTH - 1)}…` : line)

/** The Plan without its Decided with you and without the text QualityLayer writes between markers. */
const withoutDecided = (markdown: string): string => {
  const text = withoutMarkerText(markdown)
  const decided = sectionText(text, DECIDED_BY_YOU)
  return decided === "" ? text : text.replace(decided, "")
}

async function planNow(ctx: Ctx, task: Task): Promise<string | null> {
  const path = taskDocPath(task, "plan")
  return (await ctx.fs.exists(path)) ? parseDoc(await ctx.fs.readFile(path)).body : null
}

async function diffOf(ctx: Ctx, task: Task): Promise<string | null> {
  const approved = await readApprovedPlan(ctx, task)
  const now = await planNow(ctx, task)
  if (approved === null || now === null) return null
  const lines = changedLines(approved, now)
  if (lines.length === 0) return ""
  const shown = lines.slice(0, SHOWN).map(clip)
  const more = lines.length - shown.length
  return [
    `Changed lines in ${folderDoc("plan")} against the copy kept at approval ("-" was approved, "+" is there now):`,
    ...shown,
    ...(more > 0 ? [`… and ${more} more changed lines`] : []),
  ].join("\n")
}

/** A text in the words it says: lines trimmed, runs of spaces one space, blank lines gone. */
const flat = (text: string): string =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+/g, " "))
    .filter((line) => line !== "")
    .join("\n")

/**
 * What of the person's own words differs from what they approved. The baseline's digests say so
 * first; a passage put back word for word still counts as unmoved when only its spacing differs
 * from the copy kept at approval (an editor's trailing space or blank line), so restoring it is
 * accepted instead of refused as a change to what the person decided.
 */
export async function movedByUser(
  ctx: Ctx,
  task: Task,
  baseline: Baseline | null,
): Promise<{ agreed: boolean; decided: boolean; page: boolean }> {
  const page = (await movedPage(ctx, task)) !== null
  if (baseline === null) return { agreed: true, decided: true, page }
  const now = await userDecisions(ctx, task)
  const approved = await readApprovedPlan(ctx, task)
  const plan = await planNow(ctx, task)
  let agreed = baseline.agreed !== now.agreed
  if (agreed && approved !== null && plan !== null)
    agreed = flat(agreedOf(approved)) !== flat(agreedOf(plan))
  let decided = baseline.decided !== now.decided
  if (decided && approved !== null && plan !== null)
    decided =
      flat(withoutMarkerText(sectionText(approved, DECIDED_BY_YOU))) !==
      flat(withoutMarkerText(sectionText(plan, DECIDED_BY_YOU)))
  return { agreed, decided: decided || answersMoved(baseline, now.answers), page }
}

/** Whether the person's planning answers differ from those the Plan was approved with. */
const answersMoved = (baseline: Baseline, answers: [string, string][]): boolean =>
  JSON.stringify(baseline.answers) !== JSON.stringify(answers)

/**
 * The sentence for a refusal: what moved since approval and the lines to restore. Empty when the task
 * has no baseline (nothing was approved to compare with).
 */
export async function movedSinceApproval(ctx: Ctx, task: Task): Promise<string> {
  const baseline = await readBaseline(ctx, task)
  if (baseline === null) return ""
  const byUser = await movedByUser(ctx, task, baseline)
  const moved: string[] = []
  if (byUser.agreed) moved.push("what you agreed (Problem, Scope, Done means)")
  if (byUser.decided) moved.push(DECIDED_BY_YOU)
  const approved = await readApprovedPlan(ctx, task)
  const plan = (await planNow(ctx, task)) ?? ""
  if (approved === null || withoutDecided(approved) !== withoutDecided(plan)) moved.push("details")
  const page = await movedPage(ctx, task)
  if (page !== null) moved.push(`the page they approved (${page.file})`)
  if (moved.length === 0) return ""
  const parts = [`Moved since approval: ${moved.join(", ")}.`]
  if (page?.copy)
    parts.push(
      `The page as approved is in ${page.copy}: put it back, and show what differs on the next page.`,
    )
  if (approved === null)
    parts.push("No copy of the approved Plan was kept for this task, so there is no diff to show.")
  else {
    const diff = await diffOf(ctx, task)
    if (diff !== null && diff !== "") parts.push(diff)
  }
  return parts.join("\n")
}
