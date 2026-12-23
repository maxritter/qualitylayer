// Reads a diff section's data: a unified diff, or the text before and after.

export type DiffLine = { kind: "add" | "del" | "hunk" | "ctx"; text: string }

type ParsedDiff = {
  mode: "unified" | "split"
  unified: DiffLine[]
  before: string[]
  after: string[]
}

/** `---` and `+++` name the file above the first hunk; below it they are changed lines. */
function lineKind(text: string, inHunk: boolean): DiffLine["kind"] {
  if (text.startsWith("@@")) return "hunk"
  if (text.startsWith("+") && (inHunk || !text.startsWith("+++"))) return "add"
  if (text.startsWith("-") && (inHunk || !text.startsWith("---"))) return "del"
  return "ctx"
}

/** One side of a unified diff: the shared lines and the side's own, without their marker. */
function sideOf(lines: readonly DiffLine[], own: "add" | "del"): string[] {
  return lines
    .filter((line) => line.kind === own || line.kind === "ctx")
    .map((line) => (line.kind === own ? line.text.slice(1) : line.text))
}

function parseUnified(diff: string): ParsedDiff {
  const lines = diff.split(/\r?\n/)
  const hunk = lines.findIndex((text) => text.startsWith("@@"))
  const unified = lines.map((text, at) => ({
    kind: lineKind(text, hunk !== -1 && at > hunk),
    text,
  }))
  return {
    mode: "unified",
    unified,
    before: sideOf(unified, "del"),
    after: sideOf(unified, "add"),
  }
}

function parseSides(beforeText: string, afterText: string): ParsedDiff | null {
  if (beforeText === "" && afterText === "") return null
  const before = beforeText.split(/\r?\n/)
  const after = afterText.split(/\r?\n/)
  const unified = [
    ...before.map((text): DiffLine => ({ kind: "del", text: `-${text}` })),
    ...after.map((text): DiffLine => ({ kind: "add", text: `+${text}` })),
  ]
  return { mode: "split", unified, before, after }
}

export function parseDiffLines(raw: unknown): ParsedDiff | null {
  if (typeof raw === "string") return raw.trim() === "" ? null : parseUnified(raw)
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  const textOf = (key: string) => (typeof record[key] === "string" ? record[key] : "")
  const unified = textOf("unified")
  if (unified.trim() !== "") return parseUnified(unified)
  return parseSides(textOf("before"), textOf("after"))
}
