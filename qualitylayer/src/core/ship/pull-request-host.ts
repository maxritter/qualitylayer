// Asking a pull request's host for it: `gh` for GitHub, `bkt` for Bitbucket Data Center, in one shape.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { bitbucketPlace } from "./pr-address.ts"
import { bitbucketPull } from "./pr-bitbucket.ts"
import { type PrReviewer, readPullRequestRecord, writePullRequestRecord } from "./pr-record.ts"
import { FIELDS, type GhPull, reviewersOf } from "./pull-request-gh.ts"
import { readHere, run } from "./pull-request-run.ts"

/** The request as its host tells it now; null when that cannot be read here, or did not work. */
export async function askHost(
  ctx: Ctx,
  task: Task,
  asked: { url: string | null; branch?: string | undefined },
  fields = FIELDS,
): Promise<GhPull | null> {
  const { url, branch } = asked
  if (url !== null && !readHere(ctx, url)) return null
  if (url !== null && bitbucketPlace(url) !== null)
    return bitbucketPull(ctx, task, url).catch((cause: Error) =>
      noteUnread(ctx, task, cause.message),
    )
  const which = url ?? branch
  const seen = await run(ctx, task.repoRoot, [
    ...["gh", "pr", "view", ...(which === undefined ? [] : [which])],
    ...["--json", fields],
  ])
  if (seen === null || seen.code !== 0) return null
  try {
    return JSON.parse(seen.stdout) as GhPull
  } catch {
    return null
  }
}

/** The card says why the last read did not work, until one does. */
async function noteUnread(ctx: Ctx, task: Task, unread: string): Promise<null> {
  const record = await readPullRequestRecord(ctx, task)
  if (record !== null && record.unread !== unread)
    await writePullRequestRecord(ctx, task, { ...record, unread })
  return null
}

/**
 * Who was asked and who reviewed. On Bitbucket a push can take an approval away: the reviewer then stands
 * as asked again, and only the read before tells that they had approved.
 */
export function reviewersNow(pull: GhPull, before: PrReviewer[] = []): PrReviewer[] {
  const now = reviewersOf(pull)
  if (bitbucketPlace(pull.url) === null) return now
  const had = new Set(
    before.flatMap(({ name, state }) => (["approved", "lapsed"].includes(state) ? [name] : [])),
  )
  return now.map((each) =>
    each.state === "asked" && had.has(each.name) ? { ...each, state: "lapsed" } : each,
  )
}
