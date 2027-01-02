// Keeping a version: what the person was shown, one number each, and an old one used again. All of it runs
// under the workspace's lock, which the caller holds.

import type { Ctx } from "../../ctx.ts"
import { packPage } from "../../server/artifact-pack.ts"
import { artifactMeta, folderArtifactOf } from "./format.ts"
import { attribution } from "./revision-attribution.ts"
import type { ArtifactHome } from "./store.ts"
import { renaming, settleNames } from "./versions-names.ts"
import { isTemplate } from "./versions-older.ts"
import {
  allRows,
  dropRow,
  type Index,
  look,
  newId,
  ownRows,
  type Row,
  readIndex,
  sameLook,
  textOf,
  trimRows,
  writeIndex,
  writeRow,
} from "./versions-store.ts"
import { checkedPath, readArtifactSource, sourceRevision } from "./workspace.ts"

export type At = { ctx: Ctx; home: ArtifactHome; file: string }

/** The page with the files it loads, so an old version keeps its own; nothing where there are none. */
export async function packed({ ctx, home, file }: At, html: string) {
  const page = folderArtifactOf(file)?.page
  if (page === undefined) return undefined
  const path = await checkedPath(ctx, home, file)
  const done = await packPage(path.slice(0, -(page.length + 1)), page, html)
  return done.ok ? done.data.html : undefined
}

/** The id a page is kept under: the one its name has, else a new one. */
async function claim({ ctx, home, file }: At, index: Index, id = index.files[file] ?? newId()) {
  if (index.files[file] === id) return id
  index.files[file] = id
  if (index.gone[file] === id) delete index.gone[file]
  await writeIndex(ctx, home, index)
  return id
}
export const idFor = async (at: At) => claim(at, await readIndex(at.ctx, at.home))

/** The template an artifact begins as: a history of its own, and not a version while it is just that. */
export async function keepStart(at: At, html: string) {
  const { ctx, home } = at
  const index = await readIndex(ctx, home)
  index.facts[await claim(at, index, newId())] = { start: look(html) }
  await writeIndex(ctx, home, index)
}

export type NewVersion = At & {
  html: string
  note?: string | undefined
  byYou?: boolean
  /** Saves of one time of editing make one version. */
  edit?: string
  /** A version used again: always one more, with the text it writes over for its Undo. */
  again?: { over?: string }
  /** A copy: nothing that had this name before is part of it. */
  fresh?: true
  /** When the person was shown it, where that is not now. */
  at?: number
}

function rowOf(input: NewVersion, of: string, before: Row | undefined, page?: string): Row {
  const { ctx, home, file, html, byYou, edit, again } = input
  const { at = ctx.clock.now() } = input
  const revision = sourceRevision(html)
  const { title, changed } = artifactMeta(html)
  const own = (before?.own ?? 0) + 1
  // The line in the page may still be the last round's.
  const note = input.note ?? (byYou || changed === before?.note ? undefined : changed)
  const recordedBy = byYou ? undefined : attribution(ctx, home)
  return {
    ...{ version: own, own, of },
    id: `${at}-${sourceRevision(`${of}\n${own}\n${revision}`)}`,
    ...{ revision, at, title, look: look(html) },
    ...(note ? { note } : {}),
    ...(recordedBy ? { recordedBy } : {}),
    ...(byYou ? { byYou: true as const } : {}),
    ...(edit ? { edit } : {}),
    ...(again?.over ? { over: again.over } : {}),
    ...(page !== undefined ? { whole: look(page) } : folderArtifactOf(file) ? { bare: true } : {}),
  }
}

/** The same page under another title, or with the line that says what it changed. */
function renamed(before: Row, { revision, title, whole, note = before.note }: Row): Row | null {
  if (before.revision === revision && before.note === note) return null
  // Changed after it was used again: an Undo would write over that.
  const { over, ...kept } = before
  const same = over && before.revision === revision ? { over } : {}
  return { ...kept, ...same, revision, title, ...(whole && { whole }), ...(note && { note }) }
}

/** Keep what the person was shown. The same page again adds none; a new note goes to the one there is. */
export async function keepVersion(input: NewVersion): Promise<void> {
  const { ctx, home, html, edit, again } = input
  const page = await packed(input, html)
  const index = await readIndex(ctx, home)
  // A deleted page that is brought back from its versions goes on with them.
  const old = again && !again.over ? index.gone[input.file] : undefined
  const of = await claim(input, index, input.fresh ? newId() : (index.files[input.file] ?? old))
  const rows = await ownRows(ctx, home, of)
  const last = rows.at(-1)
  const ongoing = edit !== undefined && last?.edit === edit
  const before = ongoing ? rows.at(-2) : last
  const row = rowOf(input, of, before, page)
  const { start, links } = index.facts[of] ?? {}
  if (!before && !links && (start === row.look || isTemplate(html))) return
  if (again || !before || !sameLook(before, row)) {
    await writeRow(ctx, home, row, html, page)
    // What a version used again wrote over stays for its Undo; the next one trims.
    return row.over ? undefined : trimRows(ctx, home, ongoing ? rows : [...rows, row])
  }
  if (ongoing && last) await dropRow(ctx, home, last)
  const named = edit ? null : renamed(before, row)
  if (named) await writeRow(ctx, home, named, html, page)
}

/** The page as it stands is a version too, from when it was written, unless the person just wrote it. */
export async function keepAsItStands(at: At, more: Pick<NewVersion, "byYou" | "fresh"> = {}) {
  const { ctx, home, file } = at
  const source = await readArtifactSource(ctx, home, file)
  if (!source.ok) throw new Error(source.error.message)
  const time = (await ctx.fs.stat?.(await checkedPath(ctx, home, file)))?.mtimeMs
  const when = time && !more.byYou ? { at: Math.round(time) } : {}
  await keepVersion({ ...at, ...more, ...when, html: source.data.html })
  return source.data.revision
}

/* ── "Use this version" and its Undo ────────────────────────── */

const rowsNow = async ({ ctx, home, file }: At) => {
  const index = await readIndex(ctx, home)
  return { id: index.files[file], rows: await allRows(ctx, home, index, index.files[file]) }
}

/** What is about to be written over is a version first, where none has it. */
async function keepBefore(at: At, html: string) {
  const revision = sourceRevision(html)
  const page = await packed(at, html)
  const whole = page && look(page)
  const has = (row: Row) =>
    row.revision === revision && (!whole || !row.whole || row.whole === whole)
  if (!(await rowsNow(at)).rows.some(has)) await keepAsItStands(at)
}

/** The newest version, where it is one used again and the page is still that one; and what it wrote over. */
export async function lastUse(at: At, current: string) {
  const { id, rows } = await rowsNow(at)
  const used = rows.findLast(({ of }) => of === id)
  const before = used?.over ? rows.findLast(({ revision }) => revision === used.over) : undefined
  if (!used || !before) throw new Error("There is no version to take back.")
  // Its Undo was interrupted where the page is already the one from before.
  if (![used.revision, used.over].includes(current))
    throw new Error("The page changed again. Nothing was undone.")
  return { used, html: await textOf(at.ctx, at.home, before, "html") }
}

/* ── What a write makes of its versions ─────────────────────── */

/** Without an agent's session it is the person's own doing in the App. */
export const byYou = (home: ArtifactHome) => !home.provenance?.captureSession

/** Gets the versions ready for a change of the file; what it returns is done once the file is written. */
export async function beforeWrite({
  action,
  nextFile,
  over,
  note,
  ...change
}: At & {
  action: string
  nextFile: string
  html: string
  /** The text it is written over; null where there is no file yet. */
  over: string | null
  note?: string
}): Promise<() => Promise<unknown>> {
  const { ctx, home, file, html } = change
  const at = { ctx, home, file }
  const kept = { ctx, home, file: nextFile, html, note, byYou: byYou(home) }
  if (action === "copy") return () => keepVersion({ ...kept, fresh: true })
  if (action === "rename") {
    await renaming(ctx, home, file, nextFile)
    return () => settleNames(ctx, home)
  }
  if (action === "undoRestore") {
    const { used } = await lastUse(at, sourceRevision(over ?? ""))
    return () => dropRow(ctx, home, used)
  }
  if (action !== "restore") return async () => undefined
  if (over !== null) await keepBefore(at, over)
  const again = over === null ? {} : { over: sourceRevision(over) }
  return () => keepVersion({ ...kept, again })
}
