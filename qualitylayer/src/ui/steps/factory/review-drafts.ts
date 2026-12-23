// The comments a pull request review drafted, read from what its last stage wrote: one per heading
// (or bold lead) that names a file and line, and the parts without a place, such as the summary.

import { trimEndCharacters } from "../../../core/text-boundaries.ts"

export type DraftPlace = { file: string; line: number; end: number }
export type Draft = {
  place: DraftPlace | null
  /** The heading without its place: `blocks the merge`, or `Summary comment`. */
  title: string
  body: string
}

/** `src/cli.ts:19`, `src/cli.ts:19-24`, with or without backticks. */
const PLACE = /(?:`([^`:]+)|(?<![^\s`*:])([^\s`*:]+)):L?(\d+)(?:(?::\d+)?\s?[-–]\s?L?(\d+))?`?/g
/** A file named without backticks has a folder or an ending: `10:30` is no place. */
const FILE = /[./]./
const HEADING = /^#{1,6}\s+(\S.*)$/
const LEAD = /^(?:[-*]\s+|\d+[.)]\s+)?(?=(?:\*\*)?`?[^\s`*:]+:L?\d)/
const FENCE = /^\s*(?:```|~~~)/

function placeIn(text: string): { place: DraftPlace; rest: string } | null {
  const match = [...text.matchAll(PLACE)].find((m) => m[1] || FILE.test(m[2] ?? ""))
  const file = match?.[1] ?? match?.[2]
  if (!match || !file) return null
  const line = Number(match[3])
  const rest = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`
  return { place: { file, line, end: Math.max(line, Number(match[4] ?? line)) }, rest }
}

/** What stays of a heading once its place is a link: no numbering, bold marks or separators. */
const bare = (text: string) =>
  trimEndCharacters(text.replaceAll("**", "").replace(/^[\s\d.)·—–:-]+/, ""), " \t·—–:-").trim()

type Opener = (line: string) => { place: DraftPlace | null; title: string; first: string } | null

const byHeading: Opener = (line) => {
  const text = HEADING.exec(line)?.[1]
  if (text === undefined) return null
  const head = trimEndCharacters(text.trimEnd(), "#").trimEnd() || text
  const found = placeIn(head)
  return { place: found?.place ?? null, title: bare(found?.rest ?? head), first: "" }
}

const byLead: Opener = (line) => {
  const heading = byHeading(line)
  if (heading) return heading
  const found = LEAD.test(line) ? placeIn(line.replace(LEAD, "")) : null
  return found && { place: found.place, title: "", first: bare(found.rest) }
}

function split(markdown: string, open: Opener): Draft[] {
  const drafts: { place: DraftPlace | null; title: string; lines: string[] }[] = []
  let current = { place: null as DraftPlace | null, title: "", lines: [] as string[] }
  let fenced = false
  drafts.push(current)
  for (const line of markdown.split(/\r?\n/)) {
    if (FENCE.test(line)) fenced = !fenced
    const next = fenced ? null : open(line)
    if (next === null) {
      current.lines.push(line)
      continue
    }
    current = { place: next.place, title: next.title, lines: next.first ? [next.first] : [] }
    drafts.push(current)
  }
  return drafts
    .map(({ place, title, lines }) => ({ place, title, body: lines.join("\n").trim() }))
    .filter((draft) => draft.body !== "")
}

/** The drafts in the order written; null when nothing names its place, so the text stands as it is. */
export function parseDrafts(markdown: string): Draft[] | null {
  for (const open of [byHeading, byLead]) {
    const drafts = split(markdown, open)
    if (drafts.some((draft) => draft.place !== null)) return drafts
  }
  return null
}

export const placeWords = ({ file, line, end }: DraftPlace): string =>
  end > line ? `${file}:${line}-${end}` : `${file}:${line}`

/** The page of a pull request that shows its changed files, where a comment goes on its line. */
export function changedFilesUrl(url: string | undefined): string | null {
  const page = /^https:\/\/[^\s?#]+\/(?:pull\/\d+|-\/merge_requests\/\d+)/.exec(url ?? "")?.[0]
  if (!page) return null
  return page.includes("/merge_requests/") ? `${page}/diffs` : `${page}/files`
}
