// The task routes a POST reaches by its fourth path part (`/api/tasks/<id>/<part>…`).

import { syncTaskToJira } from "../core/integrations/jira-sync.ts"
import { postReviewComment } from "../core/review/review-only-task.ts"
import { type Ctx, err, ok } from "../ctx.ts"
import * as api from "./api.ts"
import { locate } from "./api-locate.ts"
import { body, json } from "./http-result.ts"
import type { Opener } from "./open-file.ts"
import { readAnswerRequest } from "./question-files.ts"
import type { RunAttachments } from "./runs.ts"
import { wakeTaskSession } from "./task-wake.ts"
import { retryPendingWakes } from "./task-wake-manual.ts"
import { postVerifyFeedback } from "./verify-feedback.ts"

async function handleTaskQuestionPost(
  ctx: Ctx,
  id: string,
  parts: string[],
  request: Request,
): Promise<Response | null> {
  if (parts.length !== 5) return null
  if (parts[4] === "answer" || parts[4] === "change") {
    const post = parts[4] === "answer" ? api.postQuestionAnswer : api.postQuestionChange
    const parsed = await readAnswerRequest(request)
    return json(parsed.ok ? await post(ctx, id, parsed.data.body, parsed.data.files) : parsed)
  }
  if (parts[4] === "cancel") return json(await api.postQuestionCancel(ctx, id))
  return null
}

export type TaskPostExtras = {
  opener: Opener
  runs?: RunAttachments
}

export type TaskPostHandler = (
  ctx: Ctx,
  id: string,
  parts: string[],
  request: Request,
  extras: TaskPostExtras,
) => Promise<Response | null>

export const TASK_POST_HANDLERS: Record<string, TaskPostHandler> = {
  // A review's drafted comment, posted on the person's click, as them, with their own gh.
  "review-post": async (ctx, id, parts) => {
    if (parts.length !== 4) return null
    const found = await locate(ctx, id)
    return json(found.ok ? await postReviewComment(ctx, found.data.task) : found)
  },
  viewing: async (ctx, id, parts, request) =>
    parts.length === 4 ? json(await api.postViewing(ctx, id, await body(request))) : null,
  open: async (ctx, id, _parts, request, extras) =>
    json(await api.openTaskFile(ctx, id, await body(request), extras.opener)),
  comments: async (ctx, id, parts, request) => {
    if (parts[4] === "build") return json(await api.postBuildComment(ctx, id, await body(request)))
    if (parts[5] === "ask-again")
      return json(await api.postAskAgain(ctx, id, decodeURIComponent(parts[4] ?? "")))
    return null
  },
  findings: async (ctx, id, parts, request) =>
    parts[4] !== undefined
      ? json(await api.postFinding(ctx, id, decodeURIComponent(parts[4]), await body(request)))
      : null,
  "another-review": async (ctx, id, _parts, request) =>
    json(await api.postAnotherReview(ctx, id, await body(request))),
  review: async (ctx, id, _parts, request) =>
    json(await api.postReview(ctx, id, await body(request))),
  question: handleTaskQuestionPost,
  gate: async (ctx, id, _parts, request, extras) => {
    const { runs } = extras
    return json(
      await api.postGate(
        ctx,
        id,
        await body(request),
        runs ? { startFresh: (req) => runs.startScheduled(req) } : undefined,
      ),
    )
  },
  wake: async (ctx, id, parts) => {
    if (parts.length !== 4) return null
    const found = await locate(ctx, id)
    if (!found.ok) return json(found)
    return json(ok({ wake: await retryPendingWakes(ctx, found.data.task) }))
  },
  "wake-review": async (ctx, id) => json(await api.postWakeReview(ctx, id)),
  needs: async (ctx, id, parts, request) =>
    parts[4] !== undefined && parts[5] === "set"
      ? json(await api.postNeedSet(ctx, id, parts[4], await body(request)))
      : null,
  start: async (ctx, id, _parts, request) =>
    json(await api.postStart(ctx, id, await body(request))),
  "build-here": async (ctx, id, _parts, request) =>
    json(await api.postBuildHere(ctx, id, await body(request))),
  push: async (ctx, id, _parts, request) => json(await api.postPush(ctx, id, await body(request))),
  "pull-request": async (ctx, id, parts, request) => {
    if (parts[4] === "leave") return json(await api.postLeavePullRequest(ctx, id))
    if (parts[4] === "hand") return json(await api.postHandThread(ctx, id, await body(request)))
    return null
  },
  landing: async (ctx, id, parts, request) => {
    if (parts[4] === "merged") return json(await api.postMarkMerged(ctx, id, await body(request)))
    if (parts[4] === "approve-change")
      return json(await api.postApproveChange(ctx, id, await body(request)))
    return null
  },
  branch: async (ctx, id, _parts, request) =>
    json(await api.postBranch(ctx, id, await body(request))),
  "verify-feedback": async (ctx, id, parts, request) =>
    parts.length === 4 ? json(await postVerifyFeedback(ctx, id, await body(request))) : null,
  "jira-sync": async (ctx, id, parts, request) => {
    if (parts.length !== 4) return null
    const found = await locate(ctx, id)
    if (!found.ok) return json(found)
    const result = await syncTaskToJira(ctx, found.data.task, (await body(request)).url)
    if (!result.ok) return json(result)
    const { ticket, ...synced } = result.data
    if (synced.mode !== "agent") return json(ok(synced))
    const wake = await wakeTaskSession(ctx, found.data.task, {
      kind: "jira-sync",
      ticketKey: ticket.key,
      ticketUrl: ticket.url,
      summary: synced.markdown,
    })
    return json(ok({ ...synced, wake }))
  },
  // Stop checking and review, retired in 13.0: an App page loaded before it still offers it.
  accept: async () =>
    json(
      err({
        code: "bad_args",
        message:
          "This App page is older than QualityLayer, which no longer has Stop checking. Reload the App. When Verify cannot go on by itself, it asks you how to go on.",
      }),
    ),
}
