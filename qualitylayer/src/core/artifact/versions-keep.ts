// Keeping a version: what the person was shown, one number each, and an old one used again. All of it runs
// under the workspace's lock, which the caller holds.

import type { Ctx } from "../../ctx.ts"
import { packPage } from "../../server/artifact-pack.ts"
import { artifactMeta, folderArtifactOf } from "./format.ts"
import { attribution } from "./revision-attribution.ts"
import type { ArtifactHome } from "./store.ts"
import { isTemplate } from "./versions-older.ts"
import {
  emptyHistory,
  keepTexts,
  look,
  nameOf,
  newId,
  type Row,
  readHistory,
  readIndex,
  requireIntact,
  trim,
  writeHistory,
  writeIndex,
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

/** Without an agent's session it is the person's own doing in the App. */
export const byYou = (home: ArtifactHome) => !home.provenance?.captureSession

/** The same page, with the same styles and pictures; where only one has those, they are not known to be. */
export const sameLook = (a: Pick<Row, "look" | "whole">, b: Pick<Row, "look" | "whole">) =>
  a.whole && b.whole ? a.whole === b.whole : a.look === b.look

/** The history a page is kept in: the one its name has, else a new one. */
export async function historyOf(at: At, how: "named" | "fresh" | "deleted" = "named") {
  const { ctx, home, file } = at
  const index = await readIndex(ctx, home)
  const name = await nameOf(ctx, home, file)
  const named = index.names[name] ?? (how === "deleted" ? index.gone[name] : undefined)
  const id = how === "fresh" || !named ? newId() : named
  const history = id === named ? await readHistory(ctx, home, id) : emptyHistory()
  if (index.names[name] === id) return { id, history }
  if (id !== named) await writeHistory(ctx, home, id, history)
  index.names[name] = id
  if (index.gone[name] === id) delete index.gone[name]
  await writeIndex(ctx, home, index)
  return { id, history }
}

/** The template an artifact begins as: a history of its own, and not a version while it is just that. */
export async function keepStart(at: At, html: string) {
  const { id, history } = await historyOf(at, "fresh")
  await writeHistory(at.ctx, at.home, id, { ...history, start: look(html) })
}

export type NewVersion = At & {
  html: string
  note?: string | undefined
  byYou?: boolean
  /** Saves of one time of editing make one version. */
  edit?: string
  /** A copy: nothing that had this name before is part of it. */
  fresh?: true
  /** When the person was shown it, where that is not now. */
  at?: number
}

export function rowOf(
  input: NewVersion,
  before: Row | undefined,
  page?: string,
): Omit<Row, "text"> {
  const { ctx, home, file, html, byYou, edit } = input
  const { at = ctx.clock.now() } = input
  const { title, changed } = artifactMeta(html)
  // The line in the page may still be the last round's.
  const note = input.note ?? (byYou || changed === before?.note ? undefined : changed)
  const recordedBy = byYou ? undefined : attribution(ctx, home)
  return {
    ...{ id: `${at}-${sourceRevision(newId())}`, at, title },
    ...{ revision: sourceRevision(html), look: look(html) },
    ...(note ? { note } : {}),
    ...(recordedBy ? { recordedBy } : {}),
    ...(byYou ? { byYou: true as const } : {}),
    ...(edit ? { edit } : {}),
    ...(page !== undefined ? { whole: look(page) } : folderArtifactOf(file) ? { bare: true } : {}),
  }
}

/**
 * The newest version, shown again: under another title, with a new note, with the styles it lacked, or in
 * the place of a text that was damaged. Null where it is all there.
 */
async function again({ ctx, home }: At, id: string, before: Row, now: Omit<Row, "text">) {
  const { revision, title, whole, note = before.note } = now
  const changed = before.revision !== revision
  const lacks = whole !== undefined && before.whole === undefined
  const intact = () =>
    requireIntact(ctx, home, id, before).then(
      () => true,
      () => false,
    )
  if (!changed && !lacks && before.note === note && (await intact())) return null
  // Changed after it was used again: an Undo would write over that.
  const { over, bare, ...kept } = before
  return {
    ...{ ...kept, revision, title },
    ...(whole ? { whole } : bare ? { bare } : {}),
    ...(note ? { note } : {}),
    ...(over && !changed ? { over } : {}),
  }
}

/** Keep what the person was shown. The same page again adds none; a new note goes to the one there is. */
export async function keepVersion(input: NewVersion): Promise<void> {
  const { ctx, home, html, edit } = input
  const page = await packed(input, html)
  const { id, history } = await historyOf(input, input.fresh ? "fresh" : "named")
  const { rows, start } = history
  const last = rows.at(-1)
  const ongoing = edit !== undefined && last?.edit === edit
  const before = ongoing ? rows.at(-2) : last
  const row = rowOf(input, before, page)
  if (!before && (start === row.look || isTemplate(html))) return
  const same = before !== undefined && sameLook(before, row)
  if (ongoing) rows.pop()
  // A page that only lost its styles for a moment keeps the version that has them.
  const next = same ? (edit ? null : await again(input, id, before, row)) : row
  if (!next && !ongoing) return
  if (next) {
    if (same) rows.pop()
    rows.push({ ...next, ...(await keepTexts(ctx, home, id, html, page)) })
  }
  trim(history)
  await writeHistory(ctx, home, id, history)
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
