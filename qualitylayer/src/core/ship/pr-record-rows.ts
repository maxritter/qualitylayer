// Reading `pull-request.json`'s lists and fields back: each keeps the rows that have what a reader
// needs and drops the rest, so a file written by an older version still reads.

import type {
  PrAccess,
  PrGate,
  PrLatest,
  PrRemarkRow,
  PrReviewer,
  PrStats,
  PrThreadRow,
} from "./pr-record.ts"

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const REVIEWER_STATES = ["asked", "approved", "changes", "commented", "dismissed", "lapsed"]
const GATE_STATES = ["waiting", "passed", "failed", "person"]

/** The rows of a list in the record that have what a reader needs; the rest are dropped. */
export const rowsOf = <T>(value: unknown, keep: (row: unknown) => row is T): T[] =>
  Array.isArray(value) ? (value as unknown[]).filter(keep) : []

function latestOf(value: unknown): PrLatest | null {
  if (!isRecord(value) || typeof value.id !== "string") return null
  return {
    id: value.id,
    by: String(value.by ?? "someone"),
    at: typeof value.at === "number" ? value.at : 0,
    mine: value.mine === true,
    ...(value.bot === true ? { bot: true as const } : {}),
  }
}

export function remarkRows(value: unknown): PrRemarkRow[] {
  return rowsOf(
    value,
    (row): row is PrRemarkRow => isRecord(row) && typeof row.id === "string",
  ).map((r) => ({
    id: r.id,
    by: String(r.by ?? "someone"),
    at: typeof r.at === "number" ? r.at : 0,
    ...(r.bot === true ? { bot: true as const } : {}),
    ...(r.outside === true
      ? {
          outside: true as const,
          text: String(r.text ?? ""),
          url: String(r.url ?? ""),
          heldComments: heldMarks(r.heldComments),
        }
      : {}),
  }))
}

export function gateRows(value: unknown): PrGate[] {
  return rowsOf(
    value,
    (row): row is PrGate =>
      isRecord(row) &&
      [row.id, row.name].every((word) => typeof word === "string") &&
      ["builds", "merge"].includes(String(row.after)) &&
      GATE_STATES.includes(String(row.state)),
  ).map(({ id, name, after, state, reason, log, commit, since }) => ({
    id,
    name,
    after,
    state,
    reason: String(reason ?? ""),
    ...(typeof log === "string" ? { log } : {}),
    commit: String(commit ?? ""),
    since: typeof since === "number" ? since : 0,
  }))
}

export function statsOf(value: unknown): PrStats | null {
  if (!isRecord(value)) return null
  const n = (key: string) => (typeof value[key] === "number" ? (value[key] as number) : null)
  const [commits, files, additions, deletions] = [
    n("commits"),
    n("files"),
    n("additions"),
    n("deletions"),
  ]
  return commits === null || files === null || additions === null || deletions === null
    ? null
    : { commits, files, additions, deletions }
}

export function threadRows(value: unknown): PrThreadRow[] {
  return rowsOf(
    value,
    (row): row is PrThreadRow => isRecord(row) && typeof row.id === "string",
  ).map((t) => ({
    id: t.id,
    path: String(t.path ?? ""),
    line: typeof t.line === "number" ? t.line : null,
    by: String(t.by ?? "someone"),
    text: String(t.text ?? ""),
    url: typeof t.url === "string" ? t.url : "",
    latest: latestOf(t.latest),
    ...heldFields(t),
  }))
}

/** The marks of the comments that hold a row (`heldMark`). */
const heldMarks = (value: unknown): string[] =>
  rowsOf(value, (mark): mark is string => typeof mark === "string")

/** A held row's fields as the record keeps them: an outside row lists the comments that hold it. */
function heldFields(t: Record<string, unknown>): Partial<PrThreadRow> {
  if (t.outside !== true) return {}
  return {
    outside: true,
    heldComments: heldMarks(t.heldComments),
    ...(typeof t.heldBy === "string" ? { heldBy: t.heldBy } : {}),
  }
}

export function accessOf(value: unknown): PrAccess {
  if (!isRecord(value)) return {}
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, "write" | "none"] => entry[1] === "write" || entry[1] === "none",
    ),
  )
}

export function reviewerRows(value: unknown): PrReviewer[] {
  return rowsOf(
    value,
    (row): row is PrReviewer =>
      isRecord(row) &&
      typeof row.name === "string" &&
      (REVIEWER_STATES as unknown[]).includes(row.state),
  ).map((r) => ({ name: r.name, state: r.state }))
}
