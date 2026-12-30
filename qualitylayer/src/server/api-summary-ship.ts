import { requestNumber } from "../core/integrations/review-destination.ts"
import { readShipRecord } from "../core/ship/choice.ts"
import { pullRequestLife } from "../core/ship/pr-life-view.ts"
import { readPullRequestRecord } from "../core/ship/pr-record.ts"
import type { PullRequestLife } from "../core/ship/pr-words.ts"
import { ghInstalled } from "../core/ship/pull-request.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"

export async function closedHow(ctx: Ctx, task: Task): Promise<string> {
  if (task.stage === "abandoned") return "closed without shipping"
  const life = await readPullRequestRecord(ctx, task)
  if (life?.state === "merged")
    return life.number !== null ? `merged · PR #${life.number}` : "merged"
  if (life?.state === "closed") return "closed"
  const record = await readShipRecord(ctx, task)
  if (record?.choice === "pull-request" && record.url !== undefined) {
    const number = requestNumber(record.url)
    return number !== null ? `PR #${number}` : "pull request"
  }
  return record?.choice === "commands" ? "approved, pushed by you" : "approved"
}

async function pullRequestOpening(ctx: Ctx, task: Task): Promise<PullRequestLife | null> {
  const ship = await readShipRecord(ctx, task)
  if (ship?.choice !== "pull-request" || (ship.state !== "opening" && ship.state !== "open"))
    return null
  return {
    url: ship.url ?? "",
    number: requestNumber(ship.url ?? ""),
    state: "open",
    head: "",
    base: "",
    branch: task.branch ?? "",
    checks: [],
    threads: [],
    changesRequested: false,
    reviewers: [],
    stats: null,
    readAt: 0,
    followed: ghInstalled(ctx),
    waiting: {
      threads: 0,
      threadIds: [],
      failing: 0,
      changes: false,
      fixReady: false,
      left: false,
      since: null,
    },
  }
}

export async function pullRequestOfSummary(
  ctx: Ctx,
  task: Task,
): Promise<{ pullRequest?: PullRequestLife; waitingSince?: number }> {
  // Kept before the final approval: the App links to it, and nothing of it waits on the person yet.
  if (task.stage === "implement" || task.stage === "verify") {
    const kept = await pullRequestLife(ctx, task)
    return kept === null ? {} : { pullRequest: kept }
  }
  if (task.stage !== "shipped") return {}
  const life = (await pullRequestLife(ctx, task)) ?? (await pullRequestOpening(ctx, task))
  if (life === null) return {}
  const since = life.waiting.since
  return { pullRequest: life, ...(since !== null ? { waitingSince: since } : {}) }
}
