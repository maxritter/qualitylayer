// Artifacts joined as versions of one: a new round that got a name of its own, or pages a person joins.
// A join is a link to the older histories, and its undo takes the link away: no version moves. The older
// ones' files go to Recently deleted once the link is written, and come back from there.

import { basename, join } from "node:path"
import { type Ctx, ok } from "../../ctx.ts"
import { type Comment, readComments, writeComments } from "../gate/comment-types.ts"
import { requireVacant } from "./deleted-draft-moves.ts"
import { deletedDrafts, folderRevision } from "./deleted-drafts.ts"
import { folderArtifactOf, lastingDocOf } from "./format.ts"
import { reviewHolder } from "./review-holder.ts"
import { type ArtifactHome, commentsHolder } from "./store.ts"
import { idFor, keepAsItStands } from "./versions-keep.ts"
import { settleNames } from "./versions-names.ts"
import { allRows, type Link, readIndex, textOf, writeIndex } from "./versions-store.ts"
import { type ArtifactMutation, checkedPath } from "./workspace.ts"
import { type DraftChange, mutateDraft } from "./workspace-mutate.ts"
import { expectedSource } from "./workspace-payload.ts"

export type JoinChange = Extract<ArtifactMutation, { action: "join" | "part" }>
export const isJoin = (change: ArtifactMutation): change is JoinChange =>
  change.action === "join" || change.action === "part"

type Joining = { ctx: Ctx; home: ArtifactHome; file: string }

/** An older artifact's files move as any draft does; the workspace is locked already. */
async function moveDraft({ ctx, home }: Joining, file: string, change: DraftChange) {
  const done = await mutateDraft(ctx, home, file, change)
  if (!done.ok) throw new Error(done.error.message)
}

const nameOf = (file: string) => file.replace(/^.*artifacts\//, "")

async function joinable(ctx: Ctx, home: ArtifactHome, file: string) {
  if (lastingDocOf(file))
    throw new Error(`${nameOf(file)} is in the Library; only drafts are joined.`)
  if (!folderArtifactOf(file)) return
  const dir = (await checkedPath(ctx, home, file)).replace(/[^/\\]+$/, "")
  const pages = (await ctx.fs.readdir(dir)).filter((each) => each.endsWith(".html"))
  if (pages.length > 1)
    throw new Error(`${nameOf(file)} has several pages; only single pages are joined.`)
}

async function carryComments(ctx: Ctx, home: ArtifactHome, turn: (row: Comment) => Comment) {
  for (const holder of [commentsHolder(ctx, home), await reviewHolder(ctx, home)])
    await ctx.fs.withLock(join(holder.runtimeDir, "comments.lock"), async () => {
      const rows = await readComments(ctx, holder)
      const next = rows.map(turn)
      if (next.some((row, at) => row !== rows[at])) await writeComments(ctx, holder, next)
    })
}

/**
 * An older artifact whose newest version is exactly its files: they may go to Recently deleted, as long
 * as they still are what `expected` says.
 */
async function wholeVersion(ctx: Ctx, home: ArtifactHome, file: string) {
  const folder = folderArtifactOf(file) ? await folderRevision(home, file) : null
  const revision = await keepAsItStands({ ctx, home, file })
  const index = await readIndex(ctx, home)
  const id = index.files[file] as string
  const rows = await allRows(ctx, home, index, id)
  const last = rows.at(-1)
  if (last?.revision !== revision || (folder && !last.whole))
    throw new Error(
      `${nameOf(file)} has no version with all it shows yet. Draw and show it, or delete it instead.`,
    )
  await textOf(ctx, home, last, "html")
  if (folder) await textOf(ctx, home, last, "page.html")
  if (folder && folder !== (await folderRevision(home, file)))
    throw new Error(`${nameOf(file)} changed meanwhile. Nothing was joined; try again.`)
  const upTo = Math.max(0, ...rows.filter(({ of }) => of === id).map(({ own }) => own))
  return { file, id, upTo, last: last.at, expected: folder ?? revision }
}

async function joinArtifacts(at: Joining, asked: readonly string[]) {
  const { ctx, home, file } = at
  const files = [...new Set(asked)].filter((each) => each !== file)
  if (files.length === 0) throw new Error("Choose at least one older artifact.")
  for (const each of [...files, file]) await joinable(ctx, home, each)
  const older = []
  for (const each of files) older.push(await wholeVersion(ctx, home, each))
  await keepAsItStands({ ctx, home, file })
  const index = await readIndex(ctx, home)
  const own = index.files[file] as string
  await allRows(ctx, home, index, own)
  const { after, links: had = [], ...facts } = index.facts[own] ?? {}
  const joined = Math.max(0, ...had.map((each) => each.joined)) + 1
  const added = older.flatMap(({ expected: _, ...link }): Link[] => [
    ...(index.facts[link.id]?.links ?? []).map((each) => ({
      ...{ ...each, last: link.last, joined, inner: true as const },
    })),
    { ...link, joined },
  ])
  const links = [...had.filter(({ id }) => added.every((each) => each.id !== id)), ...added]
    .filter(({ id }) => id !== own)
    .sort((a, b) => a.last - b.last)
  index.facts[own] = { ...index.facts[own], links }
  await writeIndex(ctx, home, index)
  try {
    await carryComments(ctx, home, (row) =>
      files.includes(row.doc) && row.artifactReviewTrash === undefined
        ? { ...row, doc: file, artifactFrom: row.doc }
        : row,
    )
    for (const { file: each, expected } of older)
      await moveDraft(at, each, { action: "deleteDraft", expected })
    if (after) {
      const now = await readIndex(ctx, home)
      now.facts[own] = { ...facts, links }
      await writeIndex(ctx, home, now)
    }
  } catch (cause) {
    await partArtifacts(at).catch(() => undefined)
    throw cause
  }
}

/** The newest join taken back: each artifact has its file, its comments and its own history again. */
async function partArtifacts(at: Joining) {
  const { ctx, home, file } = at
  const index = await settleNames(ctx, home)
  const own = index.files[file]
  const links = (own && index.facts[own]?.links) || []
  const joined = Math.max(0, ...links.map((each) => each.joined))
  const last = links.filter((each) => each.joined === joined && !each.inner)
  if (!own || last.length === 0) throw new Error("No artifact was joined to this one.")
  const kept = new Set((await deletedDrafts(ctx, home)).map((each) => each.managerRevision))
  const back = []
  for (const { id, file: each } of last) {
    if (Object.values(index.files).includes(id)) continue
    const aside = Object.entries(index.deleted).find(([, { files }]) => files[each] === id)
    if (!aside || !kept.has(aside[0]))
      throw new Error("An older page is no longer in Recently deleted. Its versions stay here.")
    await requireVacant(ctx, home, folderArtifactOf(each)?.name ?? basename(each, ".html"))
    back.push({ each, receipt: aside[0] })
  }
  for (const { each, receipt } of back)
    await moveDraft(at, each, { action: "restoreDraft", expected: receipt })
  const now = await readIndex(ctx, home)
  const names = new Map(Object.entries(now.files).map(([name, id]) => [id, name]))
  const places = new Map(last.map((each) => [each.file, names.get(each.id) ?? each.file]))
  await carryComments(ctx, home, (row) => {
    const { artifactFrom = "", ...rest } = row
    const doc = row.doc === file && places.get(artifactFrom)
    return doc ? { ...rest, doc } : row
  })
  const left = links.filter((each) => each.joined !== joined)
  const { links: _links, ...facts } = now.facts[own] ?? {}
  now.facts[own] = { ...facts, ...(left.length > 0 ? { links: left } : {}) }
  await writeIndex(ctx, home, now)
}

export async function mutateJoin(ctx: Ctx, home: ArtifactHome, file: string, change: JoinChange) {
  const source = await expectedSource(ctx, await checkedPath(ctx, home, file), change)
  if (!source.ok) return source
  const at = { ctx, home, file }
  await (change.action === "join" ? joinArtifacts(at, change.older) : partArtifacts(at))
  return ok({ file, revision: source.data.current })
}

/** `artifact new --after`: they are joined when the new page is shown for the first time. */
export async function joinLater(ctx: Ctx, home: ArtifactHome, file: string, older: string) {
  await joinable(ctx, home, older)
  const after = await idFor({ ctx, home, file: older })
  const own = await idFor({ ctx, home, file })
  const index = await readIndex(ctx, home)
  index.facts[own] = { ...index.facts[own], after }
  await writeIndex(ctx, home, index)
}

/** The artifact it follows, under the name that one has now. */
export async function waitingToJoin(ctx: Ctx, home: ArtifactHome, file: string) {
  const { files, facts } = await readIndex(ctx, home)
  const after = facts[files[file] ?? ""]?.after
  const named = after && Object.keys(files).find((each) => files[each] === after)
  return named && (await ctx.fs.exists(await checkedPath(ctx, home, named))) ? named : undefined
}
