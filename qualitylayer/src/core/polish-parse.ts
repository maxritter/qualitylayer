// Parsing the Verify quality pass (`## Security` section).

import { sectionText } from "./docs/build-log.ts"
import type { QualityBlock, QualityRole } from "./polish.ts"
import {
  qualityFinding,
  qualityHeading,
  qualityResult,
  unreadFinding,
} from "./review/quality-lines.ts"

/** The section of the Verify agents' file the security review records its blocks under. */
export const SECURITY_SECTION = "Security"

const RECHECK_HEADING = "Security re-check"
const RECHECK_FIXED = /^[-*]\s+(S\d+)\s+fixed\b/

function readCoverageLine(block: QualityBlock, line: string, collecting: boolean): boolean {
  const uncovered = line.match(/^\s*\*\*Not checked:\*\*(.*)/i)
  if (uncovered) {
    const text = uncovered[1]?.trim() ?? ""
    const empty = text === ""
    if (empty) block.notChecked.push("Remaining review scope was not listed")
    else if (!/^(?:none|nothing|n\/a|not applicable)[.!]?$/i.test(text)) block.notChecked.push(text)
    return empty
  }
  if (!collecting) return false
  const item = line.match(/^\s*[-*]\s+(\S.*)/)?.[1]?.trimEnd()
  if (!item) return line.trim() === ""
  block.notChecked = block.notChecked.filter(
    (scope) => scope !== "Remaining review scope was not listed",
  )
  block.notChecked.push(item)
  return true
}

function emptyBlock(): QualityBlock {
  return {
    items: [],
    rechecked: new Set<string>(),
    result: null,
    recheckResult: null,
    notChecked: [],
    unread: [],
  }
}

function recordBlockLine(
  block: QualityBlock,
  line: string,
  {
    recheck,
    outside,
    numbers,
  }: { recheck: boolean; outside: boolean; numbers: ParseCursor["numbers"] },
): void {
  block[recheck ? "recheckResult" : "result"] ??= qualityResult(line)
  // A re-check clears a finding only with its own `- S<n> fixed` line; the latest line of an id stands.
  const fixed = recheck ? line.trim().match(RECHECK_FIXED)?.[1] : undefined
  if (fixed !== undefined) {
    block.rechecked.add(fixed)
    return
  }
  const found = qualityFinding(line.trim())
  if (found === null) {
    if (!outside) block.unread.push(...unreadFinding(line, block.items.length > 0))
    return
  }
  // Two findings under one number in one report: neither may replace the other, so the writer numbers it.
  if ((numbers.get(found.id) ?? found.text) !== found.text) {
    block.unread.push(line.trim())
    return
  }
  numbers.set(found.id, found.text)
  // A finding written again as a box, by the re-check or after it, is unchecked until checked again.
  block.rechecked.delete(found.id)
  const at = block.items.findIndex((i) => i.id === found.id)
  if (at === -1) block.items.push(found)
  else block.items[at] = found
}

const SLOT_START = /^\s*<!--\s*quality-record:(security(?:-recheck)?)\s*-->\s*$/
const SLOT_END = /^\s*<!--\s*\/quality-record:security(?:-recheck)?\s*-->\s*$/

const hasBlockContent = ({ result, recheckResult, items, notChecked }: QualityBlock): boolean =>
  (result ?? recheckResult ?? items[0] ?? notChecked[0]) !== undefined

type ParseCursor = {
  block: QualityBlock | null
  fromSlot: boolean
  recheck: boolean
  notCheckedList: boolean
  /** The findings of the report being read, by number. */
  numbers: Map<string, string>
}

function advanceHeader(
  line: string,
  blocks: Map<QualityRole, QualityBlock>,
  cursor: ParseCursor,
): boolean {
  const slot = SLOT_START.exec(line)
  if (slot) {
    cursor.notCheckedList = false
    cursor.numbers = new Map()
    cursor.recheck = slot[1] === "security-recheck"
    cursor.block = blocks.get("security") ?? emptyBlock()
    cursor.fromSlot = true
    return true
  }
  if (SLOT_END.test(line)) {
    cursor.notCheckedList = false
    cursor.block = null
    cursor.fromSlot = false
    return true
  }
  const heading = qualityHeading(line)
  if (heading === undefined) return false
  cursor.notCheckedList = false
  cursor.numbers = new Map()
  cursor.recheck = heading === RECHECK_HEADING.toLowerCase()
  cursor.block =
    heading === "security" || cursor.recheck ? (blocks.get("security") ?? emptyBlock()) : null
  cursor.fromSlot = false
  if (cursor.block !== null) blocks.set("security", cursor.block)
  return true
}

/** The security block of the log's `## Security` section, by the role that recorded it. */
export function parseQualityPass(log: string): Map<QualityRole, QualityBlock> {
  const blocks = new Map<QualityRole, QualityBlock>()
  const cursor: ParseCursor = {
    block: null,
    fromSlot: false,
    recheck: false,
    notCheckedList: false,
    numbers: new Map(),
  }
  for (const line of sectionText(log, SECURITY_SECTION).split(/\r?\n/)) {
    if (advanceHeader(line, blocks, cursor) || cursor.block === null) continue
    const listed = cursor.notCheckedList
    cursor.notCheckedList = readCoverageLine(cursor.block, line, listed)
    const outside = listed && cursor.notCheckedList
    recordBlockLine(cursor.block, line, { ...cursor, outside })
    if (cursor.fromSlot && hasBlockContent(cursor.block)) blocks.set("security", cursor.block)
  }
  return blocks
}
