// The comments of artifacts that are joined: each remembers the artifact it was on before every join, by its
// id, and goes back there step by step.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type Comment, readComments, writeComments } from "../gate/comment-types.ts"
import { reviewHolder } from "./review-holder.ts"
import { type ArtifactHome, commentsHolder } from "./store.ts"

async function carryComments(ctx: Ctx, home: ArtifactHome, turn: (row: Comment) => Comment) {
  for (const holder of [commentsHolder(ctx, home), await reviewHolder(ctx, home)])
    await ctx.fs.withLock(join(holder.runtimeDir, "comments.lock"), async () => {
      const rows = await readComments(ctx, holder)
      const next = rows.map(turn)
      if (next.some((row, at) => row !== rows[at])) await writeComments(ctx, holder, next)
    })
}

export const joinComments = (
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  older: readonly { file: string; id: string }[],
) =>
  carryComments(ctx, home, (row) => {
    const from = older.find((each) => each.file === row.doc)
    if (!from || row.artifactReviewTrash !== undefined) return row
    const before = row.artifactFrom ?? []
    return { ...row, doc: file, artifactFrom: [...before, { of: from.id, doc: row.doc }] }
  })

/** `places`: the page each artifact is now, by its id. */
export const partComments = (
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  places: ReadonlyMap<string, string>,
) =>
  carryComments(ctx, home, (row) => {
    const from = row.artifactFrom ?? []
    const doc = row.doc === file ? places.get(from.at(-1)?.of ?? "") : undefined
    if (!doc) return row
    const { artifactFrom: _from, ...rest } = row
    return { ...rest, doc, ...(from.length > 1 ? { artifactFrom: from.slice(0, -1) } : {}) }
  })
