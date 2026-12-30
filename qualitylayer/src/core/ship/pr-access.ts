// Who may speak to the agent on a pull request: a review thread with any comment by someone who cannot
// write to the repository is held for the person (anyone can comment on a public repository, and a
// thread's words reach the agent), whether that comment opened the thread or replied in it. So is a
// comment outside the threads by such a person. Write
// access is read the way the GitHub approval reads it, with the person's own `gh`, once per commenter
// and pull request: definite answers stay in the pull request's record.
//
// A hand-over covers the outside comments the thread held when the person handed it over, as they read
// then (`heldMark`); a later comment by someone without write access, or an edit of one handed over,
// holds the thread again.

import { createHash } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import { writePermission } from "../review/review-only-source.ts"
import type { Task } from "../task/store.ts"
import { bitbucketPlace } from "./pr-address.ts"
import { bitbucketAccess } from "./pr-bitbucket.ts"
import type { PrAccess } from "./pr-record.ts"
import type { PrComment, PrConversation, PrRemark, PrThread } from "./pr-threads.ts"

/** A GitHub login as an account (an Enterprise Managed User's too) has it; anything else is never put into an API path. */
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,38})$/

/** The repository of a pull request address, as `owner/name`; null for another address. */
const repoOf = (url: string): string | null =>
  url.match(/^https:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/\d+/)?.[1] ?? null

type Written = Pick<PrComment, "by" | "bot"> & { mine?: boolean }

/** Inside without a lookup: the signed-in person's own words, and a review app's (GitHub's Bot). */
const insideAnyway = (comment: Written): boolean => comment.mine === true || comment.bot

/** Written by someone who cannot write to the repository, or is not known to. */
export const isOutside = (comment: Written, access: PrAccess): boolean =>
  !insideAnyway(comment) && access[comment.by] !== "write"

/** The comments of a thread written by someone who cannot write to the repository (or is not known to). */
export function outsideComments(thread: PrThread, access: PrAccess): PrComment[] {
  return thread.comments.filter((c) => isOutside(c, access))
}

/** What a hand-over covers: a comment's id with a digest of its words, so an edited one is not covered. */
export const heldMark = ({ id, text }: Pick<PrComment, "id" | "text">): string =>
  `${id}:${createHash("sha256").update(text).digest("hex")}`

/** The thread is held: it has an outside comment the person has not handed over (`handed`: their marks). */
export function isHeld(
  thread: PrThread,
  access: PrAccess,
  handed: ReadonlySet<string> = new Set(),
): boolean {
  return outsideComments(thread, access).some((c) => !handed.has(heldMark(c)))
}

/** What the agent may read of a conversation: all of it but what is held for the person. */
export function readable(
  { threads, remarks }: PrConversation,
  access: PrAccess,
  handed: ReadonlyMap<string, { comments: readonly string[] }>,
): PrConversation {
  return {
    threads: threads.filter((t) => !isHeld(t, access, new Set(handed.get(t.id)?.comments ?? []))),
    remarks: remarks.filter(
      (r: PrRemark) =>
        !isOutside(r, access) || handed.get(r.id)?.comments.includes(heldMark(r)) === true,
    ),
  }
}

/**
 * Who can write, for every commenter not asked before on this pull request: `known` is what the
 * record already holds. A definite answer is kept; a lookup `gh` could not answer is not, so the next
 * read asks again, and meanwhile the commenter reads as outside. A login GitHub could not have made
 * is never asked and stays outside.
 */
export async function accessFor(
  ctx: Ctx,
  task: Pick<Task, "repoRoot">,
  url: string,
  { threads, remarks }: PrConversation,
  known: PrAccess,
): Promise<PrAccess> {
  if (bitbucketPlace(url) !== null)
    return bitbucketAccess(ctx, task, url, { threads, remarks }, known)
  const access: PrAccess = { ...known }
  const asked = new Set<string>()
  const repo = repoOf(url)
  for (const comment of [...threads.flatMap((t) => t.comments), ...remarks] as Written[]) {
    const login = comment.by
    if (insideAnyway(comment) || access[login] !== undefined || asked.has(login)) continue
    asked.add(login)
    // "someone" is how a comment without an author (a deleted account) is named: never asked.
    if (repo === null || !LOGIN.test(login) || login === "someone") {
      access[login] = "none"
      continue
    }
    const answer = await writePermission(ctx, task.repoRoot, repo, login)
    if (answer !== null) access[login] = answer
  }
  return access
}
