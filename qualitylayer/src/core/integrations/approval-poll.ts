import type { Ctx } from "../../ctx.ts"
import * as gate from "../gate/gate.ts"
import { reviewsCounted } from "../gate/gate-record-guards.ts"
import { clearShipRecord, readShipRecord, writeShipRecord } from "../ship/choice.ts"
import type { Task } from "../task/store.ts"
import { requestFor } from "./approval-git.ts"
import { type Read, type Review, readGitHub } from "./approval-github.ts"
import { readSent, type Sent, writeSent } from "./approval-store.ts"

type NamedSent = Sent & { url: string; number: number }

/** Each reviewer's last word: a comment settles nothing, and what came later replaces an approval. */
function lastWords(reviews: readonly Review[]): Review[] {
  const last = new Map<string, Review>()
  for (const review of reviews)
    if (["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state))
      last.set(review.login, review)
  return [...last.values()]
}

/**
 * Whether a writer's request for changes is still open, on whichever commit: GitHub holds a merge then too.
 * While GitHub cannot say whether its author writes here, it holds as well.
 */
async function changesWanted(words: readonly Review[], read: Read): Promise<boolean> {
  for (const { state, login } of words)
    if (state === "CHANGES_REQUESTED" && login !== "" && (await read.permission(login)) !== "none")
      return true
  return false
}

/**
 * The first review that approves the pushed commit: not the sender's, not counted before, by a writer,
 * while no other writer's request for changes is open.
 */
async function approvingReview(
  sent: NamedSent,
  read: Read,
  counted: Awaited<ReturnType<typeof reviewsCounted>>,
): Promise<Review | null> {
  if (read.head !== sent.head) return null
  const words = lastWords(read.reviews)
  for (const review of words) {
    if (review.state !== "APPROVED" || review.commit !== sent.head) continue
    if (review.login === "" || review.login === sent.sender) continue
    if (sent.seen.includes(review.id) || counted(review)) continue
    if ((await read.permission(review.login)) === "write")
      return (await changesWanted(words, read)) ? null : review
  }
  return null
}

/** The approval as the final review's, shipped through its request. */
async function settleOutside(ctx: Ctx, task: Task, sent: NamedSent, review: Review): Promise<void> {
  // The closing reads how the change ships, so that is written first.
  const before = await readShipRecord(ctx, task)
  await writeShipRecord(ctx, task, { choice: "pull-request", state: "open", url: sent.url })
  const recorded = await gate.record(ctx, task, "approved", {
    by: "outside",
    outside: {
      via: "github",
      url: review.url,
      id: review.id,
      login: review.login,
      revision: sent.head,
    },
  })
  // Refused for now, as when the checkout moved: the approval stands for the next look.
  if (recorded.ok) await writeSent(ctx, task, { ...sent, seen: [...sent.seen, review.id] })
  else if (before === null) await clearShipRecord(ctx, task)
  else await writeShipRecord(ctx, task, before)
}

/**
 * Reads the pushed branch's pull request once while its gate is open. An approving review with no open
 * request for changes beside it settles the final review; a closed request is recorded as closed. Comments are never passed on from here: the
 * person hands them to the agent on the pull request page.
 */
export async function recordOutsideApproval(ctx: Ctx, task: Task): Promise<void> {
  const pushed = await readSent(ctx, task)
  if (pushed === null || pushed.closed === true) return
  // Nothing to read until the person created the pull request on GitHub's page.
  const found = await requestFor(ctx, task, pushed)
  if (found?.url === undefined || found.number === undefined) return
  const sent: NamedSent = { ...found, url: found.url, number: found.number }
  const read = await readGitHub(ctx, task.repoRoot, sent)
  if (read === null) return
  if (!read.open) return writeSent(ctx, task, { ...sent, closed: true })
  const review = await approvingReview(sent, read, await reviewsCounted(ctx, task))
  if (review !== null) await settleOutside(ctx, task, sent, review)
}
