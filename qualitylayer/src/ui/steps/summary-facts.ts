// What the Implement and Verify pages read out of the summary QualityLayer writes (the grammar of
// `summaryText`, core/pages/lanes.ts): the first line is the counts joined by ` · `, the second the
// state in one sentence. The gist draws the counts as its fact row; the build's start and elapsed
// time are in the state sentence. Pure, so a test reads it as it is.

import { isLineText, skipWhitespace } from "../../core/text-boundaries.ts"

function isPunctuationEndValid(summary: string, mark: string, after: number): boolean {
  if (mark === ".") {
    const rest = skipWhitespace(summary, after)
    return rest === summary.length || !isLineText(summary.slice(after, rest))
  }
  return mark === "," && /\s/.test(summary.charAt(after))
}

function whitespaceEnd(
  summary: string,
  mark: string,
  end: number,
  after: number,
): { end: number; valid: boolean } | null {
  if (after === summary.length || !isLineText(mark)) return { end, valid: true }
  const atMiddleDot = summary.charAt(after) === "·" && /\s/.test(summary.charAt(after + 1))
  return atMiddleDot ? { end: after - 1, valid: true } : null
}

/** The timestamp suffix may include a time zone, but ends at the first valid delimiter. */
function startedEnd(summary: string, from: number): { end: number; valid: boolean } {
  const boundaries = /[,·.]|\s+/g
  boundaries.lastIndex = from
  for (let match = boundaries.exec(summary); match !== null; match = boundaries.exec(summary)) {
    const end = match.index
    const after = boundaries.lastIndex
    const mark = match[0]
    if (/^[,·.]$/.test(mark)) return { end, valid: isPunctuationEndValid(summary, mark, after) }
    const ws = whitespaceEnd(summary, mark, end, after)
    if (ws !== null) return ws
  }
  return { end: summary.length, valid: true }
}

function startedOf(summary: string): string | undefined {
  let rejectedThrough = 0
  for (const date of summary.matchAll(/\bstarted (\d{1,2}\.? \S+ \d{1,2}:\d{2})/gi)) {
    const from = date.index + date[0].length
    // Any timestamp ending before the same invalid delimiter would fail for the same reason.
    if (from < rejectedThrough) continue
    const { end, valid } = startedEnd(summary, from)
    if (valid) return (date[1] ?? "") + summary.slice(from, end)
    rejectedThrough = end + 1
  }
  return undefined
}

/** When the build started and how long it has run, from the state sentence; null when it names none. */
export function buildTiming(
  summary: string,
): { started: string; elapsed?: string; built?: string } | null {
  // A finished build: `Built 7 Nov, 09:22 to 09:28 · 6 min.`
  const built = /\bBuilt (\d{1,2}\.? \S+?,? \d{1,2}:\d{2}) to (\d{1,2}:\d{2}) · ([^.]+)\./.exec(
    summary,
  )
  if (built !== null)
    return {
      started: built[1] ?? "",
      built: `built ${built[1]} to ${built[2]}`,
      elapsed: built[3] ?? "",
    }
  // The time as `when()` writes it (`8 Oct, 09:12`), up to the elapsed time, a dot or the end.
  const started = startedOf(summary)
  if (started === undefined) return null
  const elapsed = /((?<!\d)\d+(?: h(?: \d+ min)?| min)|under a minute) so far/i.exec(summary)?.[1]
  return { started, ...(elapsed !== undefined ? { elapsed: `${elapsed} so far` } : {}) }
}
