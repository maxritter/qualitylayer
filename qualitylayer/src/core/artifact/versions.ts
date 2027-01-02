// The versions of an artifact, looked at: its list, its newest number and one of them. They stand per page,
// apart from the revisions Undo needs, so no busy neighbour pushes one out.

import type { Ctx } from "../../ctx.ts"
import { validAttribution } from "./revision-attribution.ts"
import type { ArtifactHome } from "./store.ts"
import {
  type ArtifactVersion,
  allRows,
  idOf,
  newestOf,
  type Row,
  textOf,
} from "./versions-store.ts"
import { shownIndex } from "./workspace-lock.ts"

const shown = (row: Row) => {
  const { look: _l, whole: _w, edit: _e, over: _o, of: _of, own: _own, ...rest } = row
  const recordedBy = validAttribution(row.recordedBy)
  return { ...rest, ...(recordedBy ? { recordedBy } : {}) } as ArtifactVersion
}

/** An artifact's versions, the newest first, each with the row its picture is found by. */
export async function versionRows(ctx: Ctx, home: ArtifactHome, file: string) {
  const index = await shownIndex(ctx, home)
  const rows = await allRows(ctx, home, index, await idOf(ctx, home, index, file), false)
  return rows.reverse().map((row) => ({ row, version: shown(row) }))
}
export const artifactVersions = async (ctx: Ctx, home: ArtifactHome, file: string) =>
  (await versionRows(ctx, home, file)).map(({ version }) => version)

/** For a list: each artifact's newest number and the ones that became earlier ones, from names alone. */
export async function versionReader(ctx: Ctx, home: ArtifactHome) {
  const index = await shownIndex(ctx, home).catch(() => null)
  return async (file: string) => {
    const id = index && (await idOf(ctx, home, index, file))
    if (!id) return {}
    const version = await newestOf(ctx, home, index, id).catch(() => 0)
    const was = index.facts[id]?.links?.map((link) => link.file)
    return { ...(version > 0 ? { version } : {}), ...(was?.length ? { was } : {}) }
  }
}
export const versionOf = async (ctx: Ctx, home: ArtifactHome, file: string) =>
  (await versionReader(ctx, home))(file)

/** A version by its number (`3`, `v3`) or its id, with its text and the page as it was drawn. */
export async function findVersion(ctx: Ctx, home: ArtifactHome, file: string, asked: string) {
  const number = /^v?(\d{1,6})$/.exec(asked)?.[1]
  const index = await shownIndex(ctx, home)
  const rows = await allRows(ctx, home, index, await idOf(ctx, home, index, file), false)
  const row = rows.findLast((each) =>
    number === undefined ? [each.id, each.revision].includes(asked) : each.version === +number,
  )
  if (!row) return null
  const page = row.whole ? await textOf(ctx, home, row, "page.html") : null
  return { ...row, html: await textOf(ctx, home, row, "html"), page }
}
