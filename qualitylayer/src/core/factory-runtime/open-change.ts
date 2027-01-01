// The change an automation's schedule opened last, and whether it is still open: until then its next time
// waits.

import type { Ctx } from "../../ctx.ts"
import type { LocalAutomationRuntimeState } from "../../factory-contracts.ts"
import { resolveRepo } from "../paths.ts"
import { followPullRequest } from "../ship/pr-life.ts"
import { readPullRequestRecord } from "../ship/pr-record.ts"
import { isArchived } from "../task/archive.ts"
import { loadTask } from "../task/store.ts"
import type { StoredAutomationEntry } from "./scheduler-state.ts"

/** That change while it is open; `anew` asks the host for a pull request that was open when last read. */
export async function openChange(
  ctx: Ctx,
  checkoutRoot: string,
  { opened, waits }: Pick<StoredAutomationEntry, "opened" | "waits">,
  anew = false,
): Promise<LocalAutomationRuntimeState["waitsFor"]> {
  if (opened === undefined) return undefined
  const repoCtx: Ctx = { ...ctx, env: { ...ctx.env, cwd: () => checkoutRoot } }
  const repo = await resolveRepo(repoCtx)
  const task = repo.ok ? await loadTask(repoCtx, repo.data, opened) : null
  if (!task || task.stage === "abandoned" || (await isArchived(ctx, task))) return undefined
  const known = await readPullRequestRecord(ctx, task)
  const asks = anew && known?.state === "open"
  // A host that does not answer leaves what was last read.
  const now = asks ? await followPullRequest(repoCtx, task).catch(() => null) : null
  const request = now ?? known
  // Without a pull request the change ends with the person's approval.
  const open = request ? request.state === "open" : task.stage !== "shipped"
  return open
    ? { task: opened, pullRequest: request?.number ?? null, due: waits !== undefined }
    : undefined
}
