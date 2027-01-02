// 03-verify.md as QualityLayer writes it from its records, whole each time: what came of each result, the
// checks and the reviews; 02-implement.md is written beside it (build-file.ts). The Markdown tab, a stop
// without a page and the pull request read them.

import type { Ctx } from "../../ctx.ts"
import { includingAdded } from "../docs/added.ts"
import { parseDoc } from "../docs/frontmatter.ts"
import { agentsPart, slicesOf } from "../docs/slices.ts"
import { holdsNothing } from "../git/second-code.ts"
import { PROOF_MARKS, TAKEN_BEFORE } from "../proof-words.ts"
import { ownHeading, planSummary } from "../ship/pr-text.ts"
import { type Task, taskDocPath } from "../task/store.ts"
import { line, section, writeBuild } from "./build-file.ts"
import { checkLines } from "./check-lines.ts"
import { keptEarlier } from "./earlier-result.ts"
import { evidenceNamed, placedPictures } from "./evidence-pictures.ts"
import { openThings } from "./facts-words.ts"
import { toldPage } from "./lead.ts"
import { pageStory } from "./markdown.ts"
import { picturesOf } from "./named-pictures.ts"
import { LEFT_OPEN } from "./point-words.ts"
import { stopProof } from "./proof.ts"
import { finalStop } from "./stops.ts"
import type { ProofRow, StopFacts } from "./types.ts"

/** The first line under the title of the result, which is QualityLayer's to write. */
const OURS = "<!-- QualityLayer writes this file from its records. -->"

const written = (title: string, parts: readonly string[]): string =>
  `${[`# ${title}`, "", OURS, "", ...parts].join("\n").trimEnd()}\n`

const markOf = ({ proof }: ProofRow): string =>
  proof === undefined
    ? ""
    : `${PROOF_MARKS[proof.by](proof.command)}${proof.old ? TAKEN_BEFORE : ""}`

/** What a result is about; its rules stand in the Plan. */
const shortTitle = (title: string): string => line(title).split(/(?<=[.!?])\s/)[0] ?? ""

/** One result with what came of it. */
function pointLine(row: ProofRow): string {
  const { point, title, state, words, otherwise } = row
  const mark = markOf(row)
  const why = otherwise?.startsWith(LEFT_OPEN) ? otherwise : ""
  const open =
    mark === "" && state !== "proven" && state !== "confirmed"
      ? ` · ${why ? line(why).replace(LEFT_OPEN, LEFT_OPEN.toLowerCase()) : words.toLowerCase()}`
      : ""
  return `${point}. ${shortTitle(title)}${mark}${open}`
}

/** The results, what all of them have in common said once above them. */
function pointLines(rows: readonly ProofRow[]): string[] {
  const [mark = "", ...others] = new Set(rows.map(markOf))
  if (rows.length < 2 || mark === "" || others.length > 0) return rows.map(pointLine)
  const titles = rows.map(({ point, title }) => `${point}. ${shortTitle(title)}`)
  return [`All ${rows.length}${mark.replace(" · ", " ")}:`, "", ...titles]
}

/** Each picture with its name under it (`withoutPictures` takes both away). */
const pictureLines = async (ctx: Ctx, task: Task): Promise<string[]> =>
  (await picturesOf(ctx, task)).flatMap(({ file, label }) => {
    const name = line(label).replace(/[[\]*\\]/g, "")
    return [`![${name}](${file})\\`, `*${name}*`, ""]
  })

/** What the agent says of its change above the slices of its build file; empty where it wrote nothing. */
const saidOf = (build: string): string =>
  (agentsPart(build).split(/^##\s/m)[0] ?? "").replace(/^#\s[^\n]*\n?/m, "").trim()

/** What changed where no page tells it: the agent's own words, else the slices as they were built. */
async function plainStory(ctx: Ctx, task: Task): Promise<{ said: string; shown: string[] }> {
  const build = await ctx.fs.readFile(taskDocPath(task, "implement")).catch(() => "")
  const said = saidOf(build)
  const slices = slicesOf(build).flatMap(({ title }) => (title === "" ? [] : [`- ${line(title)}`]))
  const words = said === "" ? slices : [said]
  const pictures = await pictureLines(ctx, task)
  return {
    said,
    shown: [...words, ...(words.length * pictures.length > 0 ? [""] : []), ...pictures],
  }
}

/** What the review opens with although it is open. */
const leftLines = (facts: StopFacts | null): string[] =>
  facts === null ? [] : openThings(facts).map((each) => `- ${line(each)}`)

async function resultText(ctx: Ctx, task: Task): Promise<string | null> {
  const stop = await finalStop(ctx, task)
  if (stop === null) return null
  const { rows, facts } = await stopProof(ctx, task, stop)
  const plan = await ctx.fs.readFile(taskDocPath(task, "plan")).catch(() => "")
  const page = (await toldPage(ctx, task, stop)) ?? ""
  const placed = placedPictures(page, new Set(evidenceNamed(page)))
  const told = pageStory(placed.html, { under: 2 }).trim()
  // The page's first sentence can be its heading: the file has the task's title in its place.
  const lead = told === "" ? "" : ownHeading(page, task.title)
  const story = [lead, placed.write(told)].filter(Boolean).join("\n\n")
  const points = pointLines(rows)
  const plain = story === "" ? await plainStory(ctx, task) : { said: story, shown: [story] }
  // The plan was written before anything was built: it speaks only where nobody said what came of it.
  const why = plain.said === "" ? planSummary(includingAdded(parseDoc(plan).body)) : ""
  const heading = (await holdsNothing(ctx, task)) ? "What was found" : "What changed"
  // In the order of a pull request: what somebody wants to know first stands first.
  return written(task.title, [
    ...section("Why", why === "" ? [] : [why]),
    ...section(heading, plain.shown),
    ...section("Left open", leftLines(facts)),
    ...section("Checks", await checkLines(ctx, task, facts)),
    ...section("Done means", points),
  ])
}

/** Write the result, unless somebody else's text stands there. */
async function writeResult(ctx: Ctx, task: Task): Promise<void> {
  const text = await resultText(ctx, task)
  if (text === null) return
  const path = taskDocPath(task, "verify")
  const before = (await ctx.fs.exists(path)) ? await ctx.fs.readFile(path) : null
  if (before === text) return
  if (before !== null && !before.includes(OURS) && !(await keptEarlier(ctx, task, before))) return
  await ctx.fs.writeFile(path, text)
}

/** Bring both files up to date with the records. */
export async function writeStepFiles(ctx: Ctx, task: Task): Promise<void> {
  await writeBuild(ctx, task)
  if (task.stage === "verify" || task.stage === "shipped") await writeResult(ctx, task)
}
