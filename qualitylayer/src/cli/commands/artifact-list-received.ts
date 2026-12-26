// The rows of `artifact list` for pages someone else shared: what such a page says about itself stands
// quoted, beside the name and the file it has here.

import { quotedBlock } from "../../core/quoted.ts"
import { receivedPages } from "../../core/share/received.ts"
import { artifactPage, taskPage } from "../../core/share/records.ts"
import type { Ctx } from "../../ctx.ts"

type Row = { name: string; scope: string; task?: string }
const THEIR_WORDS = ["title", "purpose", "changed", "sections", "pages"] as const

const pageOf = ({ name, scope, task = "" }: Row): string =>
  scope === "task" ? taskPage(task, name) : artifactPage(name, scope === "lasting")

function quoted<T extends Row>(row: T): T {
  const rest: Record<string, unknown> = { ...row }
  const said: Record<string, unknown> = {}
  for (const field of THEIR_WORDS) {
    if (rest[field] !== undefined) said[field] = rest[field]
    delete rest[field]
  }
  return {
    ...rest,
    from_someone_else: true,
    words: quotedBlock(JSON.stringify(said)),
  } as unknown as T
}

/** `task`: the task whose designs the rows are, where a row does not say it. */
export async function withTheirsQuoted<T extends Row>(
  ctx: Ctx,
  repoId: string,
  rows: readonly T[],
  task?: string,
): Promise<T[]> {
  const theirs = await receivedPages(ctx, repoId)
  return rows.map((row) =>
    theirs.has(pageOf({ ...(task ? { task } : {}), ...row })) ? quoted(row) : row,
  )
}
