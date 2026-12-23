// The pure parts of the Herdr panel's view: which task a folder works on, and what the Plan says first
// in the few words a side panel can show. No reads here, so they test on their own.
import { normalize } from "node:path"
import type { Project, TaskSummary } from "./api-types.ts"

/** A line of Markdown as plain words: the panel draws no markup. */
export const plain = (text: string): string =>
  text
    .replace(/\[([^[\]]*)\]\([^()]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .trim()

const ENDED = new Set(["shipped", "abandoned"])

function normalizePath(raw: string): string {
  if (raw.trim() === "") return ""
  let clean = normalize(raw)
  while (clean.length > 1 && clean.endsWith("/")) clean = clean.slice(0, -1)
  return clean === "" && raw.startsWith("/") ? "/" : clean
}

function isInsidePath(folder: string, root: string): boolean {
  if (root === "") return false
  if (root === "/") return folder.startsWith("/")
  return folder === root || folder.startsWith(`${root}/`)
}

/**
 * The registered project whose checkout contains `folder`; when checkouts nest, the longest matching
 * checkout path wins.
 */
export function projectForFolder(
  projects: readonly Project[],
  folder: string | null | undefined,
): Project | null {
  if (!folder) return null
  const target = normalizePath(folder)
  if (target === "") return null
  let best: { project: Project; len: number } | null = null
  for (const project of projects) {
    for (const rawPath of project.paths) {
      const root = normalizePath(rawPath)
      if (!isInsidePath(target, root)) continue
      if (best === null || root.length > best.len) best = { project, len: root.length }
    }
  }
  return best?.project ?? null
}

/**
 * The task a folder works on: inside its checkout, open, and among those the newest the App lists under
 * Needs you (`needs`, its ids); without that list, the ones whose gate waits.
 */
export function taskForFolder(
  tasks: readonly TaskSummary[],
  folder: string,
  needs?: ReadonlySet<string>,
): TaskSummary | null {
  const target = normalizePath(folder)
  const inside = (root: string | null | undefined) =>
    typeof root === "string" && isInsidePath(target, normalizePath(root))
  const open = tasks.filter(
    (t) => t.archived !== true && !ENDED.has(t.stage) && inside(t.checkout ?? null),
  )
  const waiting = open.filter((t) => (needs ? needs.has(t.id) : t.waitingSince != null))
  const pick = (list: TaskSummary[]) =>
    [...list].sort((a, b) => (b.created ?? 0) - (a.created ?? 0))[0] ?? null
  return pick(waiting) ?? pick(open)
}

/** A section's lines under a `## <title>` heading of the Plan, up to the next heading of that level. */
function section(body: string, title: string): string[] {
  const lines = body.split("\n")
  const start = lines.findIndex((l) => new RegExp(`^##\\s+${title}\\s*$`, "i").test(l.trim()))
  if (start < 0) return []
  const end = lines.findIndex((l, i) => i > start && /^##\s/.test(l))
  return lines.slice(start + 1, end < 0 ? undefined : end)
}

const SENTENCE_ENDS = new Set([".", "!", "?"])

function skipSentencePunct(text: string, pos: number): number {
  let end = pos
  while (end + 1 < text.length && SENTENCE_ENDS.has(text[end + 1] ?? "")) end += 1
  return end
}

function splitSentences(paragraph: string): string[] {
  const out: string[] = []
  let start = 0
  let i = 0
  while (i < paragraph.length) {
    if (!SENTENCE_ENDS.has(paragraph[i] ?? "")) {
      i += 1
      continue
    }
    const end = skipSentencePunct(paragraph, i)
    const next = paragraph[end + 1]
    if (next === undefined || next === " ") {
      const part = paragraph.slice(start, end + 1).trim()
      if (part) out.push(part)
      start = end + 2
    }
    i = end + 1
  }
  const tail = paragraph.slice(start).trim()
  if (tail) out.push(tail)
  return out
}

/** The Summary's points: its bullets, or its first paragraph's sentences; three at most. */
export function planGist(body: string): string[] {
  const lines = section(body, "Summary").filter((l) => !l.trim().startsWith("<!--"))
  const bullets = lines
    .filter((l) => /^\s*[-*]\s+/.test(l))
    .map((l) => plain(l.replace(/^\s*[-*]\s+/, "")))
  if (bullets.length > 0) return bullets.slice(0, 3)
  const from = lines.findIndex((l) => l.trim() !== "")
  const to = lines.findIndex((l, i) => i > from && l.trim() === "")
  const paragraph = lines
    .slice(Math.max(from, 0), to < 0 ? undefined : to)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
  const sentences = splitSentences(paragraph)
  return sentences
    .map((s) => plain(s))
    .filter(Boolean)
    .slice(0, 3)
}
