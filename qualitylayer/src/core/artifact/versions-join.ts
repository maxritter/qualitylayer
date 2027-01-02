// Artifacts joined as versions of one: a new round that got a name of its own, or pages a person joins.
// A join copies the older versions in front of this one's own; the older artifacts keep their histories and
// go to Recently deleted. Its undo takes exactly those copies out and brings the files back.

import { basename, dirname } from "node:path"
import { type Ctx, ok } from "../../ctx.ts"
import { requireVacant } from "./deleted-draft-moves.ts"
import { deletedDrafts, folderRevision } from "./deleted-drafts.ts"
import { folderArtifactOf, lastingDocOf } from "./format.ts"
import { guardPage } from "./page-lock.ts"
import type { ArtifactHome } from "./store.ts"
import { joinComments, partComments } from "./versions-comments.ts"
import { historyOf, keepAsItStands } from "./versions-keep.ts"
import { settle } from "./versions-names.ts"
import {
  copyTexts,
  type History,
  type Joined,
  newId,
  type Row,
  readIndex,
  writeHistory,
} from "./versions-store.ts"
import { type ArtifactMutation, checkedPath } from "./workspace.ts"
import { type DraftChange, mutateDraft } from "./workspace-mutate.ts"
import { expectedSource } from "./workspace-payload.ts"

export type JoinChange =
  | Extract<ArtifactMutation, { action: "join" }>
  | { action: "part"; expected: string; id?: string }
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
  const pages = await ctx.fs.readdir(dirname(await checkedPath(ctx, home, file)))
  if (pages.filter((each) => each.endsWith(".html")).length > 1)
    throw new Error(`${nameOf(file)} has several pages; only single pages are joined.`)
}

/**
 * An older artifact whose newest version is exactly its files: they may go to Recently deleted, as long
 * as they still are what `expected` says.
 */
async function wholeVersion(ctx: Ctx, home: ArtifactHome, file: string) {
  const folder = folderArtifactOf(file) ? await folderRevision(home, file) : null
  const revision = await keepAsItStands({ ctx, home, file })
  const { id, history } = await historyOf({ ctx, home, file })
  const last = history.rows.at(-1)
  if (last?.revision !== revision || (folder && !last.page))
    throw new Error(
      `${nameOf(file)} has no version with all it shows yet. Draw and show it, or delete it instead.`,
    )
  if (folder && folder !== (await folderRevision(home, file)))
    throw new Error(`${nameOf(file)} changed meanwhile. Nothing was joined; try again.`)
  return { file, id, history, last: last.at, expected: folder ?? revision }
}
type Older = Awaited<ReturnType<typeof wholeVersion>>

/** The older one's versions in front of this one's own, by time among those joined before. */
async function copyIn(
  { ctx, home }: Joining,
  [own, to, join]: [string, History, string],
  older: Older,
) {
  const copies: Row[] = []
  for (const row of older.history.rows) {
    const { edit: _edit, over: _over, ...kept } = row
    const texts = await copyTexts(ctx, home, [older.id, own], row)
    copies.push({ ...kept, ...texts, from: { join, of: older.id } })
  }
  // Joined once more, after a try that was interrupted: the same version stands there once.
  const ids = new Set(copies.map(({ id }) => id))
  const others = to.rows.filter(({ id }) => !ids.has(id))
  const next = others.findIndex((row) => !row.from || row.at > older.last)
  const place = next === -1 ? others.length : next
  to.rows = [...others.slice(0, place), ...copies, ...others.slice(place)]
  const still = new Set(to.rows.map(({ from }) => from && `${from.join} ${from.of}`))
  const inner = older.history.joins.map((each) => ({ ...each, join, via: true as const }))
  to.joins = [
    ...to.joins.filter((each) => each.of !== older.id || still.has(`${each.join} ${each.of}`)),
    ...inner,
    { join, of: older.id, file: older.file },
  ]
}

async function joinArtifacts(at: Joining, asked: readonly string[]) {
  const { ctx, home, file } = at
  const files = [...new Set(asked)].filter((each) => each !== file)
  if (files.length === 0) throw new Error("Choose at least one older artifact.")
  await requireOpen(at, [file, ...files])
  for (const each of [file, ...files]) await joinable(ctx, home, each)
  const older: Older[] = []
  for (const each of files) older.push(await wholeVersion(ctx, home, each))
  await keepAsItStands(at)
  const { id, history } = await historyOf(at)
  const join = newId()
  for (const each of older.toSorted((a, b) => a.last - b.last))
    await copyIn(at, [id, history, join], each)
  await writeHistory(ctx, home, id, history)
  try {
    await joinComments(ctx, home, file, older)
    for (const { file: each, expected } of older)
      await moveDraft(at, each, { action: "deleteDraft", expected })
  } catch (cause) {
    await partArtifacts(at, join).catch(() => undefined)
    throw cause
  }
  return join
}

/** None of them is closed or decided: checked before any of them is read or kept. */
async function requireOpen({ ctx, home }: Joining, files: readonly string[]) {
  for (const [at, file] of files.entries()) {
    const change = at === 0 ? MARK : REMOVE
    const free = await guardPage(ctx, home, file, { change, exists: true })
    if (!free.ok) throw new Error(free.error.message)
  }
}
const MARK = { action: "part", expected: "" } as const
const REMOVE = { action: "deleteDraft", expected: "" } as const

/** Where each of them waits in Recently deleted; those that are back already need nothing. */
async function waiting({ ctx, home }: Joining, joins: readonly Joined[]) {
  const index = await settle(ctx, home)
  const kept = new Set((await deletedDrafts(ctx, home)).map((each) => each.managerRevision))
  const found: { file: string; receipt: string }[] = []
  for (const { of, file } of joins) {
    if (Object.values(index.names).includes(of)) continue
    const [receipt] =
      Object.entries(index.deleted).find(([, { names }]) => Object.values(names).includes(of)) ?? []
    if (!receipt || !kept.has(receipt))
      throw new Error("An older page is no longer in Recently deleted. Its versions stay here.")
    await requireVacant(ctx, home, folderArtifactOf(file)?.name ?? basename(file, ".html"))
    found.push({ file, receipt })
  }
  return found
}

/** The newest join taken back: each artifact has its file and its comments again, and this one its own. */
async function partArtifacts(at: Joining, asked?: string) {
  const { ctx, home, file } = at
  const { id, history } = await historyOf(at)
  const join = history.joins.at(-1)?.join
  if (!join) throw new Error("No artifact was joined to this one.")
  if (asked !== undefined && asked !== join)
    throw new Error("Another artifact was joined since. Nothing was undone.")
  const own = history.joins.filter((each) => each.join === join && !each.via)
  for (const { file: each, receipt } of await waiting(at, own))
    await moveDraft(at, each, { action: "restoreDraft", expected: receipt })
  const places = await placesOf(ctx, home, own)
  await partComments(ctx, home, file, places)
  history.rows = history.rows.filter(({ from }) => from?.join !== join)
  history.joins = history.joins.filter((each) => each.join !== join)
  await writeHistory(ctx, home, id, history)
}

/** The file each of them is now: one that came back before may have another name. */
async function placesOf(ctx: Ctx, home: ArtifactHome, joins: readonly Joined[]) {
  const { names } = await readIndex(ctx, home)
  const places = new Map<string, string>()
  for (const { of, file } of joins) {
    const name = Object.keys(names).find((each) => names[each] === of)
    places.set(of, name?.slice(name.indexOf(":") + 1) ?? file)
  }
  return places
}

export async function mutateJoin(ctx: Ctx, home: ArtifactHome, file: string, change: JoinChange) {
  const source = await expectedSource(ctx, await checkedPath(ctx, home, file), change)
  if (!source.ok) return source
  const at = { ctx, home, file }
  const { current: revision } = source.data
  if (change.action === "join")
    return ok({ file, revision, made: await joinArtifacts(at, change.older) })
  await requireOpen(at, [file])
  await partArtifacts(at, change.id)
  // Taken back by a person: the next show does not join them again.
  const { id, history } = await historyOf(at)
  const { after, ...rest } = history
  if (after) await writeHistory(ctx, home, id, rest)
  return ok({ file, revision })
}

/** `artifact new --after`: they are joined when the new page is shown for the first time. */
export async function joinLater(ctx: Ctx, home: ArtifactHome, file: string, older: string) {
  await joinable(ctx, home, older)
  const { id: after } = await historyOf({ ctx, home, file: older })
  const { id, history } = await historyOf({ ctx, home, file })
  await writeHistory(ctx, home, id, { ...history, after })
}

/** The artifact it follows, under the name that one has now. */
export async function waitingToJoin(ctx: Ctx, home: ArtifactHome, file: string) {
  const { after, joins } = (await historyOf({ ctx, home, file })).history
  if (!after || joins.some(({ of }) => of === after)) return undefined
  const { names } = await readIndex(ctx, home)
  if (!Object.values(names).includes(after)) return undefined
  const named = (await placesOf(ctx, home, [{ join: "", of: after, file: "" }])).get(after) ?? ""
  return (await ctx.fs.exists(await checkedPath(ctx, home, named))) ? named : undefined
}
