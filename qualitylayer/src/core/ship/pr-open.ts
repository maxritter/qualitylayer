// A shipped task whose pull request is followed and still open is not finished: the review triage
// and its fix round run on it. This is the one place that says so; every command that finds "the
// open task" (`resolveTask`) and the turn guard ask here. A merged or closed pull request, one that
// is not followed here and a task that never had one leave the shipped task closed as before.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { requestTasks } from "./pr-beside.ts"
import { stillFollowed } from "./pr-gate-words.ts"
import { readPullRequestRecord } from "./pr-record.ts"
import { readHere } from "./pull-request-run.ts"

/** The requests of a task that are read here and not over yet: open, or with a gate after the merge to pass. */
export async function followedRequests(ctx: Ctx, task: Task): Promise<Task[]> {
  const followed: Task[] = []
  for (const request of await requestTasks(ctx, task)) {
    const record = await readPullRequestRecord(ctx, request)
    if (record !== null && readHere(ctx, record.url) && stillFollowed(record))
      followed.push(request)
  }
  return followed
}

/** The task is shipped and one of its pull requests is still followed. */
export const followsOpenPullRequest = async (ctx: Ctx, task: Task): Promise<boolean> =>
  task.stage === "shipped" && (await followedRequests(ctx, task)).length > 0
