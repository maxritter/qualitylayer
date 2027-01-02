// The versions of an artifact, looked at: its list, its newest number and one of them. They stand per page,
// apart from the revisions Undo needs, so no busy neighbour pushes one out.

import type { Ctx } from "../../ctx.ts"
import { validAttribution } from "./revision-attribution.ts"
import type { ArtifactHome } from "./store.ts"
import {
  type ArtifactVersion,
  emptyHistory,
  idOf,
  type Row,
  readHistory,
  textOf,
} from "./versions-store.ts"
import { shownIndex } from "./workspace-lock.ts"

function shown(row: Row, version: number): ArtifactVersion {
  const { id, revision, at, title, note, byYou, bare } = row
  const recordedBy = validAttribution(row.recordedBy)
  return {
    ...{ version, id, revision, at, title },
    ...(note ? { note } : {}),
    ...(recordedBy ? { recordedBy } : {}),
    ...(byYou ? { byYou } : {}),
    ...(bare ? { bare } : {}),
  }
}

/** An artifact's versions, the newest first, each with its row in the history `of`. */
export async function versionRows(ctx: Ctx, home: ArtifactHome, file: string) {
  const index = await shownIndex(ctx, home)
  const of = await idOf(ctx, home, index, file)
  const { dropped, rows } = of ? await readHistory(ctx, home, of) : emptyHistory()
  return rows
    .map((row, at) => ({ of: of ?? "", row, version: shown(row, dropped + at + 1) }))
    .reverse()
}
export const artifactVersions = async (ctx: Ctx, home: ArtifactHome, file: string) =>
  (await versionRows(ctx, home, file)).map(({ version }) => version)

/** For a list: each artifact's newest number and the ones that became earlier ones. */
export async function versionReader(ctx: Ctx, home: ArtifactHome) {
  const index = await shownIndex(ctx, home).catch(() => null)
  return async (file: string) => {
    const id = index && (await idOf(ctx, home, index, file))
    const history = id ? await readHistory(ctx, home, id).catch(() => null) : null
    if (!history) return {}
    const version = history.dropped + history.rows.length
    const was = history.joins.map((each) => each.file)
    return { ...(version > 0 ? { version } : {}), ...(was.length > 0 ? { was } : {}) }
  }
}
export const versionOf = async (ctx: Ctx, home: ArtifactHome, file: string) =>
  (await versionReader(ctx, home))(file)

/** A version by its id, or by the number it has now (`3`, `v3`): its text and the page as it was drawn. */
export async function findVersion(ctx: Ctx, home: ArtifactHome, file: string, asked: string) {
  const number = /^v?(\d{1,6})$/.exec(asked)?.[1]
  const rows = await versionRows(ctx, home, file)
  const found = rows.find(({ row, version }) =>
    number === undefined ? [row.id, row.revision].includes(asked) : version.version === +number,
  )
  if (!found) return null
  const { of, row, version } = found
  const page = row.page ? await textOf(ctx, home, of, row, "page") : null
  return { ...row, version: version.version, html: await textOf(ctx, home, of, row), page }
}
