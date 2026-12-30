// `pull-request.json` in the task's runtime folder: the pull request's last known state. It began as
// the address the approval's click remembered; each read of the pull request through `gh` now keeps
// the rest (its number and state, the checks with their names and results, the threads that wait,
// whether changes were requested, when it was read). The App and `next` read this file for a shipped
// task; only a read of the pull request writes it.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { requestNumber } from "../integrations/review-destination.ts"
import type { Task } from "../task/store.ts"
import { readGates, readHanded, readHold } from "./pr-record-beside.ts"
import {
  accessOf,
  isRecord,
  remarkRows,
  reviewerRows,
  rowsOf,
  statsOf,
  threadRows,
} from "./pr-record-rows.ts"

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

/**
 * A comment or review text on the pull request outside the code threads, by someone else. Held like a
 * thread while it is by someone who cannot write to the repository (`outside`): the card then shows its
 * first words, and `handed` is when the person handed it over.
 */
export type PrRemarkRow = {
  id: string
  by: string
  at: number
  bot?: true
  outside?: true
  text?: string
  url?: string
  /** With `outside`: its own mark (`heldMark`), which a hand-over covers. */
  heldComments?: string[]
  handed?: number
}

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
  url: string
  latest: PrLatest | null
  /**
   * A comment in it is by someone who cannot write to the repository (and is no installed app): the
   * thread is held. It does not wait on the person, does not wake the agent, and no agent-facing reply
   * carries its words until the person hands it over (`pr-hand.ts`); then it is an ordinary thread and
   * this is absent, until another such comment comes.
   */
  outside?: true
  /** With `outside`: the marks (`heldMark`) of the comments by people without write access, which a hand-over covers. */
  heldComments?: string[]
  /** With `outside`: who wrote the last of them, as the card names them. */
  heldBy?: string
  /** When the person handed this thread over: it was held. Read from `pull-request-handed.json`, never kept in the record. */
  handed?: number
}

/** A hand-over: when, and the marks of the outside comments held then. */
export type PrHanded = { at: number; comments: string[] }

/** Whether each commenter of the pull request can write to the repository, asked once per person. */
export type PrAccess = Record<string, "write" | "none">

/** `lapsed`: the reviewer had approved, and a push took that away. */
export type PrReviewerState =
  | "asked"
  | "approved"
  | "changes"
  | "commented"
  | "dismissed"
  | "lapsed"

/** What a gate the factory declares (`pr.watch.gates`) last answered, and for which commit. */
export type PrGate = {
  id: string
  name: string
  after: "builds" | "merge"
  /** `person`: only the person can get it further, and `reason` says how. */
  state: "waiting" | "passed" | "failed" | "person"
  reason: string
  /** On `failed`: the end of what the command printed. */
  log?: string
  commit: string
  /** When it was first asked for this commit; 0 before its turn. */
  since: number
}

/** The request is on hold: nothing asks, wakes the agent or merges until it is lifted. */
export type PrHold = { reason: string; by: "person" | "agent"; at: number }

/** Someone asked to review, or whose review is the latest of theirs. A person asked again is asked. */
export type PrReviewer = { name: string; state: PrReviewerState }

/** The header's numbers, as GitHub counts them. */
export type PrStats = { commits: number; files: number; additions: number; deletions: number }

/** The title and description as they stand on GitHub, edits made there included. */
export type PrText = { title: string; body: string }

export type PullRequestRecord = {
  url: string
  number: number | null
  /** Absent in a record read before it was kept. */
  text?: PrText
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
  /** Why it cannot merge yet, in the host's own words; Bitbucket says so. */
  vetoes?: string[]
  /** The commit the merge made. */
  mergeCommit?: string
  /** The factory's own gates; absent when it declares none. Read from `pull-request-gates.json`, never kept in the record. */
  gates?: PrGate[]
  /** Read from `pull-request-hold.json`, never kept in the record. */
  hold?: PrHold
  /** Why the last read did not work; the rest is from the read before it. */
  unread?: string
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

/** The remarks field, kept only when the record has some. */
const remarksField = (rows: PrRemarkRow[] | undefined): { remarks?: PrRemarkRow[] } =>
  rows === undefined || rows.length === 0
    ? {}
    : { remarks: rows.map(({ handed: _handed, ...row }) => row) }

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

/**
 * When a held row was handed over: the hand-over covers every outside comment it holds. A later or an
 * edited one is not covered, nor is a row of an older version that names none.
 */
function handedAt(
  row: PrThreadRow | PrRemarkRow,
  handed: Map<string, PrHanded>,
): number | undefined {
  const over = handed.get(row.id)
  const held = row.heldComments ?? []
  if (row.outside !== true || over === undefined || held.length === 0) return undefined
  return held.every((mark) => over.comments.includes(mark)) ? over.at : undefined
}

/** A held thread the person handed over is an ordinary one, until another outside comment comes. */
function withHandOver(row: PrThreadRow, handed: Map<string, PrHanded>): PrThreadRow {
  const at = handedAt(row, handed)
  if (at === undefined) return row
  const { outside: _held, heldComments: _ids, heldBy: _by, ...ordinary } = row
  return { ...ordinary, handed: at }
}

/** A held remark the person handed over is an ordinary one, until it is edited. */
function remarkWithHandOver(row: PrRemarkRow, handed: Map<string, PrHanded>): PrRemarkRow {
  const at = handedAt(row, handed)
  if (at === undefined) return row
  const { outside: _held, text: _text, url: _url, heldComments: _marks, ...ordinary } = row
  return { ...ordinary, handed: at }
}

const textField = (value: unknown): { text?: PrText } =>
  isRecord(value) && typeof value.title === "string" && typeof value.body === "string"
    ? { text: { title: value.title, body: value.body } }
    : {}

/** The access field, kept only when someone was asked. */
const accessField = (access: PrAccess | undefined): { access?: PrAccess } =>
  access === undefined || Object.keys(access).length === 0 ? {} : { access }

/** What the watch of a host adds to the record, each kept only when there is some. */
function watchedFields(from: Record<string, unknown>): Partial<PullRequestRecord> {
  const vetoes = rowsOf(from.vetoes, (veto): veto is string => typeof veto === "string")
  return {
    ...(vetoes.length > 0 ? { vetoes } : {}),
    ...(typeof from.mergeCommit === "string" ? { mergeCommit: from.mergeCommit } : {}),
    ...(typeof from.unread === "string" ? { unread: from.unread } : {}),
  }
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
  const number = typeof parsed.number === "number" ? parsed.number : requestNumber(parsed.url)
  const handed = await readHanded(ctx, task, parsed.url)
  // A thread the person handed over is an ordinary thread, until another outside comment comes or one is edited.
  const threads = threadRows(parsed.threads).map((row) => withHandOver(row, handed))
  const remarks = remarkRows(parsed.remarks).map((row) => remarkWithHandOver(row, handed))
  const hold = await readHold(ctx, task, parsed.url)
  const gates = await readGates(ctx, task, parsed.url)
  return {
    url: parsed.url,
    number,
    ...textField(parsed.text),
    state:
      parsed.state === "merged" || parsed.state === "closed" || parsed.state === "open"
        ? parsed.state
        : "open",
    head: text("head"),
    base: text("base"),
    branch: text("branch"),
    checks: checkRows(parsed.checks),
    threads,
    ...(remarks.length > 0 ? { remarks } : {}),
    changesRequested: parsed.changesRequested === true,
    ...wakeFields(parsed),
    ...watchedFields(parsed),
    ...(hold === null ? {} : { hold }),
    ...(gates.length > 0 ? { gates } : {}),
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
    ...(record.text !== undefined ? { text: record.text } : {}),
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
    ...watchedFields(record),
    reviewers: record.reviewers,
    stats: record.stats,
    ...accessField(record.access),
    readAt: record.readAt,
  }
  await ctx.fs.atomicWrite(recordPath(task), `${JSON.stringify(ordered, null, 2)}\n`)
}
