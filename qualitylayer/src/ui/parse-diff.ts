// The change as the checkout shows it: a diff cut into files, and what counts as a task's own plan
// folder. Shared by the review, the landing dialog and the changes card.

/** The task's plan folder: documents and evidence, each approved at its own gate. */
export const isPlanPath = (path: string) => path.startsWith("docs/plans/")

export type DiffFile = {
  path: string
  lines: { kind: "add" | "del" | "hunk" | "ctx"; text: string }[]
}

const DIFF_HEADER_RE =
  /^(index |--- |\+\+\+ |new file|deleted file|similarity|rename |old mode|new mode)/

type DiffLineKind = DiffFile["lines"][number]["kind"]

function diffLineKind(line: string): DiffLineKind {
  if (line.startsWith("@@")) return "hunk"
  if (line.startsWith("+")) return "add"
  if (line.startsWith("-")) return "del"
  return "ctx"
}

function appendDiffLine(current: DiffFile, line: string): void {
  const mode = /^(?:new file|new) mode 100(755|644)$/.exec(line)?.[1]
  if (mode === "755" || line === "new mode 100644") {
    current.lines.push({
      kind: "hunk",
      text: mode === "755" ? "Can be run as a program" : "No longer runs as a program",
    })
    return
  }
  if (line === "" || DIFF_HEADER_RE.test(line)) return
  const kind = line === "\\ No newline at end of file" ? "ctx" : diffLineKind(line)
  current.lines.push({ kind, text: line })
}

export function parseDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = []
  let current: DiffFile | null = null
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const path = line.match(/ b\/(.+)$/)?.[1] ?? line
      current = { path, lines: [] }
      files.push(current)
      continue
    }
    if (current !== null) appendDiffLine(current, line)
  }
  return files
}
