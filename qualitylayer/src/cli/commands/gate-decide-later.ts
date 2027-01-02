// `gate decide approve` on a change that is approved already: the commits or edits made since, as
// *Changes since your approval* in the App does. The person's words count from when the last of them was made.

import { dirname, join } from "node:path"
import type { LedPart } from "../../core/handoff/part-lead.ts"
import { approveChange, type LandingState, landingView } from "../../core/ship/landing.ts"
import { pendingHead } from "../../core/ship/landing-pending.ts"
import { readPullRequestRecord } from "../../core/ship/pr-record.ts"
import { requestWords } from "../../core/ship/publish-choices.ts"
import { openedByHand, publishFacts } from "../../core/ship/publish-facts.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { personDecides } from "./person-words.ts"

/**
 * What waits, named as `approveChange` takes it, on the approval it was seen with. Nothing does once a
 * pull request is open: the merge accepts what it carries.
 */
async function waiting(ctx: Ctx, task: Task, landing: LandingState | null) {
  if (landing?.state !== "landing") return null
  if ((await readPullRequestRecord(ctx, task))?.state === "open") return null
  const head = pendingHead(landing)
  if (head !== null) return { head, scope: landing.scope }
  // Commits under approved files that no commit holds yet: they would go out with them.
  const facts = landing.uncommitted === undefined ? null : await publishFacts(ctx, task)
  return facts?.ok ? (facts.data.blocked?.since ?? null) : null
}

/** When it was made: the commit's time, or that of the file written last; a deleted one's folder tells it. */
async function madeAt(ctx: Ctx, task: Task, head: string, files: readonly string[]) {
  if (!head.startsWith("files:")) {
    const shown = await ctx.git.run(task.repoRoot, ["show", "-s", "--format=%ct", head])
    return Number(shown.stdout.trim()) * 1000
  }
  const written = async (path: string): Promise<number> => {
    const seen = await ctx.fs.stat?.(path)
    return seen?.mtimeMs ?? (path === task.repoRoot ? ctx.clock.now() : written(dirname(path)))
  }
  if (files.length === 0) return ctx.clock.now()
  return Math.max(...(await Promise.all(files.map((path) => written(join(task.repoRoot, path))))))
}

/** Approve what was made since the approval; null when nothing waits. */
export async function approveLater(
  ctx: Ctx,
  task: Task,
  asked: string | undefined,
  part: LedPart | null = null,
): Promise<Result<unknown> | null> {
  const landing = await landingView(ctx, task)
  const now = await waiting(ctx, task, landing)
  if (now === null) return null
  const said = await personDecides(ctx, task, {
    quote: asked,
    since: await madeAt(ctx, task, now.head, landing?.uncommitted?.changed ?? []),
    what: "approves what was made since their approval",
    command: "gate decide approve",
    part,
  })
  if (!said.ok) return said
  const approved = await approveChange(ctx, task, now.head, now.scope)
  if (!approved.ok) return approved
  return ok({
    task: task.slug,
    decision: "approved",
    message: `What was made since the approval is approved too. When their words ask for the pull request, ${requestWords(task.slug, await openedByHand(ctx, task))}`,
  })
}
