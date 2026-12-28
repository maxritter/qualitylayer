// Runs a job on somebody else's page beside the App, and ends it when it takes too long or too much.
// At most two run at a time; the others wait, and their time counts from when they begin.

import { pathToFileURL } from "node:url"
import { Worker } from "node:worker_threads"
import { ok, type Result } from "../../ctx.ts"
import type { Jobs } from "./foreign-jobs.ts"
import { shareRefused } from "./refusal.ts"

declare const QUALITYLAYER_FOREIGN_WORKER: string

/** The largest shared page takes about a second here, and a gigabyte. */
export const FOREIGN_MS = 5000
/** For all of them together. */
const MEMORY_MAX = 2 * 1024 ** 3
const LOOK_MS = 25
/** How long a worker may take to begin on a computer that is busy. */
const START_MS = 30_000
/** How long the memory of an ended worker may take to come back before the next one starts. */
const FALL_MS = 1500
const WORKERS_MAX = 2
/** A page is looked at in several steps: a worker waits this long for the next one. */
const IDLE_MS = 10_000

type Answer = { ready: true } | { done: unknown } | { failed: true }
/** `again` ends it without an answer and lets it begin anew when there is room. */
type Running = { began: number; stop: (why: string) => void; again: () => void }

const running = new Set<Running>()
const waiting: (() => void)[] = []
const resting: { worker: Worker; timer: ReturnType<typeof setTimeout> }[] = []

/** `fresh`: it says when it is ready. */
function readyWorker(): { worker: Worker; fresh: boolean } {
  const rested = resting.pop()
  if (rested) {
    clearTimeout(rested.timer)
    rested.worker.ref()
    return { worker: rested.worker, fresh: false }
  }
  const worker = new Worker(
    typeof QUALITYLAYER_FOREIGN_WORKER === "string"
      ? new URL(QUALITYLAYER_FOREIGN_WORKER, pathToFileURL(Bun.main))
      : new URL("./foreign-worker.ts", import.meta.url),
  )
  return { worker, fresh: true }
}

/** Keeps a worker for the next job; neither it nor its timer keeps the process alive. */
function rest(worker: Worker): void {
  const timer = setTimeout(() => {
    resting.splice(
      resting.findIndex((each) => each.worker === worker),
      1,
    )
    void worker.terminate()
  }, IDLE_MS)
  timer.unref()
  worker.unref()
  resting.push({ worker, timer })
}

const TOO_MUCH = "QualityLayer stopped: this page needs more memory than it may take."
const UNREADABLE = "QualityLayer could not read this page."
const tooLong = (ms: number) =>
  `QualityLayer stopped: it could not read this page within ${ms / 1000} seconds.`

let looking: ReturnType<typeof setInterval> | undefined
/** What the program held when the jobs began, or less since. */
let held = 0
/** Until then nothing starts: a worker was ended, and its memory is not back yet. */
let fallsUntil = 0

const nowHeld = () => process.memoryUsage().rss

/**
 * Bun gives a worker no limit of its own, so the whole program is looked at while a job runs. An honest
 * page is done in a moment: the job that has run longest is the one that takes. The one beside it is
 * not to blame and begins again.
 */
function lookAtMemory(): void {
  const rss = nowHeld()
  held = Math.min(held, rss)
  const falling = fallsUntil > performance.now()
  if (falling && rss - held < MEMORY_MAX / 4) fallsUntil = 0
  if (fallsUntil <= performance.now()) next()
  if (running.size === 0 || falling || rss - held < MEMORY_MAX) return
  const [longest, ...others] = [...running].sort((a, b) => a.began - b.began)
  for (const other of others) other.again()
  longest?.stop(TOO_MUCH)
}

/** Ends a worker in the middle of its job. */
function endNow(worker: Worker): void {
  fallsUntil = performance.now() + FALL_MS
  void worker.terminate()
}

const hasRoom = () => running.size < WORKERS_MAX && fallsUntil <= performance.now()

/** Starts those that wait while there is room, and stops looking when nothing is left to do. */
function next(): void {
  while (waiting.length > 0 && hasRoom()) waiting.shift()?.()
  if (running.size > 0 || waiting.length > 0) return
  clearInterval(looking)
  looking = undefined
}

/** Looks from the first job that comes to the last one that is done. */
function watch(): void {
  if (looking !== undefined) return
  held = nowHeld()
  looking = setInterval(lookAtMemory, LOOK_MS)
}

function finish(job: Running): void {
  running.delete(job)
  next()
}

type Done<Job extends keyof Jobs> = Awaited<ReturnType<Jobs[Job]>>

/** What the job gives back, or a refusal when the page takes too long, too much, or cannot be read. */
export function runApart<Job extends keyof Jobs>(
  limitMs: number,
  job: Job,
  ...input: Parameters<Jobs[Job]>
): Promise<Result<Done<Job>>> {
  return new Promise((resolve) => {
    const start = () => {
      const { worker, fresh } = readyWorker()
      const settle = (after: () => void) => {
        clearTimeout(limit)
        worker.removeAllListeners()
        after()
        finish(own)
      }
      const stop = (why: string) =>
        settle(() => {
          endNow(worker)
          resolve(shareRefused("refused", why))
        })
      const again = () =>
        settle(() => {
          endNow(worker)
          waiting.push(start)
        })
      const own: Running = { began: performance.now(), stop, again }
      running.add(own)
      const within = (ms: number) => setTimeout(() => stop(tooLong(limitMs)), ms)
      let limit = within(fresh ? START_MS : limitMs)
      worker.on("error", () => stop(UNREADABLE))
      worker.on("message", (answer: Answer) => {
        if ("ready" in answer) {
          clearTimeout(limit)
          limit = within(limitMs)
          return
        }
        if ("failed" in answer) return stop(UNREADABLE)
        settle(() => {
          rest(worker)
          resolve(ok(answer.done as Done<Job>))
        })
      })
      worker.postMessage({ job, input })
    }
    waiting.push(start)
    watch()
    next()
  })
}

export const onForeignPage = <Job extends keyof Jobs>(
  job: Job,
  ...input: Parameters<Jobs[Job]>
): Promise<Result<Done<Job>>> => runApart(FOREIGN_MS, job, ...input)

/** The same for reading a page as it arrived, which has refusals of its own. */
export async function readForeign(html: string): Promise<ReturnType<Jobs["read"]>> {
  const answer = await onForeignPage("read", html)
  return answer.ok ? answer.data : answer
}
