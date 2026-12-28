// What a waiting session adds to its record without a turn: a helper ending, an idle notice and a
// compaction. None of it takes back the turn that ended before.

import type { AgentKind, RunEvent } from "./contracts.ts"

const idleNotice = (row: RunEvent): boolean =>
  row.event === "Notification" && row.notificationType === "idle_prompt"

/** A compaction that takes messages meanwhile (`afterCompaction`). */
const openCompaction = (row: RunEvent): boolean =>
  row.event === "PreCompact" && row.accepted === true

/**
 * The lead's own start again after compacting. Claude Code compacts a session that has waited for
 * about an hour, and the turn that ended before it is still the last one.
 */
function startedAgain(row: RunEvent, earlier: readonly RunEvent[]): boolean {
  if (row.event !== "SessionStart" || !row.lead) return false
  return earlier.some(
    (known) => known.generation === row.generation && known.nativeSession === row.nativeSession,
  )
}

/**
 * The record with a compaction the person asked for: typing /compact was input and compacting uses it
 * up, so the turn that ended before it counts again. Claude Code says when it is done by starting the
 * session again. Codex says nothing, but keeps a message it gets meanwhile and runs it afterwards, so
 * there the turn counts again at once. What was typed while Claude Code compacted stays.
 */
export function afterCompaction(agent: AgentKind, row: RunEvent, earlier: RunEvent[]): RunEvent[] {
  if (agent === "codex" && row.event === "PreCompact" && row.lead)
    return [...withoutTyping(earlier), { ...row, accepted: true }]
  const asked = earlier.findLastIndex((known) => known.event === "PreCompact")
  if (asked < 0 || !startedAgain(row, earlier)) return [...earlier, row]
  return [...withoutTyping(earlier.slice(0, asked)), ...earlier.slice(asked + 1), row]
}

function withoutTyping(rows: RunEvent[]): RunEvent[] {
  return rows.slice(0, rows.findLastIndex((row) => row.event !== "TerminalInput") + 1)
}

/** What a quiet session adds by itself, without a turn. `earlier` is what the record held before `row`. */
export function informationalRunEvent(row: RunEvent, earlier: readonly RunEvent[]): boolean {
  if (row.interrupted) return false
  if (row.event === "SubagentStop" || idleNotice(row) || openCompaction(row)) return true
  return startedAgain(row, earlier)
}
