// 02-implement.md and 03-verify.md as QualityLayer writes them from its records, whole each time: what the
// agent said while it built and the files it changed; what came of each result, the checks and the
// reviews. The Markdown tab, a stop without a page and the pull request read them.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { latestRuns, readCheckRecords } from "../checks.ts"
import { didNotRun, shortReason } from "../code-quality/scanners/not-run.ts"
import type { ScanResult } from "../code-quality/scanners/scan.ts"
import { readTaskScans } from "../code-quality/scanners/task-scans.ts"
import { includingAdded } from "../docs/added.ts"
import { lastIteration, readBuildRecord } from "../docs/build-log.ts"
import { parseDoc } from "../docs/frontmatter.ts"
import { type DocRole, folderDoc, RECORDS_DIR } from "../docs/names.ts"
import { BUILT_HERE } from "../done/reviews.ts"
import { leftOutReason } from "../git/left-out.ts"
import { buildOwnPaths, taskFiles } from "../git/task-change.ts"
import { buildLines } from "../helpers-activity.ts"
import { PROOF_MARKS, TAKEN_BEFORE } from "../proof-words.ts"
import { requiredLimits } from "../required-lines.ts"
import { planSummary } from "../ship/pr-text.ts"
import { type Task, taskDocPath } from "../task/store.ts"
import { provenHere } from "../verification.ts"
import { nameOf } from "./facts-checks.ts"
import { alsoSaid, openThings } from "./facts-words.ts"
import { toldPage } from "./lead.ts"
import { pageStory } from "./markdown.ts"
import { picturesOf } from "./named-pictures.ts"
import { LEFT_OPEN } from "./point-words.ts"
import { stopProof } from "./proof.ts"
import { finalStop } from "./stops.ts"
import type { ProofRow, StopFacts } from "./types.ts"

/** The first line under the title of a file that is QualityLayer's to write. */
const OURS = "<!-- QualityLayer writes this file from its records. -->"

const FILES_NAMED = 60

/** One line of Markdown, whatever is quoted in it. */
const line = (text: string): string => text.replace(/\s+/g, " ").trim()

const section = (heading: string, lines: readonly string[]): string[] =>
  lines.length === 0 ? [] : [`## ${heading}`, "", ...lines, ""]

const written = (title: string, parts: readonly string[]): string =>
  `${[`# ${title}`, "", OURS, "", ...parts].join("\n").trimEnd()}\n`

async function buildText(ctx: Ctx, task: Task): Promise<string> {
  const [said, changed] = await Promise.all([
    buildLines(ctx, task),
    buildOwnPaths(ctx, task).catch(() => null),
  ])
  const files = (changed ?? []).filter((path) => !path.startsWith("docs/plans/"))
  const more = files.length - FILES_NAMED
  return written(`${task.title} · the build`, [
    ...section(
      "What was done",
      said.map((each) => `- ${line(each.line)}`),
    ),
    ...section("Changed files", [
      ...files.slice(0, FILES_NAMED).map((path) => `- \`${path}\``),
      ...(more > 0 ? [`- and ${more} more`] : []),
    ]),
  ])
}

/** One result with what came of it; a proven one ends as `readProof` reads it for the pull request. */
function pointLine({ point, title, state, words, otherwise, proof }: ProofRow): string {
  const old = proof?.old ? TAKEN_BEFORE : ""
  const mark = proof === undefined ? "" : `${PROOF_MARKS[proof.by](proof.command)}${old}`
  const why = otherwise?.startsWith(LEFT_OPEN) ? otherwise : ""
  const open =
    mark === "" && state !== "proven" && state !== "confirmed"
      ? ` · ${why ? line(why).replace(LEFT_OPEN, LEFT_OPEN.toLowerCase()) : words.toLowerCase()}`
      : ""
  return `${point}. ${line(title)}${mark}${open}`
}

/** Each picture with its name under it (`withoutPictures` takes both away). */
const pictureLines = async (ctx: Ctx, task: Task): Promise<string[]> =>
  (await picturesOf(ctx, task)).flatMap(({ file, label }) => {
    const name = line(label).replace(/[[\]*\\]/g, "")
    return [`![${name}](${file})\\`, `*${name}*`, ""]
  })

/** The project's checks, each as it last ran. */
async function checksRun(ctx: Ctx, task: Task, facts: StopFacts | null): Promise<string[]> {
  const why = new Map((facts?.red ?? []).map((red) => [red.name, red.why]))
  const all = (await readCheckRecords(ctx, task)).filter((record) => record.scope === "all")
  return latestRuns(all).map(({ command, ran, exit, notRun }) => {
    const because = (words: string | undefined, before: string, after = "") =>
      words ? `${before}${line(words)}${after}` : ""
    if (!ran || notRun !== undefined)
      return `- \`${command}\`: not run${because(notRun, " (", ")")}`
    return `- \`${command}\`: ${exit === 0 ? "passed" : `red${because(why.get(command), ". ")}`}`
  })
}

const scanWords = (scan: ScanResult): string | null => {
  if (didNotRun(scan)) return `not run (${shortReason(scan.notChecked[0]?.reason ?? "unknown")})`
  if (scan.state === "clean") return "nothing found"
  if (scan.state !== "findings") return null
  return scan.findings.length === 0 ? "nothing new" : `${scan.findings.length} found`
}

/** What the last review said, once there is one, and whether somebody fresh read the change. */
async function reviewLine(ctx: Ctx, task: Task): Promise<string[]> {
  const last = lastIteration(await readBuildRecord(ctx, task))
  const who =
    last?.judge === BUILT_HERE ? `Read by ${BUILT_HERE}, no fresh reviewer` : "Fresh reviewer"
  if (last?.result === "pass") return [`- ${who}: passed`]
  return last?.result === "fail" ? [`- ${who}: found something open`] : []
}

/** The project's checks and the scans, each with what came of it; what was not needed is left out. */
async function checkLines(ctx: Ctx, task: Task, facts: StopFacts | null): Promise<string[]> {
  const checks = await checksRun(ctx, task, facts)
  const scans = ((await readTaskScans(ctx, task))?.results ?? []).flatMap((scan) => {
    const words = scanWords(scan)
    return words === null ? [] : [`- ${nameOf(scan.scanner)}: ${words}`]
  })
  // What was due and never ran (code health, a reviewer nobody could start) is on no list above.
  const said = [...checks, ...scans].join("\n")
  const missed = (facts?.notRun ?? [])
    .filter(({ name }) => !said.includes(name))
    .map(({ name, why }) => `- ${name}: not run${why ? ` (${line(why)})` : ""}`)
  // The person's own lines that were left open or skipped; a command of theirs is among the checks.
  const asked = (await requiredLimits(ctx, task))
    .filter(({ text }) => !text.includes(": `"))
    .map(({ text }) => `- ${line(text)}`)
  const { out } = await taskFiles(ctx, task)
  const beside = out.map((each) => `- \`${each.path}\`: ${line(leftOutReason(each))}`)
  const read = await reviewLine(ctx, task)
  const also = facts === null ? [] : alsoSaid(facts).map((each) => `- ${each}`)
  const found = (facts?.smaller ?? []).map(({ what }) => `  - ${line(what)}`)
  const smaller = found.length === 0 ? [] : ["- Smaller findings:", ...found]
  return [...checks, ...also, ...scans, ...missed, ...read, ...smaller, ...asked, ...beside]
}

/** What the review opens with although it is open. */
const leftLines = (facts: StopFacts | null): string[] =>
  facts === null ? [] : openThings(facts).map((each) => `- ${line(each)}`)

async function resultText(ctx: Ctx, task: Task): Promise<string | null> {
  const stop = await finalStop(ctx, task)
  if (stop === null) return null
  const { rows, facts } = await stopProof(ctx, task, stop)
  const plan = await ctx.fs.readFile(taskDocPath(task, "plan")).catch(() => "")
  const story = pageStory((await toldPage(ctx, task, stop)) ?? "", { under: 2 }).trim()
  const points = rows.map(pointLine)
  const why = planSummary(includingAdded(parseDoc(plan).body))
  return written(task.title, [
    ...section("Why", why === "" ? [] : [why]),
    ...section("What changed", story === "" ? await pictureLines(ctx, task) : [story]),
    ...section("Done means", points),
    ...section("Left open", leftLines(facts)),
    ...section("Checks", await checkLines(ctx, task, facts)),
  ])
}

/**
 * Write a file of ours. Until version 17: one that 16.0 wrote stays as long as its own words hold; once this
 * version checked the change, it is kept under records/ and ours takes its place.
 */
async function writeOurs(ctx: Ctx, task: Task, role: DocRole, text: string | null): Promise<void> {
  if (text === null) return
  const path = join(task.dir, folderDoc(role))
  const before = (await ctx.fs.exists(path)) ? await ctx.fs.readFile(path) : null
  if (before === text) return
  if (before !== null && !before.includes(OURS)) {
    if (role !== "verify" || !(await provenHere(ctx, task))) return
    await ctx.fs.mkdir(join(task.dir, RECORDS_DIR))
    await ctx.fs.writeFile(join(task.dir, RECORDS_DIR, "verify-16.0.md"), before)
  }
  await ctx.fs.writeFile(path, text)
}

/** Bring both files up to date with the records. */
export async function writeStepFiles(ctx: Ctx, task: Task): Promise<void> {
  await writeOurs(ctx, task, "implement", await buildText(ctx, task))
  if (task.stage === "verify" || task.stage === "shipped")
    await writeOurs(ctx, task, "verify", await resultText(ctx, task))
}
