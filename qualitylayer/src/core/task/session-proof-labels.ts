import { withoutRecommendationMarker } from "../../interaction/question-recommendations.ts"
import { asObject } from "./session-proof-types.ts"

/** Codex keeps what the person typed beside their choice, or beside this one when they took none. */
const CODEX_NOTE = "user_note: "
const CODEX_NO_CHOICE = "None of the above"

function matchOptionLabels(value: string, options: string[]): string[] | null {
  const matches: string[][] = []
  let budget = 256
  const visit = (remaining: string, chosen: string[]) => {
    if (--budget < 0 || matches.length > 1) return
    for (const label of options) {
      if (chosen.includes(label)) continue
      if (remaining === label) matches.push([...chosen, label])
      else if (remaining.startsWith(`${label}, `))
        visit(remaining.slice(label.length + 2), [...chosen, label])
    }
  }
  visit(value, [])
  if (budget < 0 || matches.length > 1) return null
  return matches[0] ?? [value]
}

/** The choices and words of one answer; null when they cannot be told apart. */
export function labelsOf(value: unknown, options: string[]): string[] | null {
  if (Array.isArray(value)) {
    if (!value.length || !value.every((v) => typeof v === "string" && v.trim())) return null
    const note = codexNote(value, options)
    return note !== null && value.length === 2 && value[0] === CODEX_NO_CHOICE ? [note] : [...value]
  }
  const nested = asObject(value)
  if (nested) return labelsOf(nested.answers, options)
  if (typeof value !== "string" || !value.trim()) return null
  return matchOptionLabels(value, options)
}

function codexNote(labels: readonly string[], options: readonly string[]): string | null {
  const last = labels.at(-1) ?? ""
  if (!last.startsWith(CODEX_NOTE) || options.includes(last)) return null
  return last.slice(CODEX_NOTE.length).trim() || null
}

/**
 * What the person typed in this answer; undefined where it is one of the offered choices, or where a
 * choice's label, which the agent wrote, stands in the same text (`joined`, several choices in one line).
 */
export function typedIn(
  labels: readonly string[],
  options: readonly string[],
  joined: boolean,
): string | undefined {
  const note = codexNote(labels, options)
  if (note !== null) return note
  const plain = (words: string) => withoutRecommendationMarker(words).trim().toLowerCase()
  const offered = new Set([...options, CODEX_NO_CHOICE].map(plain))
  const own = labels.filter((label) => !offered.has(plain(label)))
  return joined || own.length !== 1 ? undefined : own[0]
}
