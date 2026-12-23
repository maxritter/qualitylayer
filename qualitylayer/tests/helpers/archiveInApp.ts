import { resolveLifecycleTask } from "../../src/cli/commands/task-lifecycle.ts"
import { realCtx } from "../../src/ctx.ts"
import { putArchived } from "../../src/server/api.ts"
import type { TmpRepo } from "./tmpRepo.ts"

/** Archives a task as the App's menu does: a test that is not about who may needs no words for it. */
export async function archiveInApp(repo: TmpRepo, slug: string): Promise<void> {
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const found = await resolveLifecycleTask(ctx, slug)
  if (!found.ok) throw new Error(found.error.message)
  const { repoId } = found.data
  const archived = await putArchived(ctx, `${repoId}~${slug}`, { archived: true })
  if (!archived.ok) throw new Error(archived.error.message)
}
