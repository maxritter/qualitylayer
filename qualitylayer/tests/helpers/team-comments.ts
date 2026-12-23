// The comments an older, still sharing App left in a task folder (`team-comments.json`), for tests of
// the code that reads them. QualityLayer writes no new ones.

import { join } from "node:path"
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
