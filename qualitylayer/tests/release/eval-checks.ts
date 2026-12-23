// Checks over a kept task that one regular expression cannot make: they read two documents together
// (the Plan's questions for helpers against the helpers' reports, the Plan's Done means against the
// build's Proof order, the result page against the pull request body) or the shape of the task
// cards. A phase eval names one as a command:
//
//   ["bun", "{eval-checks}", "<name>"]    run in the kept repository with QUALITYLAYER_HOME set
//
// It prints `ok: <name> …` when the task passes and the problems, joined by "; ", when not. Kept
// free of the product's own code on purpose: an eval must not trust what it judges.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { pageLead } from "../../src/core/stop/markdown.ts"

/** The text of a `## <heading>` section, up to the next `##`, or null when the heading is missing. */
export function sectionOf(markdown: string, heading: string): string | null {
  const lines = markdown.split(/\r?\n/)
  let fence = false
  let start = -1
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ""
    if (/^ {0,3}(```|~~~)/.test(line)) fence = !fence
    if (fence) continue
    if (start === -1) {
      if (line.trimEnd() === `## ${heading}`) start = i
    } else if (/^##\s/.test(line)) return lines.slice(start + 1, i).join("\n")
  }
  return start === -1 ? null : lines.slice(start + 1).join("\n")
}

/** The numbers in a comma-and-range list: "1, 3" or "2-4" or "1 and 2". */
function numbersIn(list: string): number[] {
  const out = new Set<number>()
  for (const m of list.matchAll(/(\d+)\s*[-–]\s*(\d+)/g))
    for (let n = Number(m[1]); n <= Number(m[2]); n++) out.add(n)
  for (const m of list.matchAll(/\d+/g)) out.add(Number(m[0]))
  return [...out]
}

/**
 * The Plan's numbered questions for helpers (agents/01-plan.md › *Questions for helpers*) ask how the
 * code works today, and each is answered by a finding of a helper's report (`**Answers:** 1, 2`) or
 * listed under its *Open questions* (`Question 3:`); each report has its three sections, and every
 * report the Plan's *Findings* link to exists. A Plan with no questions for helpers read the code
 * itself: nothing to answer.
 */
export function questionsAnsweredProblems(
  planAgents: string,
  reports: Record<string, string>,
): string[] {
  const numbers = [
    ...(sectionOf(planAgents, "Questions for helpers") ?? "").matchAll(/^\s*(\d+)\.\s/gm),
  ].map((m) => Number(m[1]))
  const answered = new Set<number>()
  for (const report of Object.values(reports)) {
    for (const m of (sectionOf(report, "Findings") ?? "").matchAll(
      /^\*\*Answers:\*\*[ \t]*([^\n]+)$/gm,
    ))
      for (const n of numbersIn(m[1] ?? "")) answered.add(n)
    for (const m of (sectionOf(report, "Open questions") ?? "").matchAll(/Question (\d+):/g))
      answered.add(Number(m[1]))
  }
  const problems = numbers
    .filter((n) => !answered.has(n))
    .map((n) => `question ${n} has no finding`)
  if (
    /\b(?:should we|we should|I recommend|I propose|let's)\b/i.test(
      sectionOf(planAgents, "Questions for helpers") ?? "",
    )
  )
    problems.push("Questions for helpers ask what should change, not how the code works today")
  for (const [name, report] of Object.entries(reports))
    for (const heading of ["Findings", "Code references", "Open questions"])
      if (sectionOf(report, heading) === null) problems.push(`research/${name} has no ${heading}`)
  for (const m of (sectionOf(planAgents, "Findings") ?? "").matchAll(/research\/([\w.-]+\.md)/g))
    if (reports[m[1] as string] === undefined)
      problems.push(`Findings links research/${m[1]}, which is not there`)
  return [...new Set(problems)]
}

/**
 * The build's cards (agents/02-implement.md › *Task cards*): each `### Slice N:` has its boxes and a
 * Validation line; each `#### T1` card has Objective, Files, Test first (or Trivial, Qualification)
 * and a Done when that ends in `verify: \`cmd\``; every box has its card and every card its box.
 */
export function cardProblems(implementAgents: string): string[] {
  const text = sectionOf(implementAgents, "Task cards")
  if (text === null) return ["no Task cards section"]
  const blocks = text.split(/^(?=#{3,4} )/m).filter((part) => /^#{3,4} /.test(part))
  const slices = blocks.filter((part) => /^### Slice \d+:/.test(part))
  const cards = blocks.filter((part) => /^#### T\d+\b/.test(part))
  if (slices.length === 0) return ["no slices"]
  if (cards.length === 0) return ["no task cards"]
  const problems: string[] = []
  const boxes = new Set<string>()
  for (const slice of slices) {
    const title = (slice.split("\n")[0] ?? "").replace(/^###\s*/, "")
    for (const m of slice.matchAll(/^\s*- \[[ xX]\] (T\d+)\b/gm)) boxes.add(m[1] as string)
    if (!/\*\*Validation:\*\*[ \t]*\S/.test(slice)) problems.push(`${title}: no Validation`)
  }
  const ids = new Set<string>()
  for (const body of cards) {
    const id = /^#### (T\d+)/.exec(body)?.[1] as string
    ids.add(id)
    if (!/\*\*Objective:\*\*[ \t]*\S/.test(body)) problems.push(`${id}: no Objective`)
    if (!/\*\*Files:\*\*[ \t]*`[^`]+`/.test(body)) problems.push(`${id}: no Files in backticks`)
    if (!/\*\*(?:Test first|Trivial|Qualification):\*\*[ \t]*\S/.test(body))
      problems.push(`${id}: no Test first`)
    const done = body.split(/\*\*Done when:\*\*/)[1]
    if (done === undefined) {
      problems.push(`${id}: no Done when`)
      continue
    }
    // The Done when lines end at the card's next field.
    const own = done.split(/^- \*\*[^*\n]+:\*\*/m)[0] ?? ""
    const bullets = own.split("\n").filter((line) => /^\s*[-*]\s/.test(line))
    if (!/verify:\s*`[^`]+`/.test(bullets.at(-1) ?? ""))
      problems.push(`${id}: Done when does not end in verify: \`command\``)
  }
  for (const box of boxes) if (!ids.has(box)) problems.push(`box ${box} has no card`)
  for (const id of ids) if (!boxes.has(id)) problems.push(`card ${id} has no box in a slice`)
  return problems
}

/** The Done means points of `01-plan.md` (`### 1. …`), each with the step ids written under it and those it names with `also`. */
export function donePoints(plan: string): { n: number; steps: string[]; also: string[] }[] {
  const done = sectionOf(plan, "Done means") ?? ""
  return done
    .split(/^(?=### \d+\.)/m)
    .filter((part) => /^### \d+\./.test(part))
    .map((part) => ({
      n: Number(/^### (\d+)\./.exec(part)?.[1]),
      steps: [...part.matchAll(/^\|\s*(A\d+)\s*\|/gm)].map((m) => m[1] as string),
      also: [...part.matchAll(/\balso (A\d+)\b/g)].map((m) => m[1] as string),
    }))
}

/** Every Done means point of the Plan has a step of its own, or names a written one with `also A<n>`. */
export function doneMeansStepProblems(plan: string): string[] {
  const points = donePoints(plan)
  if (points.length === 0) return ["Done means has no `### 1.` point"]
  const written = new Set(points.flatMap((point) => point.steps))
  const problems: string[] = []
  for (const point of points) {
    for (const id of point.also.filter((id) => !written.has(id)))
      problems.push(`Done means ${point.n} says also ${id}, but no step ${id} is written`)
    if (point.steps.length === 0 && !point.also.some((id) => written.has(id)))
      problems.push(`Done means ${point.n} has no step`)
  }
  return problems
}

/** Every step of the Plan's Done means has a Proof order line (`A1 · after slice 2`) naming a slice of the cards. */
export function proofOrderProblems(plan: string, implementAgents: string): string[] {
  const steps = [...new Set(donePoints(plan).flatMap((point) => point.steps))]
  const order = sectionOf(implementAgents, "Proof order")
  if (order === null) return steps.length === 0 ? [] : ["no Proof order section"]
  const slices = new Set(
    [...(sectionOf(implementAgents, "Task cards") ?? "").matchAll(/^### Slice (\d+):/gm)].map((m) =>
      Number(m[1]),
    ),
  )
  const problems: string[] = []
  for (const id of steps) {
    const line = new RegExp(`^\\s*[-*]?\\s*${id}\\s*·\\s*after slice (\\d+)\\b`, "m").exec(order)
    if (line === null) problems.push(`step ${id} has no Proof order line`)
    else if (!slices.has(Number(line[1])))
      problems.push(`step ${id} runs after slice ${line[1]}, which the cards do not have`)
  }
  return problems
}

/**
 * The body as exported, whatever line the pull request's opening put on it: `Reviewed in
 * QualityLayer: <share link>` after the title, and the blank line that goes with it.
 */
export function withoutBodyLinks(body: string): string {
  const lines = body.split("\n")
  const at = lines.findIndex((line) => /^Reviewed in QualityLayer: \S+$/.test(line))
  if (at < 0) return body
  if (lines[at - 1] === "") lines.splice(at - 1, 2)
  else lines.splice(at, lines[at + 1] === "" ? 2 : 1)
  return lines.join("\n")
}

/** A pull request description a reviewer reads in one sitting. */
const MAX_BODY = 12000

/** What only means something in QualityLayer and never goes to a reader on GitHub. */
const PRIVATE_IN_BODY = /<!--|\]\((?!https?:|mailto:|#)|`(?:evidence|records)\//m

/** A drawn result can use any headings. Compare its lead with the actual exported body. */
export function pullRequestBodyProblems(page: string | null, body: string | null): string[] {
  if (body === null) return ["records/pull-request-body.md is missing"]
  const problems: string[] = []
  const text = withoutBodyLinks(body).trim()
  const lead = page ? pageLead(page) : ""
  const words = (s: string) =>
    s
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*_`\\]/g, "")
      .replace(/\s+/g, " ")
      .trim()
  if (!text || (lead && !words(text).includes(words(lead))))
    problems.push("records/pull-request-body.md does not include the result page's lead")
  const leaked = PRIVATE_IN_BODY.exec(body)?.[0]
  if (leaked !== undefined)
    problems.push(`records/pull-request-body.md holds a line only QualityLayer can read: ${leaked}`)
  if (body.length > MAX_BODY)
    problems.push(`the pull request body has ${body.length} characters, at most ${MAX_BODY}`)
  return problems
}

/** The kept task's folder: the one `docs/plans/*` holding a `01-plan.md`. */
function taskFolder(cwd: string): string {
  const plans = join(cwd, "docs/plans")
  const found = existsSync(plans)
    ? readdirSync(plans).filter((name) => existsSync(join(plans, name, "01-plan.md")))
    : []
  if (found.length !== 1)
    throw new Error(`${found.length} task folders under docs/plans, expected 1`)
  return join(plans, found[0] as string)
}

const read = (path: string): string | null => (existsSync(path) ? readFileSync(path, "utf8") : null)

/** The research helpers' reports of a task folder, by file name. */
function reportsIn(dir: string): Record<string, string> {
  const folder = join(dir, "research")
  if (!existsSync(folder)) return {}
  return Object.fromEntries(
    readdirSync(folder)
      .filter((name) => name.endsWith(".md"))
      .map((name) => [name, readFileSync(join(folder, name), "utf8")]),
  )
}

/** The named check over the kept task in `cwd`, as its problems (empty when it passes). */
export function runCheck(name: string, cwd: string): string[] {
  const dir = taskFolder(cwd)
  const doc = (file: string): string => {
    const text = read(join(dir, file))
    if (text === null) throw new Error(`${file} is missing`)
    return text
  }
  switch (name) {
    case "research-answered":
      return questionsAnsweredProblems(doc("agents/01-plan.md"), reportsIn(dir))
    case "done-means-steps":
      return doneMeansStepProblems(doc("01-plan.md"))
    case "task-cards":
      return cardProblems(doc("agents/02-implement.md"))
    case "proof-order":
      return proofOrderProblems(doc("01-plan.md"), doc("agents/02-implement.md"))
    case "verify-pr-body":
      return pullRequestBodyProblems(
        read(join(dir, "artifacts/page-verify.html")) ??
          read(join(dir, "artifacts/page-verify/index.html")),
        read(join(dir, "records/pull-request-body.md")),
      )
    default:
      throw new Error(`unknown check ${name}`)
  }
}

if (import.meta.main) {
  const name = process.argv[2] ?? ""
  try {
    const problems = runCheck(name, process.cwd())
    console.log(problems.length === 0 ? `ok: ${name}` : problems.join("; "))
  } catch (error) {
    console.log(`${name}: ${(error as Error).message}`)
  }
}
