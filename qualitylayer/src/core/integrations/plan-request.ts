// Version 15 could send a Plan to GitHub for approval. Such a request, still open after the update,
// closes when the person approves the Plan in QualityLayer.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { findRequest, senderOf } from "./approval-git.ts"
import { exec, git, readSentFile, writeSentFile } from "./approval-store.ts"

const planRequestPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "outside-approval.json")

// Until version 17: `outside-approval.json`, a Plan 15.x sent to GitHub for approval.
/** Says who approved the Plan, closes its request and deletes its branch. Best effort, never in the way. */
export async function closePlanRequest(ctx: Ctx, task: Task): Promise<void> {
  const path = planRequestPath(task)
  const sent = await readSentFile(ctx, path)
  if (sent === null || sent.closed === true) return
  const root = task.repoRoot
  const url = sent.url ?? (await findRequest(ctx, root, sent))?.url
  if (url !== undefined) {
    const login = (await senderOf(ctx, root)) ?? sent.sender
    const comment = `Approved in QualityLayer by @${login}.`
    const closed = await exec(ctx, root, ["gh", "pr", "close", url, "--comment", comment])
    if (closed === null || closed.code !== 0) return
  }
  await git(ctx, root, ["push", "--quiet", "origin", "--delete", sent.branch])
  await writeSentFile(ctx, path, { ...sent, closed: true })
}
