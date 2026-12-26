import { readShipRecord } from "../core/ship/choice.ts"
import { type PullRequestLife, pullRequestLife } from "../core/ship/pr-life.ts"
import { readPullRequestRecord } from "../core/ship/pr-record.ts"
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
    const number = /\/pull\/(\d+)/.exec(record.url)?.[1]
    return number !== undefined ? `PR #${number}` : "pull request"
  }
  return record?.choice === "commands" ? "approved, pushed by you" : "approved"
}

async function pullRequestOpening(ctx: Ctx, task: Task): Promise<PullRequestLife | null> {
  const ship = await readShipRecord(ctx, task)
  if (ship?.choice !== "pull-request" || (ship.state !== "opening" && ship.state !== "open"))
    return null
  const number = Number(/\/pull\/(\d+)\/?$/.exec(ship.url ?? "")?.[1] ?? Number.NaN)
  return {
    url: ship.url ?? "",
    number: Number.isFinite(number) ? number : null,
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
  if (task.stage !== "shipped") return {}
  const life = (await pullRequestLife(ctx, task)) ?? (await pullRequestOpening(ctx, task))
  if (life === null) return {}
  const since = life.waiting.since
  return { pullRequest: life, ...(since !== null ? { waitingSince: since } : {}) }
}
