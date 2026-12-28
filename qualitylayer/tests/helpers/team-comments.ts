// The comments an older, still sharing App left in a task folder (`team-comments.json`), for tests of
// the code that reads them. QualityLayer writes no new ones.

import { join } from "node:path"
import type { ReviewEvent } from "../../src/core/review/threads.ts"
import type { Incoming, TeamComment } from "../../src/core/team/comments.ts"
import { readTeamComments } from "../../src/core/team/comments.ts"
import type { Ctx } from "../../src/ctx.ts"

export async function storeTeamComments(
  ctx: Ctx,
  task: { runtimeDir: string },
  incoming: Incoming[],
): Promise<void> {
  const added: TeamComment[] = incoming.map((c) => ({ ...c, id: `${c.source}-${c.remote_id}` }))
  const rows = [...(await readTeamComments(ctx, task)), ...added]
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.writeFile(join(task.runtimeDir, "team-comments.json"), JSON.stringify(rows))
}

/** A word of the review as that App wrote it into a comment: its structure rides in `quote`. */
export function asWritten(event: ReviewEvent): Pick<TeamComment, "doc" | "quote" | "remark"> {
  const { id: _id, by: _by, at: _at, src: _src, ...body } = event
  const { text, note, ...head } = { text: undefined, note: undefined, ...body }
  return { doc: "review", quote: JSON.stringify(head), remark: text ?? note ?? "commented" }
}
