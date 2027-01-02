// What happens to an artifact's file, and which history its name has then. Each change is written down
// before the file is touched and settled after it, or by whoever comes next, from the files as they are.

import { dirname } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { ARTIFACT_SOURCE_MAX_BYTES } from "../home-caps.ts"
import { folderArtifactOf } from "./format.ts"
import type { ArtifactHome } from "./store.ts"
import {
  type Index,
  nameOf,
  type Pending,
  readHistory,
  readIndex,
  writeHistory,
  writeIndex,
} from "./versions-store.ts"
import { boundedRead, checkedPath, sourceRevision } from "./workspace.ts"

/** A page that grew past what a page may hold is some other text than the one written down. */
async function revisionAt(ctx: Ctx, path: string) {
  if (!(await ctx.fs.exists(path))) return "0"
  const large = ((await ctx.fs.stat?.(path))?.size ?? 0) > ARTIFACT_SOURCE_MAX_BYTES
  return large ? "large" : sourceRevision(await boundedRead(ctx, path))
}

/** A draft on its way to Recently deleted, or back: its pages have their names where its files are. */
async function settleAside(ctx: Ctx, index: Index, receipt: string) {
  const aside = index.deleted[receipt]
  if (!aside) return
  if (!(await ctx.fs.lstat?.(aside.payload))) {
    delete index.deleted[receipt]
    return
  }
  for (const kind of ["names", "gone"] as const)
    for (const [name, id] of Object.entries(aside[kind]))
      if (index[kind][name] === id) delete index[kind][name]
}

/** A page renamed, or deleted for good: it happened where the file is no longer what it was. */
async function settleMove(ctx: Ctx, index: Index, move: Extract<Pending, { do: "move" }>) {
  const { from, to, revision, fromPath, toPath } = move
  const left = (await revisionAt(ctx, fromPath)) !== revision
  const there = toPath ? await revisionAt(ctx, toPath) : undefined
  const done = there === undefined ? left : there === revision || (there !== "0" && left)
  const id = index.names[from]
  if (!done || !id) return
  delete index.names[from]
  if (to) index.names[to] = id
  else index.gone[from] = id
}

/** A version used again, or that taken back: it is one only where the page is that one. */
async function settleUse(ctx: Ctx, home: ArtifactHome, use: Extract<Pending, { do: "use" }>) {
  const now = await revisionAt(ctx, use.path)
  if (now === use.present || now !== use.absent) return
  const history = await readHistory(ctx, home, use.of)
  const rows = history.rows.filter(({ id }) => id !== use.row)
  if (rows.length < history.rows.length) await writeHistory(ctx, home, use.of, { ...history, rows })
}

async function finish(ctx: Ctx, home: ArtifactHome, index: Index, pending: Pending) {
  if (pending.do === "aside") await settleAside(ctx, index, pending.receipt)
  else if (pending.do === "move") await settleMove(ctx, index, pending)
  else await settleUse(ctx, home, pending)
  await writeIndex(ctx, home, index)
}

/** The index, once what was under way is finished or taken back. */
export async function settle(ctx: Ctx, home: ArtifactHome): Promise<Index> {
  const { pending, ...index } = await readIndex(ctx, home)
  if (pending) await finish(ctx, home, index, pending)
  return index
}

/** Before a page is renamed to `to`, or deleted for good. */
export async function movingPage(
  ctx: Ctx,
  home: ArtifactHome,
  { file, to, revision }: { file: string; to?: string; revision: string },
) {
  const index = await readIndex(ctx, home)
  const from = await nameOf(ctx, home, file)
  const fromPath = await checkedPath(ctx, home, file)
  const next = to && {
    ...{ to: await nameOf(ctx, home, to), toPath: await checkedPath(ctx, home, to) },
  }
  if (next) delete index.names[next.to]
  index.pending = { do: "move", from, fromPath, revision, ...next }
  await writeIndex(ctx, home, index)
}

/** Before a page is created by a command: what had its name before is not part of it. */
export async function freeName(ctx: Ctx, home: ArtifactHome, file: string) {
  const index = await readIndex(ctx, home)
  const name = await nameOf(ctx, home, file)
  if (!index.names[name]) return
  delete index.names[name]
  await writeIndex(ctx, home, index)
}

/** Before a draft moves to Recently deleted: its receipt has the history of each of its pages. */
export async function settingAside(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  { receipt, payload }: { receipt: string; payload: string },
) {
  const index = await readIndex(ctx, home)
  const name = await nameOf(ctx, home, file)
  const folder = folderArtifactOf(file) && `${dirname(name)}/`
  const its = (names: Index["names"]) =>
    Object.fromEntries(
      Object.entries(names).filter(([each]) => (folder ? each.startsWith(folder) : each === name)),
    )
  index.deleted[receipt] = { payload, names: its(index.names), gone: its(index.gone) }
  index.pending = { do: "aside", receipt }
  await writeIndex(ctx, home, index)
}

/** Before it comes back: its pages have their histories again. */
export async function bringingBack(ctx: Ctx, home: ArtifactHome, receipt: string) {
  const index = await readIndex(ctx, home)
  const aside = index.deleted[receipt]
  if (!aside) return
  Object.assign(index.names, aside.names)
  Object.assign(index.gone, aside.gone)
  index.pending = { do: "aside", receipt }
  await writeIndex(ctx, home, index)
}
