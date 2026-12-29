// Which tests a project check's output says failed. "Red on the base" means every test that fails
// now also failed in the base run of the same command, matched by name, so one old failing test can
// never excuse a test the task broke in the same run. The parsers are small and conservative: a line
// counts only when it has the exact shape a runner prints for a failed test. Output without one is read
// as findings at a file and line (`compareFindings`). What names neither is the same failure only when
// both runs printed the same (`sameOutput`); a crash or a runner not listed here keeps it open.

const ESC = String.fromCharCode(27)
const ANSI = new RegExp(`${ESC}\\[[0-9;?]*[A-Za-z]`, "g")

/**
 * One shape per runner, read from the trimmed line: the first capture group is the test's name, and
 * `needs` is text the name must contain. Each pattern has one unambiguous quantifier (no backtracking
 * on long output lines).
 */
const FAILED_LINES: readonly { shape: RegExp; needs?: string }[] = [
  // bun test: `(fail) name [1.2ms]` or `✗ suite > name [1.2ms]`; vitest and jest verbose: `× name 3ms`, `✕ name (3 ms)`.
  { shape: /^(?:\(fail\)|[✗✘✕×])[ \t]+(\S.*)$/ },
  // vitest: ` FAIL  path/to/file.test.ts > suite > name`.
  { shape: /^FAIL[ \t]+(\S.*)$/, needs: " > " },
  // jest: `  ● suite › name`. A bare `● Console` or `● Test suite failed to run` names no test.
  { shape: /^●[ \t]+(\S.*)$/, needs: " › " },
  // Playwright: `  1) [chromium] › file.spec.ts:3:1 › suite › name ──────`.
  { shape: /^\d+\)[ \t]+(\S.*)$/, needs: " › " },
  // pytest: `FAILED path/to/test_a.py::test_name - AssertionError: ...` (the reason is cut in `cleaned`).
  { shape: /^FAILED[ \t]+(\S.*)$/, needs: "::" },
  // go test: `--- FAIL: TestName/sub (0.00s)`, nested or not.
  { shape: /^--- FAIL:[ \t]+(\S+)/ },
  // cargo test: `test module::name ... FAILED`.
  { shape: /^test[ \t]+(\S.*) \.\.\. FAILED$/ },
  // TAP (node:test, tape, mocha's tap reporter): `not ok 2 - name`, unless it is skipped or todo.
  { shape: /^not ok[ \t]+\d+[ \t]+(?:- )?([^\s-].*)$/ },
]

/** `text` without the suffix `pattern` matches at its end; the pattern names only the suffix itself. */
function withoutEnd(text: string, pattern: RegExp): string {
  const found = pattern.exec(text)
  return found === null ? text : text.slice(0, found.index).trimEnd()
}

/** The name as the runner printed it, without what changes between two runs of the same test. */
function cleaned(raw: string): string {
  let name = raw.trim()
  while (name.endsWith("─")) name = name.slice(0, -1).trimEnd()
  const reason = name.indexOf(" - ")
  if (/^\S+::/.test(name) && reason > 0) name = name.slice(0, reason)
  name = name.replace(/ ?\(retry #\d+\)/, "")
  name = withoutEnd(name, /\[\d+(?:\.\d+)? ?m?s\]$/)
  name = withoutEnd(name, /\(\d+(?:\.\d+)? ?m?s\)$/)
  name = withoutEnd(name, / \d+(?:\.\d+)? ?ms$/)
  name = name.replace(/^\d+ (?=\[)/, "")
  return name.split(/\s+/).join(" ").trim()
}

/** A skipped or todo test is not a failure, however its line starts. */
const SKIPPED = /\s#\s+(?:SKIP|skip|TODO|todo)\b/

/**
 * The names of the tests the output reports as failed, cleaned of timings and colours, or null when
 * it reports none that could be read.
 */
export function failingTests(output: string): string[] | null {
  const names = new Set<string>()
  for (const line of output.replace(ANSI, "").split(/\r?\n/)) {
    if (line.length > 2000 || SKIPPED.test(line)) continue
    const text = line.trim()
    for (const { shape, needs } of FAILED_LINES) {
      const found = shape.exec(text)?.[1]
      if (found === undefined || (needs !== undefined && !found.includes(needs))) continue
      const name = cleaned(found)
      if (name !== "") names.add(name)
      break
    }
  }
  return names.size === 0 ? null : [...names]
}

/** How a red result compares with the base run of the same command. */
export type BaseComparison =
  | { state: "known" }
  | { state: "fresh"; fresh: string[]; known: number }
  | { state: "open" }

/**
 * Red on the base only when both lists were read, the current one is not empty, and every test that
 * fails now also failed there. Otherwise the new failures, when both were read; anything else is open.
 */
export function compareFailures(now: string[] | null, base: string[] | null): BaseComparison {
  if (now === null || base === null || now.length === 0) return { state: "open" }
  const old = new Set(base)
  const fresh = now.filter((name) => !old.has(name))
  return fresh.length === 0
    ? { state: "known" }
    : { state: "fresh", fresh, known: now.length - fresh.length }
}

/** Where a lint, type or build check found something: `a.py:12:5: error …`, `a.ts(12,5): error …`. */
const PLACE = /^([^\s:()]+\.[A-Za-z]\w*)(?:(?::\d+){1,4}|\(\d+,\d+\))[\s:-]+(?=\S)/
/** ESLint's own format: the file on a line of its own, then `  12:5  error  message  rule` for each. */
const HEADING = /^\S.*\.[A-Za-z]\w*$/
const UNDER_HEADING = /^\s+\d+:\d+\s+(?=(?:error|warning)\s)/

/** A line's finding as `file: message`, without its position; null for a line that places nothing. */
function placedFinding(line: string, heading: string | null): string | null {
  if (line.length > 2000) return null
  if (heading !== null && UNDER_HEADING.test(line))
    return `${heading}: ${line.replace(UNDER_HEADING, "").split(/\s+/).join(" ").trim()}`
  return PLACE.test(line.trim()) ? line.trim().replace(PLACE, "$1: ") : null
}

/** The output's lines without what two runs of the same findings differ in: positions, counts, timings. */
function findingLines(output: string): { text: string; nth: number; placed: boolean }[] {
  const seen = new Map<string, number>()
  let heading: string | null = null
  const lines = output.replace(ANSI, "").split(/\r?\n/)
  return lines
    .filter((line) => line.trim() !== "")
    .map((line) => {
      if (line.length <= 2000 && HEADING.test(line)) heading = line
      const finding = placedFinding(line, heading)
      const counted = line.trim().replace(/\d+(?:[.,]\d+)*/g, "0")
      const text = finding ?? counted.replace(/\b0 (\w+)s\b/g, "0 $1")
      const nth = (seen.get(text) ?? 0) + 1
      seen.set(text, nth)
      return { text, nth, placed: finding !== null }
    })
}

/**
 * The same comparison for a check that names files and lines instead of tests. A second finding with
 * the words of an old one is new, and a line only this run prints (a crash) keeps the check open.
 */
export function compareFindings(now: string, base: string): BaseComparison {
  const lines = findingLines(now)
  const placed = lines.filter((line) => line.placed)
  if (placed.length === 0) return { state: "open" }
  const old = new Set(findingLines(base).map(({ text, nth }) => `${nth} ${text}`))
  const isNew = ({ text, nth }: { text: string; nth: number }) => !old.has(`${nth} ${text}`)
  const fresh = placed.filter(isNew).map(({ text }) => text)
  if (fresh.length > 0) return { state: "fresh", fresh, known: placed.length - fresh.length }
  return lines.some(isNew) ? { state: "open" } : { state: "known" }
}

/** What a log line starts with when a tool stamps it, and how long something took. */
const STAMP =
  /^\[?(?:\d{4}-\d{2}-\d{2}[T ])?\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\]?\s+/
const TOOK = /\b(?:\d+m ?)?\d+(?:\.\d+)? ?(?:ms|s|seconds?)\b/g
/** What a script runner says around a command: that it started one, and that it failed. */
const RUNNER_LINE =
  /^(?:[$>] |> ?$|error: script "|error Command failed|npm (?:ERR!|error)|make: \*\*\*|\s*ELIFECYCLE\b)/

const saidLines = (output: string): string[] =>
  output
    .replace(ANSI, "")
    .split(/\r?\n/)
    .map((line) => line.trimEnd().replace(STAMP, "").replace(TOOK, "0s"))
    .filter((line) => line !== "")

/**
 * Whether two runs printed the same, apart from colours and times. One that printed nothing of its own
 * says nothing about why it failed, so it is never the same as another.
 */
export function sameOutput(now: string, base: string): boolean {
  const said = saidLines(now)
  return (
    !said.every((line) => RUNNER_LINE.test(line)) && said.join("\n") === saidLines(base).join("\n")
  )
}

const SHOWN = 3
const NAME_MAX = 80

/** `1 new failure: renders overdue badge`, naming at most three. */
export function failureWords(fresh: readonly string[]): string {
  const shown = fresh
    .slice(0, SHOWN)
    .map((name) => (name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1)}…` : name))
  const more = fresh.length - shown.length
  return `${fresh.length} new failure${fresh.length === 1 ? "" : "s"}: ${shown.join("; ")}${more > 0 ? ` and ${more} more` : ""}`
}
