// A reviewer's answer, written once in plain text: a line per point, then the bugs. It is read as it
// comes, in lists, tables or headings. A point it does not rule on is not looked at. An answer that
// says neither which bugs it found nor that it found none counts for nothing and is kept to be read.

import type { VerdictEntry, VerdictWord } from "../verdicts.ts"

export type Answer = {
  points: { n: number; verdict: Extract<VerdictWord, "pass" | "fail" | "user">; text: string }[]
  /** What has to change, a severity first where it gave one. */
  bugs: string[]
  notes: string[]
  /** It says whether it found something: only then does the rest count. */
  readable: boolean
}

type Kind = "points" | "bugs" | "notes"

const NOT_SEEN =
  "not (?:looked at|checked|verified|tested|reached|run)|unchecked|unverified|could ?n[o']t|cannot|missing|skipped"
const FAILS = "fail(?:s|ed)?|not (?:met|passed|done)|broken"
const PASSES = "pass(?:es|ed)?|met|ok(?:ay)?"
const PERSONS = "person|user"
const WORD = `(${NOT_SEEN}|${FAILS}|${PASSES}|${PERSONS})`
const GAP = "[\\s:;.,|()\\[\\]–—-]*"
const NUMBER = "(?:(?:done(?: means)?|point|punkt)\\s*)?#?(\\d{1,3})"

/** `2 pass: …`, `2. fail — …`, `Point 2: passed`. */
const NUMBER_FIRST = new RegExp(`^${NUMBER}${GAP}${WORD}\\b${GAP}(.*)$`, "i")
/** `PASS 2: …`; a number that goes on in words (`fail 3 of the tests`) is none. */
const WORD_FIRST = new RegExp(`^${WORD}${GAP}${NUMBER}\\s*(?:[:;.,|)\\]–—-]${GAP}(.*))?$`, "i")
/** `2. <the point's words> — pass: …` */
const WORD_LAST = new RegExp(
  `^${NUMBER}[.):]*\\s+.*?(?:[:|(\\[]|\\s[–—-])\\s*(pass(?:es|ed)?|fail(?:s|ed)?)\\b${GAP}(.*)$`,
  "i",
)

const NONE =
  /^(?:none|nothing|no|keine?)\b(?:\s+(?:other|more|new|further|open|blocking))?(?:\s+(?:bugs?|problems?|findings?|issues?|has to change|to fix|needs? (?:a )?fix(?:ing)?|found|fehler))*\s*(?:found|were found)?\s*[.!]?$/i
const HEADING: [Kind, RegExp][] = [
  [
    "bugs",
    /^(?:(?:the )?(?:bugs?|problems?|findings?|issues?)(?: (?:i )?found)?|(?:what )?(?:has|have) to (?:change|be fixed)|must fix)\s*(?:\(\d+\))?\s*(?::\s*(.*))?$/i,
  ],
  ["notes", /^(?:notes?|remarks?|observations?|also)\s*(?::\s*(.*))?$/i],
  ["points", /^(?:the )?(?:points|done means|agreement)\s*(?::\s*(.*))?$/i],
]
const BUG = /^(?:bug|problem|finding|issue|fail(?:ed|s)?)\b\s*#?\d*\s*[:.–—-]?\s*(.+)$/i
const RATED = /^\W*(?:critical|high|medium|low)\b\W*\S/i
const NOTE = /^notes?\b\s*#?\d*\s*[:.–—-]?\s*(.+)$/i
const CLEAN = /^(?:(?:overall|result|review|verdict|security)\s*[:–—-]\s*)?pass(?:ed)?\b/i

/** A line without its list mark, table bars and emphasis. */
const plain = (line: string): string =>
  line
    .replace(/^\s*(?:[>*•+-]\s+|#{1,6}\s+)+/, "")
    .replace(/^\s*\|\s*|\s*\|\s*$/g, "")
    .replace(/\s+\|\s+/g, " — ")
    .replace(/\*\*|__/g, "")
    .replace(/^\[([A-Za-z ]+)\]\s*/, "$1 ")
    .replace(/[✓✔✅]\uFE0F?/gu, "pass ")
    .replace(/[✗✘❌]\uFE0F?/gu, "fail ")
    .trim()

const starts = (word: string, forms: string) => new RegExp(`^(?:${forms})$`, "i").test(word)

type Ruled = { n: number; verdict: "pass" | "fail" | "user" | null; text: string }

/** What a line says of a point; null when it is about none of them. */
function ruling(line: string, known: ReadonlySet<number>): Ruled | null {
  const first = NUMBER_FIRST.exec(line)
  const found =
    first ??
    [WORD_FIRST.exec(line)].flatMap((m) => (m ? [[m[0], m[2], m[1], m[3]]] : []))[0] ??
    WORD_LAST.exec(line)
  if (!found) return null
  const [, number = "", word = "", rest = ""] = found
  const n = Number(number)
  if (!known.has(n)) return null
  const verdict = starts(word, NOT_SEEN)
    ? null
    : starts(word, FAILS)
      ? "fail"
      : starts(word, PASSES)
        ? "pass"
        : "user"
  return { n, verdict, text: rest.trim() }
}

const join = (texts: readonly string[]): string => texts.join(" ").replace(/\s+/g, " ").trim()

export function readAnswer(text: string, numbers: readonly number[]): Answer {
  const known = new Set(numbers)
  const ruled: { by: Ruled; more: string[] }[] = []
  const bugs: string[][] = []
  const notes: string[][] = []
  let clean = false
  let section: Kind | null = null
  /** What the next plain line goes on with. */
  let open: string[] | null = null
  const add = (to: string[][], words: string) => {
    open = [words]
    to.push(open)
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = plain(raw)
    if (line === "" || /^(?:[-|:\s—]+|point — .*)$/i.test(line) || /^(?:```|~~~)/.test(line))
      continue
    const heading = HEADING.flatMap(([kind, form]) => {
      const found = form.exec(line)
      return found ? [{ kind, rest: found[1]?.trim() ?? "" }] : []
    })[0]
    if (heading !== undefined) {
      section = heading.kind
      open = null
      if (heading.rest === "") continue
      if (heading.kind !== "bugs") add(notes, heading.rest)
      else if (NONE.test(heading.rest)) {
        clean = true
        section = null
      } else add(bugs, heading.rest)
      continue
    }
    if (NONE.test(line)) {
      if (section !== "notes") clean = true
      section = null
      open = null
      continue
    }
    if (/^\s*#{1,6}\s/.test(raw) && ruling(line, known) === null) {
      section = null
      open = null
      continue
    }
    const listed = /^\s{0,1}(?:[*•+-]|\d+[.):])\s/.test(raw)
    if (section === "bugs" && (listed || open === null)) {
      add(bugs, (BUG.exec(line)?.[1] ?? line).replace(/^\d+[.)]\s*/, ""))
      continue
    }
    const point = section === "bugs" ? null : ruling(line, known)
    if (point !== null) {
      open = []
      ruled.push({ by: point, more: open })
      continue
    }
    const note = NOTE.exec(line)?.[1]
    const bug = BUG.exec(line)?.[1] ?? (RATED.test(line) ? line : undefined)
    if (note !== undefined) add(notes, note)
    else if (bug !== undefined && section !== "notes") add(bugs, bug)
    else if (section !== "notes" && CLEAN.test(line)) {
      clean = true
      add(notes, line)
    } else if (open !== null && !listed) (open as string[]).push(line)
    else add(notes, line)
  }
  const said = ruled.map(({ by, more }) => ({ ...by, text: join([by.text, ...more]) }))
  const points = numbers.flatMap((n) => {
    const own = said.filter((each) => each.n === n && each.verdict !== null)
    // Said twice, the worse word counts.
    const last = own.findLast(({ verdict }) => verdict === "fail") ?? own.at(-1)
    return last === undefined ? [] : [{ n, verdict: last.verdict ?? "fail", text: last.text }]
  })
  const unseen = said
    .filter(({ n, verdict }) => verdict === null && !points.some((point) => point.n === n))
    .map(({ n, text: why }) => `Point ${n} was not looked at${why === "" ? "" : `: ${why}`}`)
  return {
    points,
    bugs: bugs.map(join).filter(Boolean),
    notes: [...unseen, ...notes.map(join)].filter(Boolean),
    readable: clean || bugs.length > 0,
  }
}

/** The answer as the lines the pages, the pull request and `done` read. */
export function entriesOf(answer: Answer, at: number): VerdictEntry[] {
  const line = (item: string, verdict: VerdictWord, text: string) => ({ at, item, verdict, text })
  return [
    ...answer.points.map(({ n, verdict, text }) => line(`done:${n}`, verdict, text)),
    ...answer.bugs.map((text) => line("review", "fail", text)),
    ...answer.notes.map((text) => line("review", "note", text)),
    ...(answer.readable && answer.bugs.length === 0
      ? [line("review", "pass", "No bug found.")]
      : []),
  ]
}
