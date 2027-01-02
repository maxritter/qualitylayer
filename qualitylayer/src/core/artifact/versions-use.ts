// "Use this version" and its Undo, and what every other write of a file makes of its versions. The caller
// holds the workspace's lock.

import { ARTIFACT_SOURCE_MAX_BYTES } from "../home-caps.ts"
import { STORAGE_TAG } from "./pack-assets.ts"
import {
  type At,
  byYou,
  historyOf,
  keepAsItStands,
  keepVersion,
  packed,
  rowOf,
} from "./versions-keep.ts"
import { freeName, movingPage, settle } from "./versions-names.ts"
import {
  keepTexts,
  look,
  readIndex,
  requireIntact,
  textOf,
  writeHistory,
  writeIndex,
} from "./versions-store.ts"
import { checkedPath, sourceRevision } from "./workspace.ts"

/** The version that holds what is about to be written over; it is made where none does. */
async function versionNow(at: At, html: string) {
  const { ctx, home } = at
  const revision = sourceRevision(html)
  const page = await packed(at, html)
  const whole = page && look(page)
  const { id, history } = await historyOf(at)
  for (const row of history.rows.toReversed()) {
    if (row.revision !== revision || row.whole !== whole) continue
    const intact = await requireIntact(ctx, home, id, row).catch(() => "damaged")
    if (!intact) return row.id
  }
  await keepAsItStands(at)
  const last = (await historyOf(at)).history.rows.at(-1)
  return last?.revision === revision ? last.id : undefined
}

/** A version's source to write: with its own styles and pictures in it where the folder has others now. */
export async function usable(at: At, { html, page }: { html: string; page: string | null }) {
  if (page === null) return html
  const now = await packed(at, html)
  if (now !== undefined && look(now) === look(page)) return html
  const own = page.replace(`<meta charset="utf-8">${STORAGE_TAG}`, "").replace(STORAGE_TAG, "")
  if (Buffer.byteLength(own) > ARTIFACT_SOURCE_MAX_BYTES)
    throw new Error(
      "The folder's styles or pictures changed since this version, and with its own in the page it would be larger than the 10 MiB a page may hold. Put those files back, then use it again.",
    )
  return own
}

/** The newest version, where it is the one used again and the page still is that; and what it wrote over. */
async function lastUse(at: At, html: string, asked: string | undefined) {
  const { ctx, home } = at
  const { id, history } = await historyOf(at)
  const used = history.rows.at(-1)
  if (asked !== undefined && used?.id !== asked)
    throw new Error("The page changed again. Nothing was undone.")
  const before = used?.over && history.rows.find((row) => row.id === used.over)
  if (!used || !before) throw new Error("There is no version to take back.")
  const page = await packed(at, html)
  if (used.revision !== sourceRevision(html) || used.whole !== (page && look(page)))
    throw new Error("The page changed again. Nothing was undone.")
  const kept = {
    html: await textOf(ctx, home, id, before),
    page: before.page ? await textOf(ctx, home, id, before, "page") : null,
  }
  return { of: id, used, html: await usable(at, kept) }
}
export const textBefore = async (at: At, html: string, asked: string | undefined) =>
  (await lastUse(at, html, asked)).html

/** Written down before the page is: `row` is a version only where the page then is `present`. */
async function using(
  { ctx, home, file }: At,
  use: { of: string; row: string; present: string; absent: string },
) {
  const index = await readIndex(ctx, home)
  index.pending = { do: "use", path: await checkedPath(ctx, home, file), ...use }
  await writeIndex(ctx, home, index)
}

/* ── What a write makes of its versions ─────────────────────── */

/** A change of a file: `old` is the text there now, null where there is none yet. */
export type Write = At & {
  action: string
  nextFile: string
  html: string
  old: string | null
  note?: string
  /** The person saved it: a version of its own. */
  keep?: true
  /** The use it takes back, where that was named. */
  asked?: string
}

async function takeAgain(at: At, { html, old, note }: Write) {
  const { ctx, home } = at
  const over = old === null ? undefined : await versionNow(at, old)
  const { id: of, history } = await historyOf(at, old === null ? "deleted" : "named")
  const page = await packed(at, html)
  const input = { ...at, html, note, byYou: byYou(home) }
  const row = { ...rowOf(input, history.rows.at(-1), page), ...(over ? { over } : {}) }
  const absent = old === null ? "0" : sourceRevision(old)
  await using(at, { of, row: row.id, present: row.revision, absent })
  // What it wrote over stays for its Undo; the next version trims.
  history.rows.push({ ...row, ...(await keepTexts(ctx, home, of, html, page)) })
  await writeHistory(ctx, home, of, history)
  return row.id
}

async function takeBack(at: At, { html, old, asked }: Write) {
  const { of, used } = await lastUse(at, old ?? "", asked)
  const absent = sourceRevision(html)
  const present = used.revision === absent ? "" : used.revision
  await using(at, { of, row: used.id, present, absent })
}

/**
 * Gets the versions ready for a change of the file. `settle` is what remains once the file is written; where
 * it fails, whoever comes next does it. `made` names the version that was used again.
 */
export async function beforeWrite(
  write: Write,
): Promise<{ settle: () => Promise<unknown>; made?: string }> {
  const { ctx, home, file, nextFile, html, old, action } = write
  const at = { ctx, home, file }
  const later = { settle: () => settle(ctx, home).catch(() => undefined) }
  if (action === "restore") return { ...later, made: await takeAgain(at, write) }
  if (action === "undoRestore") await takeBack(at, write)
  else if (action === "rename")
    await movingPage(ctx, home, { file, to: nextFile, revision: sourceRevision(html) })
  else {
    if (old === null) await freeName(ctx, home, file)
    const kept = { ctx, home, file: nextFile, html, byYou: byYou(home) }
    if (action === "copy") return { settle: () => keepVersion({ ...kept, fresh: true }) }
    return { settle: async () => (write.keep ? keepVersion({ ...kept, byYou: true }) : undefined) }
  }
  return later
}
