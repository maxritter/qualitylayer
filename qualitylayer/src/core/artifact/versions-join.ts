// Artifacts joined as versions of one: a new round that got a name of its own, or pages a person joins.
// The older ones' files go to Recently deleted only after their text is kept here, and come back from there.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type Comment, readComments, writeComments } from "../gate/comment-types.ts"
import { deletedDrafts, folderRevision } from "./deleted-drafts.ts"
import { folderArtifactOf, lastingDocOf } from "./format.ts"
import { reviewHolder } from "./review-holder.ts"
import { type ArtifactHome, commentsHolder } from "./store.ts"
import { keepOpened } from "./versions-follow.ts"
import {
  AFTER,
  move,
  readJoined,
  readKept,
  START,
  textAt,
  versionsDir,
  withVersions,
  write,
  writeJoined,
} from "./versions-store.ts"
import { type ArtifactMutation, boundedRead, checkedPath } from "./workspace.ts"

export type JoinChange = Extract<ArtifactMutation, { action: "join" | "part" }>
export const isJoin = (change: ArtifactMutation): change is JoinChange =>
  change.action === "join" || change.action === "part"

/** Deletes a draft or brings it back, as the workspace does; it holds the lock already. */
type Draft = (
  file: string,
  action: "deleteDraft" | "restoreDraft",
  expected: string,
) => Promise<string>

async function keepNow(ctx: Ctx, home: ArtifactHome, file: string) {
  const revision = await keepOpened(ctx, home, file)
  const last = (await readKept(ctx, versionsDir(ctx, home, file))).at(-1)
  return { file, at: last?.at, revision }
}

async function joinable(ctx: Ctx, home: ArtifactHome, file: string) {
  const name = file.replace(/^.*artifacts\//, "")
  if (lastingDocOf(file)) throw new Error(`${name} is in the Library; only drafts are joined.`)
  if (!folderArtifactOf(file)) return
  const dir = (await checkedPath(ctx, home, file)).replace(/[^/\\]+$/, "")
  const pages = (await ctx.fs.readdir(dir)).filter((each) => each.endsWith(".html"))
  if (pages.length > 1) throw new Error(`${name} has several pages; only single pages are joined.`)
}

async function carryComments(ctx: Ctx, home: ArtifactHome, turn: (row: Comment) => Comment) {
  for (const holder of [commentsHolder(ctx, home), await reviewHolder(ctx, home)])
    await ctx.fs.withLock(join(holder.runtimeDir, "comments.lock"), async () => {
      const rows = await readComments(ctx, holder)
      const next = rows.map(turn)
      if (next.some((row, at) => row !== rows[at])) await writeComments(ctx, holder, next)
    })
}

async function joinArtifacts(
  { ctx, home, file, draft }: { ctx: Ctx; home: ArtifactHome; file: string; draft: Draft },
  asked: readonly string[],
) {
  const files = [...new Set(asked)].filter((each) => each !== file)
  if (files.length === 0) throw new Error("Choose at least one older artifact.")
  for (const each of [...files, file]) await joinable(ctx, home, each)
  const older = []
  for (const each of files) older.push(await keepNow(ctx, home, each))
  const { revision } = await keepNow(ctx, home, file)
  const order = older.sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
  const dir = versionsDir(ctx, home, file)
  await withVersions(ctx, home, () =>
    joinVersions(
      ctx,
      home,
      file,
      order.map((each) => each.file),
    ),
  )
  await carryComments(ctx, home, (row) =>
    files.includes(row.doc) && row.artifactReviewTrash === undefined
      ? { ...row, doc: file, artifactFrom: row.doc }
      : row,
  )
  const joined = []
  try {
    for (const { file: each, revision: read } of order) {
      const expected = folderArtifactOf(each) ? await folderRevision(home, each) : read
      joined.push({ file: each, trash: await draft(each, "deleteDraft", expected) })
    }
  } catch (cause) {
    await writeJoined(ctx, dir, joined)
    await partArtifacts(ctx, home, file, draft)
    throw cause
  }
  await writeJoined(ctx, dir, joined)
  return { file, revision }
}

/** The join taken back: each artifact has its file, its versions and its comments again. */
async function partArtifacts(ctx: Ctx, home: ArtifactHome, file: string, draft: Draft) {
  const dir = versionsDir(ctx, home, file)
  const joined = await readJoined(ctx, dir)
  const kept = new Set((await deletedDrafts(ctx, home)).map((each) => each.managerRevision))
  if (joined.some(({ trash }) => trash && !kept.has(trash)))
    throw new Error("An older page is no longer in Recently deleted. Its versions stay here.")
  for (const { file: each, trash } of joined) if (trash) await draft(each, "restoreDraft", trash)
  await withVersions(ctx, home, () => partVersions(ctx, home, file))
  await carryComments(ctx, home, (row) => {
    const { artifactFrom, ...rest } = row
    return row.doc === file && artifactFrom ? { ...rest, doc: artifactFrom } : row
  })
}

export const applyJoin = (
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  change: JoinChange,
  draft: Draft,
): Promise<unknown> =>
  change.action === "join"
    ? joinArtifacts({ ctx, home, file, draft }, change.older)
    : partArtifacts(ctx, home, file, draft)

/** `artifact new --after`: they are joined when the new page is shown for the first time. */
export async function joinLater(ctx: Ctx, home: ArtifactHome, file: string, older: string) {
  await joinable(ctx, home, older)
  await writeJoined(ctx, versionsDir(ctx, home, file), [{ file: older }], AFTER)
}
export const waitingToJoin = async (ctx: Ctx, home: ArtifactHome, file: string) =>
  (await readJoined(ctx, versionsDir(ctx, home, file), AFTER)).map((each) => each.file)

/** The older ones' versions in front, oldest first, then this one's own: numbered anew from 1. */
async function joinVersions(ctx: Ctx, home: ArtifactHome, file: string, older: string[]) {
  const dir = versionsDir(ctx, home, file)
  const next = `${dir}.joining`
  await ctx.fs.remove(next)
  let version = 0
  for (const from of [...older, file]) {
    const at = versionsDir(ctx, home, from)
    for (const row of await readKept(ctx, at)) {
      const html = await textAt(ctx, at, row.version, "html")
      const page = row.whole ? await textAt(ctx, at, row.version, "page.html") : undefined
      version += 1
      const { edit: _edit, over: _over, ...rest } = row
      const moved = { ...rest, version, from: { file: from, version: row.version } }
      await write(ctx, next, moved, html, page)
    }
  }
  const start = await boundedRead(ctx, join(dir, START), 100).catch(() => null)
  if (start !== null) await ctx.fs.atomicWrite(join(next, START), start)
  await writeJoined(
    ctx,
    next,
    older.map((each) => ({ file: each })),
  )
  await move(ctx, next, dir)
  for (const from of older) await ctx.fs.remove(versionsDir(ctx, home, from))
}

/** Every version back to the artifact it came from, under its own number. */
async function partVersions(ctx: Ctx, home: ArtifactHome, file: string) {
  const dir = versionsDir(ctx, home, file)
  const rows = await readKept(ctx, dir)
  let own = 0
  for (const row of rows) {
    const { from, ...rest } = row
    const back = from ?? { file, version: own + 1 }
    if (back.file === file) own = back.version
    const html = await textAt(ctx, dir, row.version, "html")
    const page = row.whole ? await textAt(ctx, dir, row.version, "page.html") : undefined
    const to = back.file === file ? `${dir}.parting` : versionsDir(ctx, home, back.file)
    await write(ctx, to, { ...rest, version: back.version }, html, page)
  }
  await ctx.fs.remove(dir)
  await move(ctx, `${dir}.parting`, dir)
}
