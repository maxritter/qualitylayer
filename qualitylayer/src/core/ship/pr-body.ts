// The pull request's description of a task on disk: its result page written out as text, or, where none
// was drawn, its Verify file (pr-text.ts) with the approved Plan's summary where nobody wrote a reason.
// Also the file `gh --body-file` reads.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { documentsFs } from "../../publication-fs.ts"
import { RECORDS_DIR } from "../docs/names.ts"
import { sectionRanges } from "../docs/rules/types.ts"
import { withDataAsText } from "../factory-runtime/data-text.ts"
import { evidenceNamed, type PlacedPicture, placedPictures } from "../stop/evidence-pictures.ts"
import { recordedPictures } from "../stop/fill.ts"
import { toldPage } from "../stop/lead.ts"
import { pageMarkdown, pageStory } from "../stop/markdown.ts"
import { stopProof } from "../stop/proof.ts"
import { fillProofSection } from "../stop/proof-section.ts"
import { finalStop, type Stop } from "../stop/stops.ts"
import { readmePath, type Task } from "../task/store.ts"
import { type ClosingPass, descriptionPath } from "./closing-pass.ts"
import { pageBody, planSummary, pullRequestBody, section } from "./pr-text.ts"

export { planSummary } from "./pr-text.ts"

/** The result page's words with its proof as the closing pass has it; empty for a page without words. */
async function drawnDescription(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  closing: ClosingPass | undefined,
): Promise<string> {
  const page = (await toldPage(ctx, task, stop)) ?? ""
  return pageStory(page) === "" ? "" : pageAsText(ctx, task, stop, page, closing)
}

async function pageAsText(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  page: string,
  closing?: ClosingPass,
): Promise<string> {
  const { rows, facts } = await stopProof(ctx, task, stop, { closing })
  return pageBody(pageMarkdown(fillProofSection(page, rows, facts?.words), { title: false }))
}

export type PicturedText = { body: string; pictures: PlacedPicture[] }

/**
 * The same words with the recorded screenshots where the page shows them, each named by its file in the
 * task's folder (pr-pictures.ts sends them); null for a page without any.
 */
export async function describePictured(ctx: Ctx, task: Task): Promise<PicturedText | null> {
  const stop = await finalStop(ctx, task)
  const page = stop === null ? null : await toldPage(ctx, task, stop)
  if (stop === null || !page || pageStory(page) === "") return null
  const recorded = await recordedPictures(ctx, task, evidenceNamed(page))
  const placed = placedPictures(page, new Set(recorded.keys()))
  const text = await pageAsText(ctx, task, stop, placed.html)
  const pictures = placed.shown(text)
  return pictures.length === 0 ? null : { body: placed.write(text), pictures }
}

/**
 * The description as it goes out: the words of the result page that tells the story (stop/lead.ts), else
 * the Verify file's; where Verify has no Why written, the approved Plan's summary says it. `closing`:
 * the pass as the approval being recorded reads it, whose own record is written after this text.
 */
export async function describeChange(ctx: Ctx, task: Task, closing?: ClosingPass): Promise<string> {
  const stop = await finalStop(ctx, task)
  const drawn = stop === null ? "" : await drawnDescription(ctx, task, stop, closing)
  if (drawn !== "") return drawn
  const proof = stop === null ? null : await stopProof(ctx, task, stop, { closing })
  const path = descriptionPath(task)
  const fs = documentsFs(ctx, task)
  const body = (await fs.exists(path))
    ? pullRequestBody(await withDataAsText(ctx, task, await fs.readFile(path)), proof?.facts?.words)
    : ""
  if (sectionRanges(body).some(({ heading }) => heading === "Why")) return body
  const plan = await fs.readFile(readmePath(task)).catch(() => "")
  const parts = [section("Why", planSummary(plan)), body.trim()].filter(Boolean)
  return parts.length === 0 ? "" : `${parts.join("\n\n")}\n`
}

/** Where a task's pull request body is written for `gh --body-file`. */
export const bodyFilePath = (task: Pick<Task, "dir">): string =>
  join(task.dir, RECORDS_DIR, "pull-request-body.md")

/** Write the body beside the records, unless it is there as it is. */
export async function writeBodyFile(
  ctx: Ctx,
  task: Pick<Task, "dir">,
  body: string,
): Promise<void> {
  const file = bodyFilePath(task)
  await ctx.fs.mkdir(join(task.dir, RECORDS_DIR))
  if (!(await ctx.fs.exists(file)) || (await ctx.fs.readFile(file)) !== body)
    await ctx.fs.writeFile(file, body)
}

async function hasResultPage(ctx: Ctx, task: Task): Promise<boolean> {
  const stop = await finalStop(ctx, task)
  return stop !== null && typeof (await toldPage(ctx, task, stop)) === "string"
}

/**
 * The file `gh pr create --body-file` reads: in a task the exported body, written beside the
 * records; in any other layout the description itself.
 */
export async function pullRequestBodyFile(
  ctx: Ctx,
  task: Task,
  closing?: ClosingPass,
): Promise<string> {
  const path = descriptionPath(task)
  if (!(await ctx.fs.exists(path)) && !(await hasResultPage(ctx, task))) return path
  const file = bodyFilePath(task)
  await writeBodyFile(ctx, task, await describeChange(ctx, task, closing))
  return file
}
