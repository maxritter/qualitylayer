// Markdown of a task's file as GitHub's readers can see it (pr-text.ts): without comments, drawn
// artifacts and links into the task's folder, which nobody there can open.

import { proseLines } from "../docs/rules/types.ts"

const LOCAL = "(?!https?:|mailto:|#)[^)\\s]+"

/** What an earlier line opened and none has closed yet: its lines are not shown. */
type Hidden = "comment" | "artifact" | null

/** A line of prose: what of it is outside comments and artifacts, null for nothing, and what stays open. */
function readProse(line: string, hidden: Hidden): { text: string | null; hidden: Hidden } {
  if (hidden === "artifact") {
    const closed = /<!--\s*\/ql:artifact\s*-->/.test(line)
    return { text: null, hidden: closed ? null : hidden }
  }
  const from = hidden === "comment" ? line.replace(/^.*?-->/, "") : line
  if (hidden === "comment" && from === line) return { text: null, hidden }
  if (/<!--\s*ql:artifact\b/.test(from)) return { text: null, hidden: "artifact" }
  const text = from.replace(/<!--[\s\S]*?-->/g, "")
  return { text, hidden: text.includes("<!--") ? "comment" : null }
}

/** Markdown without comments, drawn artifacts and links into the task's folder; code blocks as written. */
export function forGitHub(markdown: string): string {
  const prose = new Set(proseLines(markdown).map((line) => line.line))
  const kept: string[] = []
  let hidden: Hidden = null
  for (const [index, line] of markdown.replace(/\r\n?/g, "\n").split("\n").entries()) {
    if (!prose.has(index + 1)) {
      if (hidden === null) kept.push(line)
      continue
    }
    const read = readProse(line, hidden)
    hidden = read.hidden
    if (read.text !== null) keepShown(kept, line, read.text)
  }
  return kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** Keeps what a reader on GitHub can see of a line; `text` is the line without its comments. */
function keepShown(kept: string[], line: string, text: string): void {
  const shown = text
    .replace(/<!--.*$/, "")
    .replace(new RegExp(`!\\[[^\\]]*\\]\\(${LOCAL}\\)`, "g"), "")
    .replace(new RegExp(`\\[([^\\]]*)\\]\\(${LOCAL}\\)`, "g"), "$1")
  if (shown.trim() !== "" || line.trim() === "") kept.push(shown.trimEnd())
  else if (/!\[/.test(text)) dropLead(kept)
}

/** The line that led to a picture which stays here, "The running app, as built:", leads nowhere. */
function dropLead(kept: string[]): void {
  const last = kept.findLastIndex((line) => line.trim() !== "")
  if (kept[last]?.trimEnd().endsWith(":")) kept.length = last
}
