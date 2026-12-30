// Whether a task can get a pull request now, and `ship create --opened`: the address of one that was
// opened on its host itself.

import { FINAL, readGate } from "../../core/gate/gate-types.ts"
import { readByGh, unreadWords } from "../../core/ship/pr-address.ts"
import { canCreatePullRequest } from "../../core/ship/publish-choices.ts"
import { readHere } from "../../core/ship/pull-request.ts"
import { keepOpened } from "../../core/ship/request-opened.ts"
import { APPROVE_BY_WORDS } from "../../core/task/prompt-words.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { TaskDetail } from "../../server/api.ts"
import { refuseArchived } from "../../server/api-projects.ts"

const bad = (message: string) => err({ code: "bad_args", message })

/** Why this task has no request to create or to keep now; `again` lets a kept one be named anew. */
export async function readyForRequest(
  ctx: Ctx,
  task: Task,
  detail: TaskDetail,
  again: (url: string) => boolean = () => false,
): Promise<Result<null>> {
  const open = await refuseArchived(ctx, task, "creating its pull request")
  if (!open.ok) return open
  const gate = await readGate(ctx, task)
  if (gate?.target === FINAL && gate.decision === "pending" && gate.settled !== true)
    return bad(
      `The change is not approved yet, so nothing was committed or pushed. When the person's words approve it as well, run \`${APPROVE_BY_WORDS}\` first, then this again.`,
    )
  const { state, url = "" } = detail.pullRequest ?? {}
  if (canCreatePullRequest(detail) || (state === "open" && again(url))) return ok(null)
  if (state === undefined) return bad("This task has no change to open a pull request for.")
  return bad(
    `This task has a pull request already${detail.pullRequest?.followed ? ` (${state})` : ""}: ${url}`,
  )
}

/** The request stands on its host; one opened there before can be named anew. */
export async function keepAddress(
  ctx: Ctx,
  task: Task,
  detail: TaskDetail,
  address: string,
): Promise<Result<unknown>> {
  const now = await readyForRequest(ctx, task, detail, (url) => !readByGh(url))
  if (!now.ok) return now
  const kept = await keepOpened(ctx, task, address)
  if (!kept.ok) return kept
  const { url } = kept.data
  const message = readHere(ctx, url)
    ? "The task follows this pull request."
    : `The task keeps this pull request. ${unreadWords(url)}`
  return ok({ task: task.slug, ...kept.data, message })
}
