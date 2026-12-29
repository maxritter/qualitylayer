import type { Outline } from "./outline-types.ts"

/** A step id and the ids that follow it (`A1, A2`, `A1 and A2`, `A3-A5`) at the start of a line. */
const ID_SEPARATOR = /^(?:[\s,&+/]|and\b)+(?=A\d)/i
const ID_RANGE = /^(?:\s*(?:[-–—]|to\b|\.\.)\s*)A(\d{1,6})\b/i

function leadingIds(text: string): { ids: string[]; rest: string } | null {
  const ids: string[] = []
  let rest = text.replace(/^step\s+/i, "")
  for (;;) {
    const found = /^A(\d{1,6})\b/i.exec(rest)
    if (found === null) break
    rest = rest.slice(found[0].length)
    const from = Number(found[1])
    const range = ID_RANGE.exec(rest)
    const to = range !== null && Number(range[1]) - from < 200 ? Number(range[1]) : from
    if (range !== null) rest = rest.slice(range[0].length)
    for (let n = from; n <= to; n++) ids.push(`A${n}`)
    const more = ID_SEPARATOR.exec(rest)
    if (more === null) break
    rest = rest.slice(more[0].length)
  }
  return ids.length === 0 ? null : { ids, rest }
}

/** The slice a line says its steps can first run after; the last one named, since all must be built. */
function sliceOf(rest: string): number | null {
  const named = /\bslices?\s+#?(\d+)((?:\s*(?:,|and|&)\s*(?:slice\s+)?#?\d+)*)/i.exec(rest)
  if (named !== null) {
    const more = Array.from((named[2] ?? "").matchAll(/\d+/g), (m) => Number(m[0]))
    return Math.max(Number(named[1]), ...more)
  }
  const bare = /^(?:after\s+)?#?(\d+)$/i.exec(rest.trim())
  return bare === null ? null : Number(bare[1])
}

/**
 * One line of *Proof order*, read leniently: bold or plain, a bullet, a number or a table row, the
 * ids first (`A1 · after slice 1`, `A1, A2: slice 2`, `A3 -> after slice 3`) or after the slice
 * (`After slice 1: A1, A2`). Null for a line that names no step (prose, a header, a rule).
 */
export function proofOrderLineOf(raw: string): { ids: string[]; slice: number | null } | null {
  let text = raw.trim()
  if (text.startsWith("|"))
    text = text
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim())
      .join(" · ")
  text = text
    .replace(/^(?:[-*+]|\d+[.)])\s+/, "")
    .replace(/[`*_]/g, "")
    .trim()
  const lead = leadingIds(text)
  if (lead !== null)
    return { ids: lead.ids, slice: sliceOf(lead.rest.replace(/^[\s·•:–—→|>=-]+/, "")) }
  const reversed = /^(?:after\s+|runs after\s+)?slice\s+(\d+)[\s·•:–—→|>=-]+(?=A\d)/i.exec(text)
  const tail = reversed === null ? null : leadingIds(text.slice(reversed[0].length))
  return reversed === null || tail === null ? null : { ids: tail.ids, slice: Number(reversed[1]) }
}

export function handleProofLine(outline: Outline, line: string, lineNo: number): void {
  const mapping = proofOrderLineOf(line)
  if (mapping === null) return
  if (mapping.slice === null) {
    outline.proofOrderUnread.push({ line: lineNo, text: line.trim(), ids: mapping.ids })
    return
  }
  for (const id of mapping.ids) outline.proofOrder.push({ id, slice: mapping.slice, line: lineNo })
}
