// `pull-request.json` in the task's runtime folder: the pull request's last known state. It began as
// the address the approval's click remembered; each read of the pull request through `gh` now keeps
// the rest (its number and state, the checks with their names and results, the threads that wait,
// whether changes were requested, when it was read). The App and `next` read this file for a shipped
// task; only a read of the pull request writes it.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"

export type PrCheckResult = "running" | "passed" | "failed"

/**
 * One check of the pull request. `detail` is the check's address when GitHub gave one, else its
 * outcome in words. `summary` is what a failed check's run says of itself (its output's title, else
 * the first line of its summary): absent until it was asked for, empty when GitHub had nothing.
 */
export type PrCheck = { name: string; result: PrCheckResult; detail: string; summary?: string }

/** The last word on a thread: who wrote it, when, and GitHub's id of it. */
export type PrLatest = {
  id: string
  by: string
  at: number
  /** The signed-in person wrote it: their own words never ask for them. */
  mine: boolean
  /** A bot (GitHub app) wrote it: bots' words never wake the agent. */
  bot?: true
}

/** A comment or review text on the pull request outside the code threads, by someone else. */
export type PrRemarkRow = { id: string; by: string; at: number; bot?: true }

/** The wake-up and the agent's watch name a reviewer's words by these keys, so each is told once. */
export const threadWordsKey = (thread: { id: string; latest: PrLatest | null }): string | null =>
  thread.latest === null ? null : `comment:thread:${thread.id}:${thread.latest.id}`
export const remarkKey = (id: string): string => `comment:remark:${id}`

/**
 * An unresolved review thread, as the card lists it: where it is, who asked, and the words.
 * `url` opens its first comment on GitHub; `latest` is the comment written last, so a reply that
 * comes after the person settled the thread is seen without anyone running the review.
 */
export type PrThreadRow = {
  id: string
  path: string
  line: number | null
  by: string
  text: string
  via: "github"
  url: string
  latest: PrLatest | null
  /**
   * A comment in it is by someone who cannot write to the repository (and is no installed app): the
   * thread is held. It does not wait on the person, does not wake the agent, and no agent-facing reply
   * carries its words until the person hands it over (`pr-hand.ts`); then it is an ordinary thread and
   * this is absent, until another such comment comes.
   */
  outside?: true
  /** With `outside`: the ids of the comments by people without write access, which a hand-over covers. */
  heldComments?: string[]
  /** With `outside`: who wrote the last of them, as the card names them. */
  heldBy?: string
  /** When the person handed this thread over: it was held. Read from `pull-request-handed.json`, never kept in the record. */
  handed?: number
}

/** A hand-over: when, and which outside comments the thread held then. */
export type PrHanded = { at: number; comments: string[] }

/** Whether each commenter of the pull request can write to the repository, asked once per person. */
export type PrAccess = Record<string, "write" | "none">

export type PrReviewerState = "asked" | "approved" | "changes" | "commented" | "dismissed"

/** Someone asked to review, or whose review is the latest of theirs. A person asked again is asked. */
export type PrReviewer = { name: string; state: PrReviewerState }

/** The header's numbers, as GitHub counts them. */
export type PrStats = { commits: number; files: number; additions: number; deletions: number }

export type PullRequestRecord = {
  url: string
  number: number | null
  state: "open" | "merged" | "closed"
  /** The pull request's head commit on GitHub. */
  head: string
  /** The branch it merges into. */
  base: string
  /** The branch it comes from. */
  branch: string
  checks: PrCheck[]
  threads: PrThreadRow[]
  /** Others' comments and review texts outside the threads; absent in a record read before they were kept. */
  remarks?: PrRemarkRow[]
  changesRequested: boolean
  /** GitHub's id of the review that asked for changes: one review is one event for the wake. */
  changesReview?: string
  /** The branch conflicts with its base: the pull request cannot merge as it is. */
  conflicting?: true
  /** Who was asked to review and who has. */
  reviewers: PrReviewer[]
  /** Null for a record read before GitHub's counts were kept. */
  stats: PrStats | null
  /** Who can write to the repository, for the threads' authors asked so far; absent until one was asked. */
  access?: PrAccess
  /** When `gh` was last asked; 0 for a record that holds only the address. */
  readAt: number
}

const FAILED = ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "STARTUP_FAILURE", "ACTION_REQUIRED"]

export type GhCheck = {
  status?: string
  conclusion?: string
  state?: string
  name?: string
  context?: string
  detailsUrl?: string
  targetUrl?: string
}

/** Control characters, line and paragraph breaks, zero-width and direction-changing characters. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed
const UNSAFE_IN_NAME = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g

/**
 * A check's name as the card and the agent's message may carry it: GitHub lets whoever writes a
 * workflow name it anything. The unsafe characters become spaces, runs of spaces become one, and at
 * most 80 characters stay.
 */
export function cleanCheckName(name: string): string {
  const clean = [...name.replace(UNSAFE_IN_NAME, " ").replace(/\s+/g, " ").trim()]
    .slice(0, 80)
    .join("")
    .trim()
  return clean === "" ? "unnamed check" : clean
}

/** What a check of GitHub's rollup says, in the three words the card uses. */
export function checkOf(c: GhCheck): PrCheck {
  const outcome = (c.conclusion || c.state || "").toUpperCase()
  const result: PrCheckResult = FAILED.includes(outcome)
    ? "failed"
    : outcome === "" || outcome === "PENDING" || outcome === "EXPECTED"
      ? "running"
      : "passed"
  const words =
    outcome === ""
      ? (c.status ?? "in progress").toLowerCase().replaceAll("_", " ")
      : outcome.toLowerCase().replaceAll("_", " ")
  return {
    name: cleanCheckName(c.name || c.context || ""),
    result,
    detail: c.detailsUrl || c.targetUrl || words,
  }
}

/** The id of the check run behind an Actions check's address (`…/actions/runs/9/job/12345`); null for any other. */
export function checkRunId(detail: string): number | null {
  const id = /\/actions\/runs\/\d+\/job\/(\d+)\/?$/.exec(detail)?.[1]
  return id === undefined ? null : Number(id)
}

export const recordPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "pull-request.json")

const PULL_NUMBER = /\/pull\/(\d+)\/?$/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const REVIEWER_STATES = ["asked", "approved", "changes", "commented", "dismissed"]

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

function remarkRows(value: unknown): PrRemarkRow[] {
  return rowsOf(
    value,
    (row): row is PrRemarkRow => isRecord(row) && typeof row.id === "string",
  ).map((r) => ({
    id: r.id,
    by: String(r.by ?? "someone"),
    at: typeof r.at === "number" ? r.at : 0,
    ...(r.bot === true ? { bot: true as const } : {}),
  }))
}

/** The remarks field, kept only when the record has some. */
const remarksField = (rows: PrRemarkRow[] | undefined): { remarks?: PrRemarkRow[] } =>
  rows === undefined || rows.length === 0 ? {} : { remarks: rows }

function statsOf(value: unknown): PrStats | null {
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

/** What the wake-up tells apart besides the head commit: the review that asked for changes, a conflict. Kept only when there is one. */
function wakeFields(from: { changesReview?: unknown; conflicting?: unknown }): {
  changesReview?: string
  conflicting?: true
} {
  const review = typeof from.changesReview === "string" && from.changesReview !== ""
  return {
    ...(review ? { changesReview: from.changesReview as string } : {}),
    ...(from.conflicting === true ? { conflicting: true as const } : {}),
  }
}

/** The rows of a list in the record that have what a reader needs; the rest are dropped. */
const rowsOf = <T>(value: unknown, keep: (row: unknown) => row is T): T[] =>
  Array.isArray(value) ? (value as unknown[]).filter(keep) : []

function checkRows(value: unknown): PrCheck[] {
  return rowsOf(
    value,
    (row): row is PrCheck =>
      isRecord(row) &&
      typeof row.name === "string" &&
      (row.result === "running" || row.result === "passed" || row.result === "failed"),
  ).map((c) => ({
    name: cleanCheckName(c.name),
    result: c.result,
    detail: String(c.detail ?? ""),
    ...(typeof c.summary === "string" ? { summary: c.summary } : {}),
  }))
}

function threadRows(value: unknown): PrThreadRow[] {
  return rowsOf(
    value,
    (row): row is PrThreadRow => isRecord(row) && typeof row.id === "string",
  ).map((t) => ({
    id: t.id,
    path: String(t.path ?? ""),
    line: typeof t.line === "number" ? t.line : null,
    by: String(t.by ?? "someone"),
    text: String(t.text ?? ""),
    via: "github" as const,
    url: typeof t.url === "string" ? t.url : "",
    latest: latestOf(t.latest),
    ...heldFields(t),
  }))
}

/** A held row's fields as the record keeps them: an outside row lists the comments that hold it. */
function heldFields(t: Record<string, unknown>): Partial<PrThreadRow> {
  if (t.outside !== true) return {}
  const ids = Array.isArray(t.heldComments)
    ? t.heldComments.filter((id): id is string => typeof id === "string")
    : []
  return {
    outside: true,
    heldComments: ids,
    ...(typeof t.heldBy === "string" ? { heldBy: t.heldBy } : {}),
  }
}

/**
 * A held row the person handed over is ordinary when the hand-over covers every outside comment it
 * holds; a later outside comment holds it again.
 */
function withHandOver(row: PrThreadRow, handed: Map<string, PrHanded>): PrThreadRow {
  const over = handed.get(row.id)
  if (row.outside !== true || over === undefined) return row
  if (!(row.heldComments ?? []).every((id) => over.comments.includes(id))) return row
  const { outside: _held, heldComments: _ids, heldBy: _by, ...ordinary } = row
  return { ...ordinary, handed: over.at }
}

function accessOf(value: unknown): PrAccess {
  if (!isRecord(value)) return {}
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, "write" | "none"] => entry[1] === "write" || entry[1] === "none",
    ),
  )
}

/** The access field, kept only when someone was asked. */
const accessField = (access: PrAccess | undefined): { access?: PrAccess } =>
  access === undefined || Object.keys(access).length === 0 ? {} : { access }

export const handedPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "pull-request-handed.json")

/**
 * The held threads the person handed to the agent, by GitHub's id, with when and the outside comments
 * the hand-over covers: only the person writes this file (`pr-hand.ts`), so a read of the pull request
 * never loses a hand-over it did not see.
 */
export async function readHanded(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  url: string,
): Promise<Map<string, PrHanded>> {
  const handed = new Map<string, PrHanded>()
  try {
    const kept = JSON.parse(await ctx.fs.readFile(handedPath(task))) as unknown
    if (!isRecord(kept) || kept.url !== url || !isRecord(kept.threads)) return handed
    for (const [id, over] of Object.entries(kept.threads)) {
      if (!isRecord(over) || typeof over.at !== "number" || !Array.isArray(over.comments)) continue
      const comments = over.comments.filter((c): c is string => typeof c === "string")
      handed.set(id, { at: over.at, comments })
    }
  } catch {
    // no hand-over yet
  }
  return handed
}

function reviewerRows(value: unknown): PrReviewer[] {
  return rowsOf(
    value,
    (row): row is PrReviewer =>
      isRecord(row) &&
      typeof row.name === "string" &&
      (REVIEWER_STATES as unknown[]).includes(row.state),
  ).map((r) => ({ name: r.name, state: r.state }))
}

/** The last known state; a file that holds only the address reads as an open pull request not yet read. */
export async function readPullRequestRecord(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<PullRequestRecord | null> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await ctx.fs.readFile(recordPath(task)))
  } catch {
    return null
  }
  if (!isRecord(parsed) || typeof parsed.url !== "string") return null
  const text = (key: string) => (typeof parsed[key] === "string" ? (parsed[key] as string) : "")
  const number =
    typeof parsed.number === "number"
      ? parsed.number
      : Number(PULL_NUMBER.exec(parsed.url)?.[1] ?? Number.NaN)
  const handed = await readHanded(ctx, task, parsed.url)
  // A thread the person handed over is an ordinary thread, until another outside comment comes.
  const threads = threadRows(parsed.threads).map((row) => withHandOver(row, handed))
  return {
    url: parsed.url,
    number: Number.isFinite(number) ? number : null,
    state:
      parsed.state === "merged" || parsed.state === "closed" || parsed.state === "open"
        ? parsed.state
        : "open",
    head: text("head"),
    base: text("base"),
    branch: text("branch"),
    checks: checkRows(parsed.checks),
    threads,
    ...remarksField(remarkRows(parsed.remarks)),
    changesRequested: parsed.changesRequested === true,
    ...wakeFields(parsed),
    reviewers: reviewerRows(parsed.reviewers),
    stats: statsOf(parsed.stats),
    ...accessField(accessOf(parsed.access)),
    readAt: typeof parsed.readAt === "number" ? parsed.readAt : 0,
  }
}

/** Write the whole record, keys in the plan's order. */
export async function writePullRequestRecord(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  record: PullRequestRecord,
): Promise<void> {
  await ctx.fs.mkdir(task.runtimeDir)
  const ordered: PullRequestRecord = {
    url: record.url,
    number: record.number,
    state: record.state,
    head: record.head,
    base: record.base,
    branch: record.branch,
    checks: record.checks,
    // The hand-over lives in its own file: the record keeps only who wrote the thread.
    threads: record.threads.map(({ handed: _handed, ...row }) => row),
    ...remarksField(record.remarks),
    changesRequested: record.changesRequested,
    ...wakeFields(record),
    reviewers: record.reviewers,
    stats: record.stats,
    ...accessField(record.access),
    readAt: record.readAt,
  }
  await ctx.fs.atomicWrite(recordPath(task), `${JSON.stringify(ordered, null, 2)}\n`)
}
