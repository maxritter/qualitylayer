// What the Plan page reads out of its Scope section, apart from any drawing: its two lists. Pure,
// so a test reads it as it is.

import { scopeSideOf, scopeText } from "../../../core/docs/scope.ts"
import { isLineText, skipWhitespace } from "../../../core/text-boundaries.ts"
import { bodyOf } from "../../step-page/sections.ts"

export type Scope = { inScope: string[]; outOfScope: string[] }

const bulletsOf = (lines: string[]): string[] => {
  const out: string[] = []
  for (const line of lines) {
    const start = skipWhitespace(line, 1)
    const bullet = /^[-*+]/.test(line) && start > 1 && isLineText(line.slice(start))
    if (bullet) out.push(line.slice(start).trim())
    else if (/^\s+\S/.test(line) && out.length > 0) out[out.length - 1] += ` ${line.trim()}`
  }
  return out
}

const parseInlineScopeItem = (item: string): [keyof Scope, string] | null => {
  const close = item.startsWith("**") ? item.indexOf(":**", 2) : -1
  if (close === -1) return null
  const side = scopeSideOf(item.slice(2, close))
  const value = item.slice(close + 3).trim()
  return side !== null && value !== "" ? [side === "in" ? "inScope" : "outOfScope", value] : null
}

const collectInlineScope = (bodyLines: string[]): Scope => {
  const lists: Scope = { inScope: [], outOfScope: [] }
  for (const item of bulletsOf(bodyLines)) {
    const parsed = parseInlineScopeItem(item)
    if (parsed !== null) lists[parsed[0]].push(parsed[1])
  }
  return lists
}

/** Scope's two lists, under `### In scope` / `### Out of scope` or inline `- **In:**` / `- **Out:**` bullets. */
export function scopeOf(section: string): Scope {
  const body = bodyOf(section)
  const parts = scopeText(body)
  const lists = {
    inScope: bulletsOf(parts.in.split("\n")),
    outOfScope: bulletsOf(parts.out.split("\n")),
  }
  return lists.inScope.length > 0 || lists.outOfScope.length > 0
    ? lists
    : collectInlineScope(body.split(/\r?\n/))
}
