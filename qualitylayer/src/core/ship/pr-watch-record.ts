// `pull-request-watch.json` in the task's runtime folder, beside `pull-request.json`: where the
// agent's watch of its own pull request stands (`pr watch`), how many fix attempts it has used and
// what each was for. Only `pr watch` writes it; the App and a later run read it. It is a file of its
// own so a read of the pull request, which rewrites `pull-request.json` whole, never loses it.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import type { PrWatch, PrWatchState } from "./pr-words.ts"

/** Fix attempts per pull request. */
export const MAX_ATTEMPTS = 3

/** One attempt: what the agent was told to fix, and the pull request's head then. */
export type WatchAttempt = {
  n: number
  kind: "failing" | "conflict"
  at: number
  head: string
  failing: string[]
  files: string[]
}

export type WatchRecord = PrWatch & {
  /** When this round of watching began (after the last fix); the whole limit is counted from here. */
  started: number
  attempts: WatchAttempt[]
  /** The pull request's remarks (comments and review texts) the agent was already told of, by id. */
  told: string[]
}

/**
 * An agent mid-watch that has not written for this long is taken to have stopped: a fix and its
 * checks take a while, so the hour is generous, and the failing check asks for the person again after.
 */
export const WATCH_STALE_MS = 60 * 60_000

const STATES: PrWatchState[] = [
  "watching",
  "fixing",
  "resolving",
  "green",
  "gave-up",
  "person",
  "no-checks",
  "timed-out",
]

export const watchPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "pull-request-watch.json")

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []

const number = (value: unknown, otherwise = 0): number =>
  typeof value === "number" && Number.isFinite(value) ? value : otherwise

/** The watch as last written; null when there is none or the file is unreadable. */
export async function readWatch(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<WatchRecord | null> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await ctx.fs.readFile(watchPath(task)))
  } catch {
    return null
  }
  if (!isRecord(parsed) || typeof parsed.url !== "string") return null
  const state = STATES.find((s) => s === parsed.state)
  if (state === undefined) return null
  const attempts = Array.isArray(parsed.attempts)
    ? parsed.attempts.filter(isRecord).map(
        (a): WatchAttempt => ({
          n: number(a.n),
          kind: a.kind === "conflict" ? "conflict" : "failing",
          at: number(a.at),
          head: typeof a.head === "string" ? a.head : "",
          failing: strings(a.failing),
          files: strings(a.files),
        }),
      )
    : []
  return {
    url: parsed.url,
    state,
    attempt: Math.min(MAX_ATTEMPTS, Math.max(0, number(parsed.attempt))),
    max: MAX_ATTEMPTS,
    failing: strings(parsed.failing),
    base: typeof parsed.base === "string" ? parsed.base : "",
    files: strings(parsed.files),
    at: number(parsed.at),
    started: number(parsed.started),
    attempts,
    told: strings(parsed.told),
  }
}

export async function writeWatch(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  record: WatchRecord,
): Promise<void> {
  await ctx.fs.mkdir(task.runtimeDir)
  const ordered: WatchRecord = {
    url: record.url,
    state: record.state,
    attempt: record.attempt,
    max: record.max,
    failing: record.failing,
    base: record.base,
    files: record.files,
    at: record.at,
    started: record.started,
    attempts: record.attempts,
    told: record.told,
  }
  await ctx.fs.atomicWrite(watchPath(task), `${JSON.stringify(ordered, null, 2)}\n`)
}

/** An agent still at work shows only while it keeps writing; what it concluded stays. */
const inProgress = (state: PrWatchState): boolean =>
  state === "watching" || state === "fixing" || state === "resolving"

/**
 * The watch the App shows for this pull request: the one written for its address, without the
 * attempt history; an unfinished one older than `WATCH_STALE_MS` is not shown.
 */
export async function watchOf(ctx: Ctx, task: Task, url: string): Promise<PrWatch | null> {
  const record = await readWatch(ctx, task)
  if (record === null || record.url !== url) return null
  if (inProgress(record.state) && ctx.clock.now() - record.at > WATCH_STALE_MS) return null
  return {
    url: record.url,
    state: record.state,
    attempt: record.attempt,
    max: record.max,
    failing: record.failing,
    base: record.base,
    files: record.files,
    at: record.at,
  }
}
