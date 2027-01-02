// The slices of a build: the plain checklist the agent keeps in 02-implement.md, a heading with checkbox
// tasks below it. QualityLayer only reads it, for the page of the build: no form is required, and nothing
// depends on a tick. Pure, so the server, the demo and the App read it the same way.

import { fencedLines } from "./fence-scanner.ts"

export type SliceTask = { title: string; done: boolean }
/** `title` is empty for tasks that stand under no heading. */
export type Slice = {
  n: number
  title: string
  tasks: SliceTask[]
  /** What it took, where QualityLayer noted it (done/slice-log.ts): the changed files, and how long. */
  files?: string[]
  ms?: number
}

type Counted = { text: string; state: "done" | "now" | "next" }

/** The one list every count of a build is of: its slices, or the tasks of a build that is one slice. */
export function countedSlices(slices: readonly Slice[]): Counted[] {
  const [only, ...others] = slices
  const rows =
    only !== undefined && others.length === 0
      ? only.tasks
      : slices.map(({ title, tasks }) => ({ title, done: tasks.every(({ done }) => done) }))
  const now = rows.findIndex(({ done }) => !done)
  return rows.map(({ title, done }, at) => ({
    text: title,
    state: done ? "done" : at === now ? "now" : "next",
  }))
}

/** What a page can still show; the rest of an absurd file is left out. */
const MOST = { text: 400_000, slices: 60, tasks: 100, title: 300 }

const HEADING = /^ {0,3}#{1,6}[ \t]+(\S.*)$/
const TASK = /^([ \t]*)(?:[-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\][ \t]+(\S.*)$/
/** `1. Title`, `Slice 1: Title`; a bare number (`3 small fixes`) belongs to the title. */
const NUMBERED = /^(?:(slice|step) )?(\d{1,3})( ?[.):·–—-])? (\S.*)$/i
/** Until version 17: 16.0 named each task, `T1 Title`. */
const TASK_NAME = /^T\d{1,3} (?=\S)/

const words = (text: string): string => {
  const line = text
    .slice(0, 4 * MOST.title)
    .replace(/\s+/g, " ")
    .trim()
  return line.length > MOST.title ? `${line.slice(0, MOST.title - 1)}…` : line
}

const widthOf = (indent: string): number => indent.replaceAll("\t", "    ").length

function named(heading: string): { n: number | null; title: string } {
  const title = words(heading).replace(/ #+$/, "")
  const [, word, n, mark, rest] = NUMBERED.exec(title) ?? []
  if (rest === undefined || (word === undefined && mark === undefined)) return { n: null, title }
  return { n: Number(n), title: rest }
}

/** The line QualityLayer's own part of the file starts with. */
export const OWN_PART = "<!-- QualityLayer writes this part from its records. -->"
/** Its headings; under them stand plain bullets only. */
export const OWN_HEADINGS = { said: "What was done", files: "Changed files" } as const

const OWN_LINES: ReadonlySet<string> = new Set([
  "",
  ...Object.values(OWN_HEADINGS).map((heading) => `## ${heading}`),
])
const isOwn = (line: string): boolean =>
  OWN_LINES.has(line.trim()) || (line.startsWith("- ") && !TASK.test(line))

/** The file without QualityLayer's part, wherever the agent wrote around it. */
export function agentsPart(text: string): string {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((line) => line.trim() === OWN_PART)
  if (start === -1) return text
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => !isOwn(line))
  return [...lines.slice(0, start), ...(end === -1 ? [] : rest.slice(end))].join("\n")
}

/** The lines outside code fences, each as a heading or a task; everything else is the agent's prose. */
function* itemsOf(body: string) {
  const fenced = fencedLines(body)
  for (const [at, line] of body.split(/\r?\n/).entries()) {
    if (fenced.has(at + 1)) continue
    const heading = HEADING.exec(line)?.[1]
    if (heading !== undefined) yield { heading }
    const [, indent = "", mark, task] = TASK.exec(line) ?? []
    if (task !== undefined) yield { task, done: mark !== " ", indent: widthOf(indent) }
  }
}

/** Every heading with checkbox items below it, in order; an item nested in another is its detail. */
export function slicesOf(text: string): Slice[] {
  const slices: Slice[] = []
  let heading = ""
  let open: { tasks: SliceTask[]; indent: number } | null = null
  for (const item of itemsOf(agentsPart(text.slice(0, MOST.text)))) {
    if (item.heading !== undefined) {
      heading = item.heading
      open = null
      continue
    }
    if (open === null) {
      if (slices.length === MOST.slices) break
      const { n, title } = named(heading)
      open = { tasks: [], indent: item.indent }
      slices.push({ n: n ?? slices.length + 1, title, tasks: open.tasks })
    }
    if (item.indent <= open.indent + 1 && open.tasks.length < MOST.tasks)
      open.tasks.push({ title: words(item.task).replace(TASK_NAME, ""), done: item.done })
  }
  return slices
}
