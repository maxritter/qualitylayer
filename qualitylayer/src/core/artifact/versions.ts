// The versions of an artifact: what was shown to the person, one number each. They stand per page, apart
// from the revisions Undo needs, so neither a busy neighbour nor a rename loses one.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { packPage } from "../../server/artifact-pack.ts"
import { ARTIFACT_SOURCE_MAX_BYTES } from "../home-caps.ts"
import { artifactMeta, folderArtifactOf } from "./format.ts"
import { attribution, validAttribution } from "./revision-attribution.ts"
import type { ArtifactHome } from "./store.ts"
import { bringOlder, bringOlderOnce } from "./versions-older.ts"
import {
  type ArtifactVersion,
  drop,
  isTemplate,
  JOINED,
  type Kept,
  look,
  numbersIn,
  readJoined,
  readKept,
  START,
  textAt,
  trim,
  versionsDir,
  withVersions,
  write,
} from "./versions-store.ts"
import { boundedRead, checkedPath, safeArtifactPath, sourceRevision } from "./workspace.ts"

/** The page with the files it loads, so an old version keeps its own; nothing where there are none. */
async function packed(ctx: Ctx, home: ArtifactHome, file: string, html: string) {
  const page = folderArtifactOf(file)?.page
  if (page === undefined) return undefined
  const path = await checkedPath(ctx, home, file)
  const done = await packPage(path.slice(0, -(page.length + 1)), page, html)
  return done.ok && done.data.html.length <= ARTIFACT_SOURCE_MAX_BYTES * 2
    ? done.data.html
    : undefined
}

/** The template an artifact begins as: not a version while it is still just that. */
export async function keepStart(ctx: Ctx, home: ArtifactHome, file: string, html: string) {
  await withVersions(ctx, home, async () => {
    await bringOlder(ctx, home)
    const dir = versionsDir(ctx, home, file)
    await safeArtifactPath(ctx, ctx.home, dir)
    await ctx.fs.mkdir(dir)
    await ctx.fs.atomicWrite(join(dir, START), look(html))
  })
}

export type NewVersion = {
  ctx: Ctx
  home: ArtifactHome
  file: string
  html: string
  note?: string | undefined
  byYou?: boolean
  /** Saves of one time of editing make one version. */
  edit?: string
  over?: string
  /** When the person was shown it, where that is not now. */
  at?: number
}

function rowOf(input: NewVersion, before: Kept | undefined, page: string | undefined): Kept {
  const { ctx, home, file, html, byYou, edit, over } = input
  const { at = ctx.clock.now() } = input
  const revision = sourceRevision(html)
  const { title, changed } = artifactMeta(html)
  const version = (before?.version ?? 0) + 1
  // The line in the page may still be the last round's.
  const note = input.note ?? (byYou || changed === before?.note ? undefined : changed)
  const recordedBy = byYou ? undefined : attribution(ctx, home)
  return {
    version,
    id: `${at}-${sourceRevision(`${file}\n${version}\n${revision}`)}`,
    ...{ revision, at, title, look: look(html) },
    ...(note ? { note } : {}),
    ...(recordedBy ? { recordedBy } : {}),
    ...(byYou ? { byYou: true as const } : {}),
    ...(edit ? { edit } : {}),
    ...(over ? { over } : {}),
    ...(page !== undefined ? { whole: look(page) } : folderArtifactOf(file) ? { bare: true } : {}),
  }
}

const sameLook = (a: Kept, b: Kept) =>
  a.look === b.look && (!a.whole || !b.whole || a.whole === b.whole)

/** Nobody drew on it yet: it is still the template it began as. */
async function isStart(ctx: Ctx, dir: string, row: Kept, html: string) {
  const start = await boundedRead(ctx, join(dir, START), 100).catch(() => null)
  return start === row.look || isTemplate(html)
}

/** The same page under another title, or with the line that says what it changed. */
function renamed(before: Kept, { revision, title, whole, note = before.note }: Kept): Kept | null {
  if (before.revision === revision && before.note === note) return null
  return { ...before, revision, title, ...(whole ? { whole } : {}), ...(note ? { note } : {}) }
}

/** Keep what the person was shown. The same page again adds none; a new note goes to the one there is. */
export async function keepVersion(input: NewVersion): Promise<void> {
  const { ctx, home, file, html, edit } = input
  // Every letter of an edit is saved: what it loads is not read again each time.
  const page = edit ? undefined : await packed(ctx, home, file, html)
  await withVersions(ctx, home, async () => {
    await bringOlder(ctx, home)
    const dir = versionsDir(ctx, home, file)
    const rows = await readKept(ctx, dir)
    const last = rows.at(-1)
    const ongoing = edit !== undefined && last?.edit === edit
    const before = ongoing ? rows.at(-2) : last
    const row = rowOf(input, before, page)
    if (!before && (await isStart(ctx, dir, row, html))) return
    if (!before || !sameLook(before, row)) {
      await write(ctx, dir, row, html, page)
      return trim(ctx, dir)
    }
    if (ongoing && last) await drop(ctx, dir, last.version)
    const named = edit ? null : renamed(before, row)
    if (named) await write(ctx, dir, named, html, page)
  })
}

const shown = ({
  look: _look,
  whole: _whole,
  edit: _edit,
  over: _over,
  from: _from,
  ...row
}: Kept) => {
  const recordedBy = validAttribution(row.recordedBy)
  return { ...row, ...(recordedBy ? { recordedBy } : {}) } as ArtifactVersion
}

/** An artifact's versions, the newest first. */
export async function artifactVersions(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
): Promise<ArtifactVersion[]> {
  await bringOlderOnce(ctx, home)
  return (await readKept(ctx, versionsDir(ctx, home, file))).reverse().map(shown)
}

/** The newest version's number and the artifacts that became earlier ones, read from names alone. */
export async function versionOf(ctx: Ctx, home: ArtifactHome, file: string) {
  await bringOlderOnce(ctx, home)
  const dir = versionsDir(ctx, home, file)
  const names: string[] = await ctx.fs.readdir(dir).catch(() => [])
  const version = Math.max(0, ...numbersIn(names))
  const joined = names.includes(JOINED) ? await readJoined(ctx, dir) : []
  return {
    ...(version > 0 ? { version } : {}),
    ...(joined.length > 0 ? { was: joined.map((each) => each.file) } : {}),
  }
}

/** A version by its number (`3`, `v3`) or its id, with its text and the page as it was drawn. */
export async function findVersion(ctx: Ctx, home: ArtifactHome, file: string, asked: string) {
  const dir = versionsDir(ctx, home, file)
  const number = /^v?(\d{1,6})$/.exec(asked)?.[1]
  const match = (each: Kept) =>
    number === undefined
      ? each.id === asked || each.revision === asked
      : each.version === Number(number)
  await bringOlderOnce(ctx, home)
  const row = (await readKept(ctx, dir)).findLast(match)
  if (!row) return null
  const html = await textAt(ctx, dir, row.version, "html")
  if (sourceRevision(html) !== row.revision) return null
  const page = row.whole ? await textAt(ctx, dir, row.version, "page.html").catch(() => null) : null
  return { ...row, html, page }
}

/** "Use this version" taken back: its version goes, and the text it wrote over is returned. */
export async function takeBackUse(ctx: Ctx, home: ArtifactHome, file: string, current: string) {
  return withVersions(ctx, home, async () => {
    const dir = versionsDir(ctx, home, file)
    const last = (await readKept(ctx, dir)).at(-1)
    if (!last?.over || last.revision !== current)
      throw new Error("The page changed again. Nothing was undone.")
    await drop(ctx, dir, last.version)
  })
}
export const usedOver = async (ctx: Ctx, home: ArtifactHome, file: string) =>
  (await readKept(ctx, versionsDir(ctx, home, file))).at(-1)?.over
