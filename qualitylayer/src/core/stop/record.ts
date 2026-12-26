// What QualityLayer recorded of a stop's page: which version it saw and on which code it was drawn,
// and the versions the person approved or sent back, each with a packed copy to compare with. It
// lives in the task's runtime folder; nothing here holds a stop.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { changedSince, codeAt, type PageCode } from "./code-files.ts"
import { copyIsWhole, digestOfCopy, readCopy } from "./kept-file.ts"
import { stopPageName } from "./names.ts"
import { readStopPage, type StopPageFile } from "./page.ts"
import type { Stop } from "./stops.ts"

/** The two versions of a page that are kept: the approved one, and the one last sent back. */
const KEPT_COPIES = ["approved", "seen"] as const
export type KeptCopy = (typeof KEPT_COPIES)[number]
export const isKeptCopy = (value: unknown): value is KeptCopy =>
  (KEPT_COPIES as readonly unknown[]).includes(value)

/**
 * `digest`: the version of the page. `copy`: whether that version itself could be kept; without it there
 * is nothing to compare with. `copyDigest`: the kept file's own, absent on one kept before it was taken.
 */
type Kept = { digest: string; at: number; copy: boolean; copyDigest?: string }

/** The version a command last saw; none of it while the page was only shown and decided on. */
type Stamped = {
  digest: string
  /** When this version was drawn. */
  at: number
  /** The code it was drawn on; null before a build. */
  code: PageCode | null
}

type StopPageRecord = { file: string } & Partial<Stamped> & Partial<Record<KeptCopy, Kept>>

type Records = Record<string, StopPageRecord>
type At = Pick<Task, "runtimeDir">

const recordPath = (task: At) => join(task.runtimeDir, "stop-pages.json")
const copyPath = (task: At, stop: string, copy: KeptCopy) =>
  join(task.runtimeDir, "stop-pages", `${stopPageName(stop)}.${copy}.html`)

async function readRecords(ctx: Ctx, task: At): Promise<Records> {
  try {
    const parsed: unknown = JSON.parse(await ctx.fs.readFile(recordPath(task)))
    return typeof parsed === "object" && parsed !== null ? (parsed as Records) : {}
  } catch {
    return {}
  }
}

export const readStopRecord = async (
  ctx: Ctx,
  task: At,
  stop: string,
): Promise<StopPageRecord | null> => (await readRecords(ctx, task))[stop] ?? null

async function change(
  ctx: Ctx,
  task: At,
  stop: string,
  next: (before: StopPageRecord | null) => StopPageRecord,
): Promise<void> {
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.withLock(join(task.runtimeDir, "stop-pages.lock"), async () => {
    const records = await readRecords(ctx, task)
    const record = next(records[stop] ?? null)
    await ctx.fs.atomicWrite(
      recordPath(task),
      `${JSON.stringify({ ...records, [stop]: record })}\n`,
    )
  })
}

const sameVersion = (record: StopPageRecord | null, page: StopPageFile): boolean =>
  record !== null && record.digest === page.digest && record.at === page.drawnAt

/** Record the page as it stands now, once per version: with the code it was drawn on. */
export async function stampStopPage(
  ctx: Ctx,
  task: Task,
  stop: Stop,
): Promise<StopPageFile | null> {
  const page = await readStopPage(ctx, task, stop.id)
  if (page !== null && !sameVersion(await readStopRecord(ctx, task, stop.id), page)) {
    const code = stop.built ? await codeAt(ctx, task, page.drawnAt) : null
    await change(ctx, task, stop.id, (before) => ({
      ...before,
      file: page.file,
      digest: page.digest,
      at: page.drawnAt,
      code,
    }))
  }
  return page
}

/**
 * The page as it is now stands for the version stamped before it: written by hand, not drawn again. The
 * same bytes written once more count too, since their file is newer.
 */
export async function carryStamp(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  before: StopPageFile,
): Promise<void> {
  const page = await readStopPage(ctx, task, stop.id)
  if (page === null || (page.digest === before.digest && page.drawnAt === before.drawnAt)) return
  await change(ctx, task, stop.id, (record) =>
    record === null || !sameVersion(record, before)
      ? { ...record, file: page.file }
      : { ...record, file: page.file, digest: page.digest, at: page.drawnAt },
  )
}

/** The task's files that changed after this page was drawn; null while it is current. */
export async function pageOlderThan(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  page: StopPageFile,
): Promise<string[] | null> {
  if (!stop.built) return null
  const record = await readStopRecord(ctx, task, stop.id)
  const code = sameVersion(record, page)
    ? (record?.code ?? null)
    : await codeAt(ctx, task, page.drawnAt)
  return changedSince(ctx, task, code)
}

const copyOf = (html: string | null): Pick<Kept, "copy" | "copyDigest"> =>
  html === null ? { copy: false } : { copy: true, copyDigest: digestOfCopy(html) }

/**
 * Keep the version the person decided on: `html` is the page as they read it, packed and filled in,
 * or null where it could not be packed. The copy is written first, so the record never names one
 * that is not there.
 */
export async function keepPageCopy(
  ctx: Ctx,
  task: At,
  stop: string,
  kept: { copy: KeptCopy; file: string; digest: string; html: string | null },
): Promise<void> {
  if (kept.html !== null) {
    await ctx.fs.mkdir(join(task.runtimeDir, "stop-pages"))
    await ctx.fs.atomicWrite(copyPath(task, stop, kept.copy), kept.html)
  }
  await change(ctx, task, stop, (before) => ({
    ...(before ?? { file: kept.file }),
    [kept.copy]: { digest: kept.digest, at: ctx.clock.now(), ...copyOf(kept.html) },
  }))
}

/** The person decided without a page: an earlier round's version is not what they decided on. */
export async function forgetPageCopy(
  ctx: Ctx,
  task: At,
  stop: string,
  copy: KeptCopy,
): Promise<void> {
  if ((await readStopRecord(ctx, task, stop))?.[copy] === undefined) return
  await change(ctx, task, stop, (before) => {
    const { [copy]: _forgotten, ...kept } = before ?? { file: "" }
    return kept
  })
}

const keptCopies = (record: StopPageRecord | null): KeptCopy[] =>
  KEPT_COPIES.filter((copy) => record?.[copy]?.copy === true).sort(
    (a, b) => (record?.[b]?.at ?? 0) - (record?.[a]?.at ?? 0),
  )

/** The newest kept copy that reads other than the page does now; null when there is none. */
export async function earlierCopy(
  ctx: Ctx,
  task: At,
  stop: string,
  digest: string | null,
): Promise<KeptCopy | null> {
  const record = await readStopRecord(ctx, task, stop)
  for (const copy of keptCopies(record)) {
    const kept = record?.[copy]
    if (kept === undefined || kept.digest === digest) continue
    if (await copyIsWhole(ctx, copyPath(task, stop, copy), kept.copyDigest)) return copy
  }
  return null
}

/**
 * The kept version itself; null where none could be kept, whatever an earlier decision left there, and
 * where its file is gone or damaged.
 */
export async function readPageCopy(
  ctx: Ctx,
  task: At,
  stop: string,
  copy: KeptCopy,
): Promise<string | null> {
  const kept = (await readStopRecord(ctx, task, stop))?.[copy]
  return kept?.copy === true ? readCopy(ctx, copyPath(task, stop, copy), kept.copyDigest) : null
}
