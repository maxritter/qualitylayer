// Tracks background work from each native agent's own record, incrementally between polls.
import { closeSync, openSync, readSync, statSync } from "node:fs"
import type { WakeRecord } from "../agents/wakes.ts"
import { answersStop, claudeLine } from "./background-claude.ts"
import { copilotLine } from "./background-copilot.ts"
import {
  antigravityLine,
  type BackgroundState,
  grokLine,
  type Json,
  obj,
} from "./background-records.ts"

export { codexGoalActive, opencodeOpenWork } from "./background-database.ts"
export type { BackgroundState } from "./background-records.ts"

type Tracker = {
  parse: (rec: Json, state: BackgroundState) => void
  worth: RegExp
  /** A line `worth` does not name but the state waits for (the result of a stop that was asked for). */
  awaited?: (raw: string, state: BackgroundState) => boolean
}
type LineRecord = Exclude<WakeRecord, "codex-goals" | "opencode-database">
/** Only lines that can start or end background work are parsed. */
const TRACKERS: Record<LineRecord, Tracker> = {
  "claude-transcript": {
    parse: claudeLine,
    worth: /backgroundTaskId|task-notification|task_status|"Task|"Kill/,
    awaited: answersStop,
  },
  "copilot-events": {
    parse: copilotLine,
    worth: /"tool\.execution_|"subagent\.|"system\.notification"/,
  },
  "grok-updates": { parse: grokLine, worth: /"background_tasks"/ },
  "antigravity-transcript": {
    parse: antigravityLine,
    worth: /background task with task id|"SYSTEM_MESSAGE"/,
  },
}

const emptyState = (): BackgroundState => ({ open: new Set(), partial: "", names: new Map() })

/** Reads more of a record into the state; a last line without its newline waits for the rest. */
export function trackOpen(
  record: LineRecord,
  text: string,
  state?: BackgroundState,
): BackgroundState {
  const next = state ?? emptyState()
  const tracker = TRACKERS[record]
  const parts = (next.partial + text).split("\n")
  next.partial = parts.pop() ?? ""
  for (const raw of parts) {
    if (!tracker.worth.test(raw) && tracker.awaited?.(raw, next) !== true) continue
    try {
      const rec = obj(JSON.parse(raw))
      if (rec !== undefined) tracker.parse(rec, next)
    } catch {
      // A torn or foreign line is no evidence either way.
    }
  }
  return next
}

/** At most this much of a transcript is read per call; a long one is caught up over a few polls. */
const CHUNK_BYTES = 4 * 1024 * 1024

type Cursor = { offset: number; skipping: boolean; state: BackgroundState }
const cursors = new Map<string, Cursor>()

/**
 * Whether the session of this record has background work open, read on from where the last call
 * stopped. A record not yet read to its end counts as open: until it is, the record cannot say the
 * agent will not wake by itself. `missing` is the answer when the record cannot be read.
 */
export function readOpen(record: LineRecord, path: string, missing: boolean): boolean {
  let fd: number | null = null
  try {
    const size = statSync(path).size
    const key = `${record}\n${path}`
    let cursor = cursors.get(key)
    if (cursor === undefined || size < cursor.offset) {
      cursor = { offset: 0, skipping: false, state: emptyState() }
      cursors.set(key, cursor)
    }
    const length = Math.min(CHUNK_BYTES, size - cursor.offset)
    // Read to the end now: only a line still being written can be left after this chunk.
    const caughtUp = cursor.offset + length === size
    if (length > 0) {
      fd = openSync(path, "r")
      const buffer = Buffer.alloc(length)
      readSync(fd, buffer, 0, length, cursor.offset)
      const end = buffer.lastIndexOf(10)
      if (end === -1) {
        // One line longer than a chunk (a large tool output): skipped up to its end.
        if (length === CHUNK_BYTES) {
          cursor.offset += length
          cursor.skipping = true
        }
      } else {
        let text = buffer.subarray(0, end + 1).toString("utf8")
        if (cursor.skipping) {
          text = text.slice(text.indexOf("\n") + 1)
          cursor.skipping = false
        }
        trackOpen(record, text, cursor.state)
        cursor.offset += end + 1
      }
    }
    return !caughtUp || cursor.state.open.size > 0
  } catch {
    return missing
  } finally {
    if (fd !== null) closeSync(fd)
  }
}

/** The same for a caller that lives for one question (a hook): the whole record, never "not read yet". */
export function readOpenNow(record: LineRecord, path: string): boolean {
  try {
    for (let left = statSync(path).size; left > CHUNK_BYTES; left -= CHUNK_BYTES)
      readOpen(record, path, false)
  } catch {
    return false
  }
  return readOpen(record, path, false)
}

/** Claude Code's background shells from its transcript; a transcript that is gone says none runs. */
export const readBackgroundShells = (path: string): boolean =>
  readOpen("claude-transcript", path, false)
