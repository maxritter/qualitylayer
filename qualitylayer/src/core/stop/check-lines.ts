// The checks of a result as lines of 03-verify.md: the project's commands, the scans, the factory's own
// checks and who read the change.

import type { Ctx } from "../../ctx.ts"
import { latestRuns, readCheckRecords } from "../checks.ts"
import { didNotRun, shortReason } from "../code-quality/scanners/not-run.ts"
import type { ScanResult } from "../code-quality/scanners/scan.ts"
import { readTaskScans } from "../code-quality/scanners/task-scans.ts"
import { lastIteration, readBuildRecord } from "../docs/build-log.ts"
import { BUILT_HERE } from "../done/reviews.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import { leftOutReason } from "../git/left-out.ts"
import { taskFiles } from "../git/task-change.ts"
import { reviewLanes } from "../pages/reader-lanes.ts"
import { requiredLimits } from "../required-lines.ts"
import { names } from "../ship/commit-stopped.ts"
import type { Task } from "../task/store.ts"
import { line } from "./build-file.ts"
import { nameOf, passedOwn } from "./facts-checks.ts"
import { alsoSaid } from "./facts-words.ts"
import type { StopFacts } from "./types.ts"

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
async function reviewSaid(ctx: Ctx, task: Task): Promise<string | null> {
  const last = lastIteration(await readBuildRecord(ctx, task))
  const who =
    last?.judge === BUILT_HERE ? `Read by ${BUILT_HERE}, no fresh reviewer` : "Independent review"
  if (last?.result === "pass") return `${who}: passed`
  if (last?.result !== "fail") return null
  const lane = (await reviewLanes(ctx, task)).find(({ id }) => id === "judge")
  return `${who}: ${lane?.state === "fail" ? "found something open" : "what it found is fixed"}`
}

/** The review and what changed after it, in one line: a pass is of the code it read. */
async function reviewLine(
  ctx: Ctx,
  task: Task,
  { unread = [] }: Pick<StopFacts, "unread">,
): Promise<string[]> {
  const said = await reviewSaid(ctx, task)
  const moved = unread.length === 0 ? "" : `Changed after the review: ${names(unread)}`
  const line = [said, moved].filter(Boolean).join(". ")
  return line === "" ? [] : [`- ${line}`]
}

/** The project's checks and the scans, each with what came of it; what was not needed is left out. */
export async function checkLines(ctx: Ctx, task: Task, facts: StopFacts | null): Promise<string[]> {
  const checks = await checksRun(ctx, task, facts)
  const scans = ((await readTaskScans(ctx, task))?.results ?? []).flatMap((scan) => {
    const words = scanWords(scan)
    return words === null ? [] : [`- ${nameOf(scan.scanner)}: ${words}`]
  })
  // What was due and never ran (code health, a reviewer nobody could start) is on no list above.
  const says = (lines: string[], name: string) =>
    lines.some((each) => each.startsWith(`- ${name}: `) || each.startsWith(`- \`${name}\`: `))
  const run = await pinnedRunOf(ctx, task)
  const own = (run === null ? [] : passedOwn(run))
    .filter(({ name }) => !says(scans, name))
    .map(({ name, insteadOf }) => {
      const reader = insteadOf ? `, read by another agent in place of ${insteadOf}` : ""
      return `- ${name}: passed${reader}`
    })
  const missed = (facts?.notRun ?? [])
    .filter(({ name }) => !says([...checks, ...scans, ...own], name))
    .map(({ name, why }) => `- ${name}: not run${why ? ` (${line(why)})` : ""}`)
  // The person's own lines that were left open or skipped; a command of theirs is among the checks.
  const asked = (await requiredLimits(ctx, task))
    .filter(({ text }) => !text.includes(": `"))
    .map(({ text }) => `- ${line(text)}`)
  const { out } = await taskFiles(ctx, task)
  const beside = out.map((each) => `- \`${each.path}\`: ${line(leftOutReason(each))}`)
  const { unread, ran: _listed, ...others } = facts ?? {}
  const read = await reviewLine(ctx, task, { ...(unread ? { unread } : {}) })
  const also = alsoSaid(others).map((each) => `- ${each}`)
  const found = (facts?.smaller ?? []).map(({ what }) => `  - ${line(what)}`)
  const smaller = found.length === 0 ? [] : ["- Smaller findings:", ...found]
  return [...checks, ...also, ...scans, ...own, ...missed, ...read, ...smaller, ...asked, ...beside]
}

/** The checks of those lines that passed, by name: a pull request lists the very ones 03-verify.md does. */
export function passedLine(lines: readonly string[]): string {
  const by = (said: RegExp) => {
    const names = lines.flatMap((each) => {
      const line = /^- (.+?): (passed|nothing found|nothing new)\b(.*in place of)?/.exec(each)
      const [, name = "", result = "", instead] = line ?? []
      if (!said.test(result)) return []
      // A name of ours reads as a word of the sentence; a command stays as it is typed.
      const word = name.replace(/^[A-Z](?=[a-z])/, (first) => first.toLowerCase())
      return [instead ? `${name} (read by another agent)` : word]
    })
    return names.length === 0 ? "" : new Intl.ListFormat("en").format(names)
  }
  const passed = by(/^passed/)
  const clean = by(/^nothing/)
  return [passed && `Passed: ${passed}.`, clean && `The scans found nothing new: ${clean}.`]
    .filter(Boolean)
    .join(" ")
}
