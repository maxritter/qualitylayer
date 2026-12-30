import { NAMES, roleOf } from "../../../core/docs/names.ts"

const BASE = (path: string) => path.split(/[\\/]/).at(-1) ?? path

/** A task's documents: `docs/plans/<task>/…` in the project, `tasks/<task>/…` in QualityLayer's own folder. */
const FOLDERS = [
  /(?:^|[\\/])docs[\\/]plans[\\/]([^\\/]+)[\\/]((?:[^\\/]+[\\/])*)[^\\/]+\.md$/,
  /(?:^|[\\/])\.qualitylayer[\\/]projects[\\/][^\\/]+[\\/]tasks[\\/]([^\\/]+)[\\/]((?:[^\\/]+[\\/])*)[^\\/]+\.md$/,
]

const WORDS: Record<string, string> = {
  plan: "the Plan",
  implement: "Implement",
  verify: "Verify",
}

export type TaskFileRef = {
  /** The task the folder belongs to. */
  task: string
  name: string
  /** The step document it is, when it is one of the three. */
  label?: string
  /** Opens in the Reader: one of the task's three documents at the top of its folder. */
  document: boolean
}

// Until version 17: `chat-slices.md` is the outline a Chat build of 16.0 worked from.
const isChatDocument = (name: string) => name === "chat-plan.md" || name === "chat-slices.md"

function isNamedTaskDocument(role: ReturnType<typeof roleOf>, name: string): boolean {
  const isStepDoc = role !== null && NAMES[role] === name
  return isStepDoc || isChatDocument(name)
}

/** A Markdown file in a task's folder, as a task file. */
export function taskFileOf(path: string | undefined): TaskFileRef | undefined {
  if (!path) return undefined
  const match = FOLDERS.map((folder) => folder.exec(path)).find((found) => found !== null)
  if (!match?.[1]) return undefined
  const name = BASE(path)
  const role = roleOf(name)
  // Only a document at the top of the folder is one of the task's three.
  return {
    task: match[1],
    name,
    ...(role ? { label: WORDS[role] } : {}),
    document: match[2] === "" && isNamedTaskDocument(role, name),
  }
}

/** The task document a path names: one in the task's own folder, or one of the three by its name alone. */
export function taskDocumentOf(path: string, task: string): string | undefined {
  const file = taskFileOf(path)
  if (file) {
    const slug = task.includes("~") ? task.slice(task.indexOf("~") + 1) : task
    return file.document && file.task === slug ? file.name : undefined
  }
  if (isChatDocument(path)) return path
  const role = /[\\/]/.test(path) ? null : roleOf(path)
  return role !== null && NAMES[role] === path ? path : undefined
}

export type DiffLine = { kind: "add" | "del" | "ctx" | "hunk"; text: string; no?: number }

const DIFF_HEADER =
  /^(diff --git|index |--- |\+\+\+ |\*\*\* (Begin|End) Patch|\*\*\* (Update|Add|Delete) File:)/

function parseDiffLine(
  line: string,
  next: number | undefined,
): { entry: DiffLine; next: number | undefined } {
  if (line.startsWith("@@")) {
    const start = /\+(\d+)/.exec(line)?.[1]
    return {
      entry: { kind: "hunk", text: line.replace(/^@@[^@]*@@\s*/, "") || line },
      next: start ? Number(start) : undefined,
    }
  }
  if (line.startsWith("+")) {
    return {
      entry: { kind: "add", text: line.slice(1), ...(next !== undefined ? { no: next } : {}) },
      next: next !== undefined ? next + 1 : undefined,
    }
  }
  if (line.startsWith("-")) {
    return { entry: { kind: "del", text: line.slice(1) }, next }
  }
  return {
    entry: {
      kind: "ctx",
      text: line.startsWith(" ") ? line.slice(1) : line,
      ...(next !== undefined ? { no: next } : {}),
    },
    next: next !== undefined ? next + 1 : undefined,
  }
}

/** The lines of a unified (or `*** Begin Patch`) diff text, without its file headers. */
export function diffLines(patch: string): DiffLine[] {
  const lines: DiffLine[] = []
  let next: number | undefined
  for (const line of patch.split("\n")) {
    if (DIFF_HEADER.test(line)) continue
    const parsed = parseDiffLine(line, next)
    next = parsed.next
    lines.push(parsed.entry)
  }
  return lines
}
