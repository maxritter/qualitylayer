// The change an automation's schedule opened last, and whether it is still open: until then its next time
// waits.

import type { Ctx } from "../../ctx.ts"
import type { LocalAutomationRuntimeState } from "../../factory-contracts.ts"
import { resolveRepo } from "../paths.ts"
import { readPullRequestRecord } from "../ship/pr-record.ts"
import { isArchived } from "../task/archive.ts"
import { loadTask } from "../task/store.ts"
import type { StoredAutomationEntry } from "./scheduler-state.ts"

export async function openChange(
  ctx: Ctx,
  checkoutRoot: string,
  { opened, waits }: Pick<StoredAutomationEntry, "opened" | "waits">,
): Promise<LocalAutomationRuntimeState["waitsFor"]> {
  if (opened === undefined) return undefined
  const repoCtx: Ctx = { ...ctx, env: { ...ctx.env, cwd: () => checkoutRoot } }
  const repo = await resolveRepo(repoCtx)
  const task = repo.ok ? await loadTask(repoCtx, repo.data, opened) : null
  if (!task || task.stage === "abandoned" || (await isArchived(ctx, task))) return undefined
  const request = await readPullRequestRecord(ctx, task)
  // Without a pull request the change ends with the person's approval.
  const open = request ? request.state === "open" : task.stage !== "shipped"
  return open
    ? { task: opened, pullRequest: request?.number ?? null, due: waits !== undefined }
    : undefined
}
