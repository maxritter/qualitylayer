// Until version 17: the rounds a task of 16.0 has in the Markdown of its reviewers. Its types stay: later
// rounds are read into them from the reviewers' own lines (core/done/rounds.ts).

import { addStepLine, mergeParts, stepOf } from "./build-log-parts.ts"
import { proseLines, sectionRanges } from "./rules/types.ts"
import { OPTIONAL_SLOT_LINE } from "./section-text.ts"

export type Verdict = {
  /**
   * NOTE: a finding that does not fail the build; it reaches the user at the final approval.
   * USER: a point only the person can confirm; it never fails a round and reaches Review as a Confirm item.
   */
  verdict: "PASS" | "FAIL" | "MISSING" | "NOTE" | "USER"
  /** check | dod | scenario | acceptance | review */
  kind: string
  /** T3, 2, A1 … ("" for kinds without a subject) */
  subject: string
  text: string
  line: number
}

export type Iteration = {
  n: number
  /** With parts: fail when any part fails, pass when every part passes, null while one has no result. */
  result: "pass" | "fail" | null
  /** Who ruled: a fresh helper, or the build session when the agent has none. */
  judge: string | null
  assignment?: string
  revision?: string
  verdicts: Verdict[]
  /** The pictures of the whole change the judge saved, each with its caption. */
  pictures: RunPicture[]
  /** Steps to try the whole change end to end; a passing round holds them. */
  tryIt: RunStep[]
  /** The line of the iteration's heading; of its first part when several judges recorded one. */
  line: number
  /** The parts of an iteration several judges recorded side by side, one per `### Iteration N · share K`. */
  parts?: IterationPart[]
}

/** What one judge recorded of an iteration judged in shares; its verdicts are merged into the iteration. */
export type IterationPart = {
  share: number
  result: "pass" | "fail" | null
  judge: string | null
  assignment?: string
  revision?: string
  line: number
}

/** One step of a run's `**Try it:**` list: a line to read, and a command to copy when the line ends in one. */
export type RunStep = { text: string; command: string | null }

/** One captured file the run shows a person, with its one-line caption. */
export type RunPicture = { file: string; caption: string }

const ITERATION = /^### Iteration (\d+)(?:\s*[·-]\s*share (\d+))?\s*$/i
const VERDICT =
  /^[-*] \[(PASS|FAIL|MISSING|NOTE|USER)\]\s+([a-z-]+)(?:\s+([A-Za-z0-9_-]+))?\s*:\s*((?:\S.*)?)$/
const RESULT = /^\*\*Result:\*\*\s*(pass|fail)\b/i
const JUDGE = /^\*\*Judge:\*\*\s*(\S.*)$/i
const PICTURE = /^[-*]\s+`(evidence\/[^`\s]+)`\s*[—–-]\s*(\S.*)$/

/** `- [MISSING] scenario 3 App view: …`: a numbered subject with words before the colon. */
function wordyVerdict(line: string): string[] | null {
  const prefix = /^[-*] \[(PASS|FAIL|MISSING|NOTE|USER)\]\s+([a-z-]+)\s+(\d+|[Tt]\d+)(\s+)/.exec(
    line,
  )
  if (prefix === null) return null
  const rest = line.slice(prefix[0].length)
  const colon = rest.indexOf(":")
  if (colon < 0 || (colon === 0 && (prefix[4]?.length ?? 0) < 2)) return null
  const tail = /^\s*((?:\S.*)?)$/.exec(rest.slice(colon + 1))
  return tail === null
    ? null
    : [line, prefix[1] ?? "", prefix[2] ?? "", prefix[3] ?? "", rest.slice(0, colon), tail[1] ?? ""]
}

type Block = {
  result: "pass" | "fail" | null
  revision?: string
  verdicts: Verdict[]
}

function parseSharedBlockLine<T extends Block>(block: T, line: string, lineNo: number): boolean {
  const revision = line.match(/^\*\*Revision:\*\*\s*(\S+)\s*$/)
  if (revision) {
    block.revision = revision[1]
    return true
  }
  const verdict = line.match(VERDICT)
  if (verdict !== null) {
    block.verdicts.push({
      verdict: verdict[1] as Verdict["verdict"],
      kind: verdict[2] ?? "",
      subject: verdict[3] ?? "",
      text: (verdict[4] ?? "").trim(),
      line: lineNo,
    })
    return true
  }
  const wordy = wordyVerdict(line)
  if (wordy !== null) {
    block.verdicts.push({
      verdict: wordy[1] as Verdict["verdict"],
      kind: wordy[2] ?? "",
      subject: wordy[3] ?? "",
      text: `${(wordy[4] ?? "").trimEnd()}: ${(wordy[5] ?? "").trimStart()}`.trim(),
      line: lineNo,
    })
    return true
  }
  const result = line.match(RESULT)
  if (result !== null) {
    block.result = (result[1] ?? "").toLowerCase() as "pass" | "fail"
    return true
  }
  return false
}

/**
 * The `### ` blocks of one `## section`, each opened by a heading `open`
 * recognises; the lines every block shares (verdicts, Revision, Result) are
 * read here, the rest by `other`.
 */
function readBlocks<T extends Block>(
  markdown: string,
  section: string,
  open: (line: string, lineNo: number) => T | null,
  other: (block: T, line: string) => void,
): T[] {
  const blocks: T[] = []
  const range = sectionRanges(markdown).find((r) => r.heading === section)
  if (range === undefined) return blocks
  let block: T | null = null
  for (const { text, line: lineNo } of proseLines(markdown)) {
    if (lineNo <= range.start || lineNo >= range.end) continue
    const line = text.trimEnd()
    if (OPTIONAL_SLOT_LINE.test(line)) continue
    const opened = open(line, lineNo)
    if (opened !== null) {
      block = opened
      blocks.push(block)
      continue
    }
    if (/^### /.test(line)) block = null
    if (block !== null && !parseSharedBlockLine(block, line, lineNo)) other(block, line)
  }
  return blocks
}

type IterationLineState = { listing: boolean; raw: string[] }

function parseIterationBodyLine(
  iteration: Iteration & { share?: number },
  line: string,
  state: IterationLineState,
): void {
  const assignment = line.match(/^\*\*Assignment:\*\*\s*(\S+)\s*$/)
  if (assignment) {
    iteration.assignment = assignment[1]
    return
  }
  const judge = line.match(JUDGE)
  if (judge !== null) {
    iteration.judge = (judge[1] ?? "").trim()
    return
  }
  if (/^\*\*Try it:\*\*/i.test(line)) {
    state.listing = true
    return
  }
  if (/^\*\*[^*]+:\*\*/.test(line)) {
    state.listing = false
    return
  }
  const picture = line.match(PICTURE)
  if (picture !== null) {
    iteration.pictures.push({ file: picture[1] ?? "", caption: (picture[2] ?? "").trim() })
  } else if (state.listing) {
    addStepLine(state.raw, line.trim())
    iteration.tryIt = state.raw.map(stepOf)
  }
}

/**
 * The iterations recorded under `## Verification` in any document, by their number: a block written
 * out of place never hides a later round. Two blocks of one number keep the order they are written in.
 */
export function parseIterations(markdown: string): Iteration[] {
  const state: IterationLineState = { listing: false, raw: [] }
  const blocks = readBlocks<Iteration & { share?: number }>(
    markdown,
    "Verification",
    (line, lineNo) => {
      const iter = line.match(ITERATION)
      if (iter === null) return null
      state.listing = false
      state.raw = []
      return {
        n: Number(iter[1]),
        ...(iter[2] !== undefined ? { share: Number(iter[2]) } : {}),
        result: null,
        judge: null,
        verdicts: [],
        pictures: [],
        tryIt: [],
        line: lineNo,
      }
    },
    (iteration, line) => parseIterationBodyLine(iteration, line, state),
  )
  return mergeParts(blocks).sort((a, b) => a.n - b.n)
}
