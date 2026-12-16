// Caps on what grows in the QualityLayer home: a log keeps its newest lines, a folder of small
// files keeps its newest files. Every cap trims on write, oldest first, so a long-lived machine
// never fills its disk with history nobody reads. The pure parts decide; two thin appliers (the
// harness's file system, and node's for the peers bridge that runs without a context) act.

import { readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"

type FolderContext = {
  fs: {
    stat?(path: string): Promise<{ mtimeMs: number } | null>
    readdir(path: string): Promise<string[]>
    remove(path: string): Promise<void>
  }
}

/** A bridge log (`peers/<thread>.log`, `session-hook.log`) is cut back to half of this when it passes it. */
export const BOARD_BYTES_MAX = 16 * 1024 * 1024
export const BOARD_ACTIVITY_MAX = 500
export const BOARD_RECEIPTS_MAX = 512
export const LOG_CAP_BYTES = 256 * 1024
export const CHECK_LOG_MAX_BYTES = 1024 * 1024
/** Files kept in the folders of small records: cost timelines, bridge messages and requests. */
export const COST_SESSIONS_KEPT = 300
export const COST_SESSION_LINES_KEPT = 200
/** Reviewed public reports retain consent and sanitized PNGs; pending delivery is never evicted for admission. */
export const PUBLIC_FEEDBACK_ENTRIES_MAX = 20
export const PUBLIC_FEEDBACK_BYTES_MAX = 64 * 1024 * 1024
export const PUBLIC_FEEDBACK_ENTRY_MAX_BYTES = 6 * 1024 * 1024
export const PUBLIC_FEEDBACK_MAX_AGE_MS = 30 * 24 * 3600_000
export const NATIVE_PEERS_MAX = 512
/** Session-owned quality edit queues stay local and never expand to all checkout changes. */
export const QUALITY_HOOK_SESSIONS_KEPT = 64
export const QUALITY_HOOK_PENDING_MAX = 200
export const QUALITY_PROJECTS_MAX = 100
/**
 * Saved artifact sources share one bounded history folder per task or project: at most this many
 * revisions and this many bytes, whichever is reached first (the newest revision always stays).
 */
export const ARTIFACT_REVISIONS_KEPT = 60
export const ARTIFACT_HISTORY_MAX_BYTES = 128 * 1024 * 1024
/**
 * The most HTML one self-contained page may hold, so a page of real screenshots as `data:` pictures
 * opens. Raised from 2 MiB on 10 November 2026 (Max: a page of App captures did not load, and
 * nothing needed the lower cap; about 10 MB).
 */
export const ARTIFACT_SOURCE_MAX_BYTES = 10 * 1024 * 1024
export const ARTIFACT_SOURCE_TOO_LARGE = "An artifact page may hold at most 10 MiB of HTML"
/** Sharing capabilities are never evicted: refuse another share before losing an owner token. */
export const ARTIFACT_SHARES_MAX = 500
export const ARTIFACT_SHARES_MAX_BYTES = 512 * 1024
/** Standalone draft-to-implementation receipts retain their revisions without altering either source. */
export const ARTIFACT_ADOPTIONS_MAX = 512
export const ARTIFACT_ADOPTIONS_MAX_BYTES = 512 * 1024
/** Pictures one artifact preview folder keeps. */
export const SCREEN_ROWS_KEPT = 60
export const SCREEN_MAX_BYTES = 2 * 1024 * 1024
/** A task keeps its latest runs of evidence, and besides them the run that passed. */
export const EVIDENCE_RUNS_KEPT = 3
/** Records of one task's kept runs: a task with 187 pictures fits, and the page reads it in pages. */
export const EVIDENCE_ROWS_KEPT = 400
/** Markdown documents a capture reads to find the pictures they cite. */
export const SCREEN_REFERENCE_DOCS_KEPT = 60
/** A terminal output is kept whole up to this size, as text. */
export const EVIDENCE_OUTPUT_MAX_BYTES = 512 * 1024
export const THUMB_FILES_KEPT = 512
export const THUMB_CACHE_BYTES = 64 * 1024 * 1024
export const THUMB_MAX_BYTES = 512 * 1024
export const THUMB_QUEUE_KEPT = 64
export const VIEWING_FILES_KEPT = 500
export const PICKER_PENDING_MAX = 8
export const PICKER_SESSIONS_MAX = 200
export const PICKER_RECORD_MAX_BYTES = 64 * 1024
export const VIEWING_MAX_BYTES = 2 * 1024
/** Records processed before yielding startup reconciliation, never a user-run limit. */
export const RUNS_RECONCILE_BATCH = 8
export const RUNS_COMPLETED_KEPT = 20
export const RUNS_COMPLETED_DAYS = 14
export const RUNS_UNBOUND_FAILED_HOURS = 24
/** Small persisted lifecycle records are never read as terminal output. */
export const RUN_RECORD_MAX_BYTES = 64 * 1024
/** User-sent message files remain readable for this run's lifetime; refuse further uploads at the cap. */
export const RUN_MESSAGE_FILES_MAX_BYTES = 256 * 1024 * 1024
export const RUN_MESSAGE_BATCHES_MAX = 128
export const RUN_LEASES_MAX_BYTES = 64 * 1024
/** Generated inputs refuse growth at these bounds; active lead and helper references remain readable. */
export const RUN_BRIEF_FILES_KEPT = 1024
export const RUN_BRIEF_MAX_BYTES = 1024 * 1024
export const RUN_BRIEFS_MAX_BYTES = 64 * 1024 * 1024
/** Canonical lessons and derived indexes stop growing at these limits; saved lessons are retained. */
export const MEMORY_CATALOG_MAX_BYTES = 128 * 1024 * 1024
export const MEMORY_INDEX_MAX_BYTES = 64 * 1024 * 1024
export const MEMORY_INDEXES_MAX_BYTES = 256 * 1024 * 1024
export const MEMORY_ENGINE_DB_MAX_BYTES = 16 * 1024 * 1024
export const MEMORY_IDENTITY_MAX_BYTES = 8 * 1024 * 1024
export const MEMORY_ACTIVITY_MAX_BYTES = 32 * 1024
export const MEMORY_CONTEXT_MAX_BYTES = 16 * 1024
/** The keys of a task's captured lessons, each with the hash of its source text. */
export const MEMORY_CAPTURED_MAX_BYTES = 64 * 1024
/** Sessions served a lesson block: ids and times of the newest 500, about 600 bytes each at most. */
export const MEMORY_SESSIONS_KEPT = 500
export const MEMORY_SESSIONS_MAX_BYTES = 512 * 1024

/** The models an agent prints for its own providers, kept for the pickers: one small file, replaced on each read. */
export const MODEL_LISTS_MAX_BYTES = 256 * 1024
export const MODEL_LIST_IDS_MAX = 1000

/** The newest whole lines of `text` that fit in `maxBytes`; `text` itself when it already does. */
export function newestBytes(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text) <= maxBytes) return text
  const tail = Buffer.from(text).subarray(-maxBytes).toString("utf8")
  const cut = tail.indexOf("\n")
  // A cut inside a line drops that partial line; a single line longer than the cap is dropped whole.
  return cut === -1 ? "" : tail.slice(cut + 1)
}

/** The newest `max` lines of `text`; `text` itself when it has no more. */
export function newestLines(text: string, max: number): string {
  const lines = text.split("\n")
  const body = lines.at(-1) === "" ? lines.slice(0, -1) : lines
  if (body.length <= max) return text
  return `${body.slice(-max).join("\n")}\n`
}

/** The names to delete so that `max` remain: the oldest by modification time first. */
export function oldestBeyond(entries: { name: string; mtimeMs: number }[], max: number): string[] {
  if (entries.length <= max) return []
  const byAge = [...entries].sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name))
  return byAge.slice(0, entries.length - max).map((e) => e.name)
}

/** Keep the newest `max` files of a folder (those `match` accepts) through the harness's file system. */
export async function capFolder(
  ctx: FolderContext,
  dir: string,
  max: number,
  match: (name: string) => boolean = () => true,
): Promise<string[]> {
  const stat = ctx.fs.stat
  if (stat === undefined) return []
  const names = (await ctx.fs.readdir(dir).catch(() => [])).filter(match)
  if (names.length <= max) return []
  const entries: { name: string; mtimeMs: number }[] = []
  for (const name of names) {
    const s = await stat(join(dir, name)).catch(() => null)
    if (s !== null) entries.push({ name, mtimeMs: s.mtimeMs })
  }
  const drop = oldestBeyond(entries, max)
  for (const name of drop) await ctx.fs.remove(join(dir, name)).catch(() => {})
  return drop
}

/** The same through node's file system, for code that runs without a context. */
export function capFolderSync(
  dir: string,
  max: number,
  match: (name: string) => boolean = () => true,
): string[] {
  let names: string[]
  try {
    names = readdirSync(dir).filter(match)
  } catch {
    return []
  }
  if (names.length <= max) return []
  const entries: { name: string; mtimeMs: number }[] = []
  for (const name of names) {
    try {
      entries.push({ name, mtimeMs: statSync(join(dir, name)).mtimeMs })
    } catch {
      // gone meanwhile
    }
  }
  const drop = oldestBeyond(entries, max)
  for (const name of drop) {
    try {
      unlinkSync(join(dir, name))
    } catch {
      // gone meanwhile, or not ours to remove
    }
  }
  return drop
}

/**
 * Cut a log past `cap` bytes back to its newest lines (half of the cap, so it is not rewritten at
 * every line). The file is rewritten in place, so a process that holds it open for appending goes on.
 */
export function trimLogSync(path: string, cap = LOG_CAP_BYTES): boolean {
  try {
    if (statSync(path).size <= cap) return false
    writeFileSync(path, newestBytes(readFileSync(path, "utf8"), cap / 2))
    return true
  } catch {
    return false
  }
}
/** Native session ownership witnesses; live witnesses are never evicted to make room. */
export const NATIVE_SESSION_FILES_KEPT = 512
/** Latest successful native plan receipts, one local file per opted-in session. */
export const NATIVE_PLAN_FILES_KEPT = 512
export const NATIVE_PLAN_FILE_MAX_BYTES = 32 * 1024
/**
 * The usage count's index of transcripts (`usage/`, one file per transcript, named by its path's
 * hash): files kept newest first, a transcript whose index would pass the per-file cap is not
 * kept, and the folder is cut back to its byte cap, oldest transcript first. Entries of
 * transcripts untouched for longer than the longest range (90 days) go.
 */
export const USAGE_INDEX_FILES_KEPT = 4096
export const USAGE_INDEX_FILE_MAX_BYTES = 8 * 1024 * 1024
export const USAGE_INDEX_MAX_BYTES = 64 * 1024 * 1024
/** Provider exports are retained, never silently evicted; imports beyond these caps are refused. */
export const USAGE_IMPORT_ACCOUNT_MAX_BYTES = 8 * 1024 * 1024
export const USAGE_IMPORT_ACCOUNTS_MAX = 16
/**
 * A run's turn snapshots (`runs/<id>/turn-snapshots.json`, one tree id per finished turn): the newest
 * 100 are kept. Nothing is written into the person's repository: the snapshot objects live in the run's
 * own object store (`runs/<id>/turn-objects`), which goes with the run folder. A worktree with more
 * files than the file cap, a store past its byte cap, or a snapshot that runs past the time cap is
 * recorded as skipped with its reason instead of being read. A file over the size cap is not copied
 * into the store; its path, size and modification time are kept (at most 200 per snapshot) instead.
 */
export const TURN_SNAPSHOTS_KEPT = 100
export const TURN_SNAPSHOT_FILES_MAX = 50_000
export const TURN_SNAPSHOT_MS = 10_000
export const TURN_SNAPSHOT_FILE_MAX_BYTES = 2 * 1024 * 1024
export const TURN_SNAPSHOT_LARGE_LISTED = 200
export const TURN_STORE_MAX_BYTES = 256 * 1024 * 1024

/** Passive workflow edit history: active references are never evicted to admit another edit. */
export {
  WORKING_CAPTURE_MS,
  WORKING_CLOSED_KEEP_MS,
  WORKING_EVENT_PATHS,
  WORKING_EVENT_READ_BYTES,
  WORKING_EVENTS_MAX,
  WORKING_EVENTS_PER_TASK,
  WORKING_FILE_MAX_BYTES,
  WORKING_STORE_MAX_BYTES,
  WORKING_TASK_MAX_BYTES,
} from "./git/working-limits.ts"

/** Published GitHub notes: one replaceable offline copy, read only when About opens. */
export const RELEASE_NOTES_MAX_BYTES = 2 * 1024 * 1024
export const RELEASE_NOTES_KEPT = 100
