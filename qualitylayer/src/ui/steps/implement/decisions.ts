// What agents decided while building and the limits they could not remove, from the notes of the agents'
// file and the lines of the people's file.

import { decisionsOf } from "../../../core/docs/build-decisions.ts"
import type { Note } from "../../../core/docs/build-log.ts"

export type Approved = { tone: "unchanged" | "agreed" | "changes"; words: string }

export type DecisionRow = {
  key: string
  /** `Plan amended`, `Plan agreed` or `Build order`. */
  kind: string
  headline: string
  /** What follows the headline, when the note says more. */
  detail: string
  /** Earlier amendments this one stands for. */
  replaced: readonly string[]
  approved: Approved
}

export type LimitRow = { key: string; card: string | null; text: string }

const UNCHANGED = "nothing you approved changes"
const CHANGES = "changes what you approved"
const HEADLINE = 90

/** The text without the spaces and marks at its end. */
function trimEnd(text: string): string {
  let end = text.length
  while (end > 0 && /[\s;,.]/.test(text.charAt(end - 1))) end -= 1
  return text.slice(0, end)
}

/** A note ends with what it means for the approved Plan; the row says that at its right end. */
function splitScope(text: string): { body: string; approved: Approved } {
  const said = text.toLowerCase()
  const same = said.lastIndexOf(UNCHANGED)
  if (same >= 0 && trimEnd(text.slice(same + UNCHANGED.length)) === "")
    return { body: trimEnd(text.slice(0, same)), approved: { tone: "unchanged", words: UNCHANGED } }
  const at = said.lastIndexOf(CHANGES)
  const rest = at < 0 ? "" : trimEnd(text.slice(at + CHANGES.length))
  if (at < 0 || (rest !== "" && !rest.startsWith(":")))
    return { body: text, approved: { tone: "unchanged", words: UNCHANGED } }
  return { body: trimEnd(text.slice(0, at)), approved: { tone: "changes", words: CHANGES + rest } }
}

/** The first clause as the headline, the rest as what the row opens to. */
function splitHeadline(body: string): Pick<DecisionRow, "headline" | "detail"> {
  const first = /^(.+?)(?=[.;:]\s|\s—\s|$)/s.exec(body)?.[1] ?? body
  if (first.length > HEADLINE)
    return { headline: `${first.slice(0, HEADLINE - 1).trimEnd()}…`, detail: body }
  return {
    headline: first.replace(/\.$/, ""),
    detail: body.slice(first.length).replace(/^[.;:\s—]+/, ""),
  }
}

function rowOf(note: Note, replaced: readonly Note[]): DecisionRow {
  const agreed = note.kind === "agreed"
  const { body, approved } = splitScope(note.text.trim())
  return {
    key: `${note.kind}-${note.line}`,
    // A card that changes is the agents' own build order; anything else changes the Plan.
    kind: note.task === null ? `Plan ${note.kind}` : "Build order",
    ...splitHeadline(body),
    replaced: replaced.map((earlier) => earlier.text),
    approved: agreed ? { tone: "agreed", words: "you agreed" } : approved,
  }
}

/** Every decision once, in the order they were made. */
export function decisionRows(notes: readonly Note[]): DecisionRow[] {
  const agreed = notes.filter(({ kind }) => kind === "agreed")
  return [...decisionsOf(notes), ...agreed.map((note) => ({ note, replaced: [] }))]
    .sort((a, b) => a.note.line - b.note.line)
    .map(({ note, replaced }) => rowOf(note, replaced))
}

const LIMIT = /^[-*]\s+(?:(T\d+)\s+·\s+)?(\S.*)$/

/** One line each, `- T12 · the limit`; a sentence that says there are none is none. */
export function limitRows(text: string): LimitRow[] {
  return text.split(/\r?\n/).flatMap((line, at) => {
    const found = LIMIT.exec(line.trim())
    return found?.[2] ? [{ key: `limit-${at}`, card: found[1] ?? null, text: found[2] }] : []
  })
}
