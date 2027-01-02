// Which history a name has, while pages are renamed, deleted and brought back. The index is written before
// the files move, so a move that was interrupted is read from where they are.

import { dirname } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { folderArtifactOf } from "./format.ts"
import { type ArtifactHome, artifactPath } from "./store.ts"
import { type Index, readIndex, writeIndex } from "./versions-store.ts"

/** A draft on its way to Recently deleted, or back: its pages have their names where its files are. */
async function settleDeleted(ctx: Ctx, index: Index) {
  for (const [receipt, aside] of Object.entries(index.deleted)) {
    const both = (["files", "gone"] as const).flatMap((kind) =>
      Object.keys(aside[kind])
        .filter((file) => index[kind][file] === aside[kind][file])
        .map((file) => ({ kind, file })),
    )
    if (both.length === 0) continue
    if (!(await ctx.fs.lstat?.(aside.payload))) delete index.deleted[receipt]
    else for (const { kind, file } of both) delete index[kind][file]
  }
}

/** A page on its way to another name has both until one of them is no longer there. */
async function settleRenamed(ctx: Ctx, home: ArtifactHome, { files }: Index) {
  for (const [file, id] of Object.entries(files)) {
    if (Object.values(files).filter((each) => each === id).length < 2) continue
    const path = artifactPath(home, file)
    if (path && !(await ctx.fs.exists(path))) delete files[file]
  }
}

export async function settleNames(ctx: Ctx, home: ArtifactHome): Promise<Index> {
  const index = await readIndex(ctx, home)
  const before = JSON.stringify(index)
  await settleDeleted(ctx, index)
  const ids = Object.values(index.files)
  if (new Set(ids).size < ids.length) await settleRenamed(ctx, home, index)
  if (JSON.stringify(index) !== before) await writeIndex(ctx, home, index)
  return index
}

/** Before a file is renamed both names have its history; `settleNames` drops the one that is gone. */
export async function renaming(ctx: Ctx, home: ArtifactHome, from: string, to: string) {
  const index = await readIndex(ctx, home)
  const id = index.files[from]
  if (id) index.files[to] = id
  else delete index.files[to]
  await writeIndex(ctx, home, index)
}

/** A page deleted for good: its name finds its versions until another page is kept under it. */
export async function pageGone(ctx: Ctx, home: ArtifactHome, file: string) {
  const index = await readIndex(ctx, home)
  const id = index.files[file]
  if (!id) return
  index.gone[file] = id
  delete index.files[file]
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
  const folder = folderArtifactOf(file) && `${dirname(file)}/`
  const its = ([name]: [string, string]) => (folder ? name.startsWith(folder) : name === file)
  const ofIts = (names: Index["files"]) => Object.fromEntries(Object.entries(names).filter(its))
  const names = { files: ofIts(index.files), gone: ofIts(index.gone) }
  if (Object.keys({ ...names.files, ...names.gone }).length === 0) return
  index.deleted[receipt] = { payload, ...names }
  await writeIndex(ctx, home, index)
}

/** Before it comes back: its pages have their histories again, also one deleted by an earlier release. */
export async function bringingBack(ctx: Ctx, home: ArtifactHome, file: string, receipt: string) {
  const index = await readIndex(ctx, home)
  const aside = index.deleted[receipt]
  const old = index.gone[file]
  if (aside) {
    Object.assign(index.files, aside.files)
    Object.assign(index.gone, aside.gone)
  } else if (old) {
    index.files[file] = old
    delete index.gone[file]
  }
  await writeIndex(ctx, home, index)
}
