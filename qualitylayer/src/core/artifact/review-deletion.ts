import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type Comment, commentsPath, readComments, writeComments } from "../gate/comment-types.ts"
import { reviewHolder, sameArtifact } from "./review-holder.ts"
import type { ArtifactHome } from "./store.ts"

type ReceiptChange = { deleted: string } | { restored: string }

function changeReceipt(row: Comment, action: ReceiptChange) {
  if ("deleted" in action)
    return row.artifactReviewTrash === undefined
      ? { ...row, artifactReviewTrash: action.deleted }
      : row
  if (row.artifactReviewTrash !== action.restored) return row
  const { artifactReviewTrash: _trash, ...rest } = row
  return rest
}

/** A deleted project draft's requests follow its recovery receipt, not a future draft of that name. */
export async function changeLibraryReview(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  action: ReceiptChange,
): Promise<void> {
  if (home.scope !== "project") return
  const holder = await reviewHolder(ctx, home)
  if (!(await ctx.fs.exists(commentsPath(holder)))) return
  await ctx.fs.withLock(join(holder.runtimeDir, "comments.lock"), async () => {
    const rows = await readComments(ctx, holder)
    const next = rows.map((row) => (sameArtifact(file, row.doc) ? changeReceipt(row, action) : row))
    if (next.some((row, i) => row !== rows[i])) await writeComments(ctx, holder, next)
  })
}
