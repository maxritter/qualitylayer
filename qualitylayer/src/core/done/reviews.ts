// The records of the reviewers `done` hands out: what each was given, the lines it wrote and how it
// ended. A verdict counts for the words of a point and for the files as they were handed out, whatever
// is committed meanwhile. What changed since is the agent's to prove; the person reads which files it was.

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { byCode } from "../code-order.ts"
import { agentControlPaths } from "../code-quality/scanners/agent-controls.ts"
import { type DonePoint, doneMeansOf } from "../docs/done-means.ts"
import { fileRevision } from "../git/entry-revision.ts"
import { secondCode } from "../git/second-code.ts"
import { buildOwnPaths, taskFiles } from "../git/task-change.ts"
import { BUILT_HERE } from "../pages/lanes.ts"
import { SENSITIVE_REVIEW_PATH } from "../review-modes.ts"
import type { Task } from "../task/store.ts"
import type { VerdictEntry } from "../verdicts.ts"
import { readAllVerdictEntries, verdictsPath } from "../verdicts-read.ts"

/** The reviewers QualityLayer keeps the verdicts of itself. */
export type OwnSeat = "independent" | "security"

/** Every file of the change with what it holds; one that was deleted reads `missing`. */
export type Files = Record<string, string>

export type Review = {
  id: string
  seat: OwnSeat
  /** The how-manieth look of this seat, from 1. */
  round: number
  at: number
  /** The id its helper reports progress under. */
  helper: string
  /** What it was given to read: on a second look, the files it was not given keep what was read before. */
  files: Files
  points: { n: number; outcome: string }[]
  /** A second look: what failed before, in the words that said so. */
  again?: string[]
}

export { BUILT_HERE }

/** How a reviewer ended, with the files as they were then. */
export type Ended = {
  result: "pass" | "fail"
  judge: string
  at: number
  files: Files
  /** Its answer in full, in the task folder. */
  answer?: string
  /** Until version 17: 16.2 kept an answer it could not sort. */
  unread?: true
}

const reviewsPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "reviews.json")
const endedPath = (task: Pick<Task, "runtimeDir">, id: string) =>
  verdictsPath(task, id).replace(/\.jsonl$/, ".done.json")

const readJson = async <T>(ctx: Ctx, path: string, none: T): Promise<T> => {
  try {
    return JSON.parse(await ctx.fs.readFile(path)) as T
  } catch {
    return none
  }
}

export const readReviews = (ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<Review[]> =>
  readJson<Review[]>(ctx, reviewsPath(task), [])

export async function keepReviews(ctx: Ctx, task: Task, added: readonly Review[]): Promise<void> {
  const path = reviewsPath(task)
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.withLock(`${path}.lock`, async () => {
    const all = [...(await readReviews(ctx, task)), ...added]
    await ctx.fs.atomicWrite(path, `${JSON.stringify(all)}\n`)
  })
}

const failsIn = async (ctx: Ctx, task: Pick<Task, "runtimeDir">, id: string) =>
  (await readAllVerdictEntries(ctx, task, id)).some(({ verdict }) => verdict === "fail")

/** How a review ended; null while nobody gave a verdict. */
export async function readEnded(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  id: string,
): Promise<Ended | null> {
  const ended = await readJson<Ended | null>(ctx, endedPath(task, id), null)
  return ended?.unread && !(await failsIn(ctx, task, id)) ? null : ended
}

/** Until version 17: whether the review ended in 16.2 with an answer that held no verdict. */
export const endedWithoutVerdict = async (
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  id: string,
): Promise<boolean> =>
  (await readJson<Ended | null>(ctx, endedPath(task, id), null))?.unread === true &&
  (await readEnded(ctx, task, id)) === null

export const keepEnded = (ctx: Ctx, task: Task, id: string, ended: Ended): Promise<void> =>
  ctx.fs.atomicWrite(endedPath(task, id), `${JSON.stringify(ended)}\n`)

/** The change as it stands: committed since the base, in the working tree, and in a second repository. */
export async function filesNow(ctx: Ctx, task: Task): Promise<Files> {
  const own = (await buildOwnPaths(ctx, task)) ?? (await taskFiles(ctx, task)).own
  const files: Files = {}
  for (const path of own.sort(byCode))
    files[path] = await fileRevision(ctx, join(task.repoRoot, path))
  return { ...files, ...(await secondCode(ctx, task)) }
}

/** The files that hold something else than then, are new, or are no longer part of the change. */
export const movedFiles = (then: Files, now: Files): string[] =>
  [...new Set([...Object.keys(then), ...Object.keys(now)])]
    .filter((path) => then[path] !== now[path])
    .sort(byCode)

const TESTS = /(^|\/)(tests?|__tests__|specs?)\/|[._](test|spec)s?\.[^/]+$|(^|\/)test_[^/]+$/i
/** .NET and JVM projects name tests `FooTests.cs` in `Foo.Tests/`; case kept, so `contests/` is not one. */
const TESTS_CASED = /Tests\/|(?:Tests?\.[^/]+$)/
/** Text and pictures: what else stands under `docs/` (a site, its functions) runs. */
const DOCS =
  /\.(md|mdx|rst|adoc)$|(^|\/)docs\/.*\.(txt|png|jpe?g|gif|webp|avif|svg|pdf)$|(^|\/)(readme|changelog|changes|licen[cs]e|notice|authors)[^/]*\.txt$/i
/** Named like a text, and read by a build or an installer. */
const BUILD_TEXT =
  /(^|\/)([^/]*(requirements|constraints)[^/]*|requirements\/[^/]+|CMakeLists)\.txt$/i

/** Tests and docs, which a reviewer may add and which run nothing. What steers an agent is no doc. */
export const besideCode = (path: string): boolean =>
  [TESTS, TESTS_CASED, DOCS].some((kind) => kind.test(path)) &&
  !BUILD_TEXT.test(path) &&
  agentControlPaths([path]).length === 0

/** A place somebody else always reads, whatever kind of file stands there. */
export const sensitivePath = (path: string): boolean =>
  SENSITIVE_REVIEW_PATH.test(path) || agentControlPaths([path]).length > 0

/**
 * Whether a finding is about security, whoever has it: its reviewer says so (`bug security …`), or it is in
 * a sensitive place. A pull request, which others may read before the fix, then only counts it.
 */
export const aboutSecurity = (seat: OwnSeat, text: string): boolean =>
  seat === "security" ||
  /^\W*(?:(?:critical|high|medium|low|info)\s+)?security\b/i.test(text) ||
  text.split(/[\s`"():,]+/).some((word) => /[/.]\w/.test(word) && sensitivePath(word))

/**
 * What the independent reviewer fails has to be fixed; of the security review's, critical and high. The
 * others are shown (smaller.ts). `Low-level …` is a word and no rating.
 */
export const isSmall = (seat: OwnSeat, text: string): boolean =>
  seat === "security" && /^\W*(?:medium|low|info)(?![\w-])/i.test(text)

/**
 * Whether what a reviewer found is still as it read it: no file it names holds anything else since. One that
 * names no file of the change is over once any code moved.
 */
export function stands(text: string, then: Files, now: Files): boolean {
  const moved = movedFiles(then, now)
  const named = Object.keys({ ...then, ...now }).filter((path) => text.includes(path))
  return named.length > 0 ? !named.some((path) => moved.includes(path)) : moved.every(besideCode)
}

const plain = (text: string): string => text.replace(/\s+/g, " ").trim()

/** One thing a reviewer wants changed. */
export type Finding = { id: string; text: string; point?: number }

/** What fails in a reviewer's lines, each under an id that stays while its words do. */
export function findingsOf(seat: OwnSeat, entries: readonly VerdictEntry[]): Finding[] {
  return entries.flatMap((entry): Finding[] => {
    if (entry.verdict !== "fail" && entry.verdict !== "missing") return []
    const point = /^done:(\d+)$/.exec(entry.item)?.[1]
    if (point !== undefined)
      return [{ id: `point:${point}`, text: entry.text, point: Number(point) }]
    if (isSmall(seat, entry.text)) return []
    const id = createHash("sha256").update(plain(entry.text)).digest("hex").slice(0, 8)
    return [{ id: `finding:${id}`, text: entry.text }]
  })
}

/** What the reviewers said of each point, the latest last; `self` where the session read its own work. */
export async function pointVerdicts(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<{ n: number; outcome: string; entry: VerdictEntry; files: Files; self: boolean }[]> {
  const said = []
  for (const review of (await readReviews(ctx, task)).filter(
    ({ seat }) => seat === "independent",
  )) {
    const ended = await readEnded(ctx, task, review.id)
    if (ended === null) continue
    const lines = await readAllVerdictEntries(ctx, task, review.id)
    const how = { files: ended.files, self: ended.judge === BUILT_HERE }
    for (const { n, outcome } of review.points) {
      const entry = lines.find(({ item }) => item === `done:${n}`)
      if (entry !== undefined) said.push({ n, outcome, entry, ...how })
    }
  }
  return said
}

/** The points no reviewer was given in these words. */
export async function newPoints(ctx: Ctx, task: Task): Promise<DonePoint[]> {
  const given = new Set(
    (await readReviews(ctx, task)).flatMap(({ points }) =>
      points.map(({ n, outcome }) => `${n}\n${outcome}`),
    ),
  )
  return (await doneMeansOf(ctx, task)).filter(({ n, outcome }) => !given.has(`${n}\n${outcome}`))
}
