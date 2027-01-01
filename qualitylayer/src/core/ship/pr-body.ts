// The pull request's description of a task on disk: its result page written out as text, or, where none
// was drawn, its Verify file (pr-text.ts) with the approved Plan's summary where nobody wrote a reason.
// Also the file `gh --body-file` reads.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { documentsFs } from "../../publication-fs.ts"
import { RECORDS_DIR } from "../docs/names.ts"
import { sectionRanges } from "../docs/rules/types.ts"
import { withDataAsText } from "../factory-runtime/data-text.ts"
import { plural } from "../pages/lanes.ts"
import { checkLines, passedLine } from "../stop/check-lines.ts"
import { countedWords } from "../stop/counted-words.ts"
import {
  evidenceNamed,
  type PlacedPicture,
  placedInFile,
  placedPictures,
} from "../stop/evidence-pictures.ts"
import { openThings } from "../stop/facts-words.ts"
import { recordedPictures } from "../stop/fill.ts"
import { toldPage } from "../stop/lead.ts"
import { pageMarkdown, pageStory } from "../stop/markdown.ts"
import { stopProof } from "../stop/proof.ts"
import { fillProofSection } from "../stop/proof-section.ts"
import { finalStop, type Stop } from "../stop/stops.ts"
import type { StopFacts } from "../stop/types.ts"
import { readmePath, type Task, taskDocPath } from "../task/store.ts"
import { type ClosingPass, descriptionPath } from "./closing-pass.ts"
import { picturesIn } from "./pr-picture-names.ts"
import {
  afterLead,
  causeLine,
  headline,
  ownHeading,
  pageBody,
  planSummary,
  pullRequestBody,
  section,
} from "./pr-text.ts"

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

/** What stays open, for others who may read it before the fix: a security finding is only counted. */
function publicThings({ left = [], red, smaller = [] }: StopFacts): string[] {
  const counted = (found: readonly { security?: true }[], name: string): string[] => {
    const many = found.filter(({ security }) => security).length
    return many === 0 ? [] : [`${plural(many, name)}, described in the task's review`]
  }
  return [
    // Its reason can say where the hole is, so it stays with the task too.
    ...counted(left, "security finding"),
    ...openThings({ left: left.filter(({ security }) => !security), red }),
    ...counted(smaller, "smaller security finding"),
    ...smaller.flatMap(({ what, security }) => (security ? [] : [`Smaller: ${what}`])),
  ]
}

/** What stays open, as others may read it. */
const leftOpen = (facts: StopFacts | null): string =>
  facts === null
    ? ""
    : section(
        "Left open",
        publicThings(facts)
          .map((each) => `- ${each.replace(/\s+/g, " ").trim()}`)
          .join("\n"),
      )

/** The text with why it broke, for a bug whose Plan says it. */
async function withCause(ctx: Ctx, task: Task, text: string): Promise<string> {
  if (task.type !== "bugfix") return text
  const plan = await ctx.fs.readFile(taskDocPath(task, "plan")).catch(() => "")
  return afterLead(text, causeLine(plan, text))
}

async function pageAsText(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  page: string,
  closing?: ClosingPass,
): Promise<string> {
  const { rows, facts } = await stopProof(ctx, task, stop, { closing })
  // The agreed points are no news to a reviewer: the count says them, and what is open stands below.
  const passed = countedWords(facts, rows, passedLine(await checkLines(ctx, task, facts)))
  const story = pageMarkdown(fillProofSection(page, [], passed), { title: false }).trimEnd()
  const told = [
    ownHeading(page, headline(page) ?? task.title),
    await withCause(ctx, task, story),
    leftOpen(facts),
  ]
  return pageBody(told.filter(Boolean).join("\n\n"))
}

export type PicturedText = { body: string; pictures: PlacedPicture[] }

/**
 * The same words with the recorded screenshots where the page, or without one the Verify file, shows
 * them, each named by its file in the task's folder (pr-pictures.ts sends them); null without any.
 */
export async function describePictured(ctx: Ctx, task: Task): Promise<PicturedText | null> {
  const stop = await finalStop(ctx, task)
  const page = stop === null ? null : await toldPage(ctx, task, stop)
  if (stop === null || !page || pageStory(page) === "") return fileWithPictures(ctx, task, stop)
  const recorded = await recordedPictures(ctx, task, evidenceNamed(page))
  const placed = placedPictures(page, new Set(recorded.keys()))
  const text = await pageAsText(ctx, task, stop, placed.html)
  const pictures = placed.shown(text)
  return pictures.length === 0 ? null : { body: placed.write(text), pictures }
}

async function fileWithPictures(
  ctx: Ctx,
  task: Task,
  stop: Stop | null,
): Promise<PicturedText | null> {
  const file = await verifyFile(ctx, task)
  const recorded = await recordedPictures(ctx, task, picturesIn(file))
  if (recorded.size === 0) return null
  const placed = placedInFile(file, new Set(recorded.keys()))
  const text = await fileAsText(ctx, task, stop, placed.text)
  const pictures = placed.shown(text)
  return pictures.length === 0 ? null : { body: placed.write(text), pictures }
}

/** The Verify file as it reads; empty where there is none. */
async function verifyFile(ctx: Ctx, task: Task): Promise<string> {
  const path = descriptionPath(task)
  const fs = documentsFs(ctx, task)
  return (await fs.exists(path)) ? withDataAsText(ctx, task, await fs.readFile(path)) : ""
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
  const { text } = placedInFile(await verifyFile(ctx, task), new Set())
  return fileAsText(ctx, task, stop, text, closing)
}

async function fileAsText(
  ctx: Ctx,
  task: Task,
  stop: Stop | null,
  file: string,
  closing?: ClosingPass,
): Promise<string> {
  const proof = stop === null ? null : await stopProof(ctx, task, stop, { closing })
  const facts = proof?.facts ?? null
  const told =
    file === ""
      ? ""
      : pullRequestBody(
          file,
          countedWords(facts, proof?.rows ?? [], passedLine(await checkLines(ctx, task, facts))),
        ).trim()
  const body = [told && (await withCause(ctx, task, told)), told && pageBody(leftOpen(facts))]
    .filter(Boolean)
    .join("\n\n")
  if (sectionRanges(body).some(({ heading }) => ["Why", "What changed"].includes(heading)))
    return `${body}\n`
  const plan = await documentsFs(ctx, task)
    .readFile(readmePath(task))
    .catch(() => "")
  const parts = [section("Why", planSummary(plan)), body].filter(Boolean)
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
