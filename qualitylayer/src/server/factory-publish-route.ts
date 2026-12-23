// The person leaves a factory's publication: the stage goes on without a pull request. Creating one is
// the Create pull request sheet's work (`core/ship/publish.ts`): it takes one step at a time, sends the
// approved commit alone, and tells the stage itself once the request is open.

import { finishedClosing } from "../core/ship/publish-gate.ts"
import { advance } from "../core/task/machine.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { errJson, okJson } from "./factory-helpers.ts"
import { body } from "./http-result.ts"

export async function factoryPublishLeft(
  ctx: Ctx,
  task: Task,
  request: Request,
): Promise<Response> {
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 })
  const { expectedRevision, inputId, attemptId, gateId, approvedHeadDigest, outcome } =
    await body(request)
  if (outcome !== "declined")
    return errJson(
      400,
      "bad_args",
      "Create pull request… in the App commits, pushes and opens it. Here a publication can only be left.",
    )
  const words = [inputId, attemptId, gateId, approvedHeadDigest]
  if (
    typeof expectedRevision !== "number" ||
    expectedRevision < 0 ||
    !words.every((word): word is string => typeof word === "string" && word !== "")
  )
    return errJson(
      400,
      "bad_args",
      "expectedRevision, inputId, attemptId, gateId and approvedHeadDigest are required.",
    )
  const [input = "", attempt = "", gate = "", digest = ""] = words
  const res = await advance(ctx, task, {
    expectedRevision,
    inputId: input,
    event: {
      type: "publish.confirm",
      attemptId: attempt,
      gateId: gate,
      approvedHeadDigest: digest,
      outcome,
      decidedBy: "app",
    },
  })
  if (!res.ok) {
    const status = res.code === "conflict" ? 409 : res.code === "not_found" ? 404 : 400
    return errJson(status, res.code, res.message, {
      ...(res.currentRevision !== undefined ? { currentRevision: res.currentRevision } : {}),
    })
  }
  await finishedClosing(ctx, task)
  return okJson({ applied: res.applied, duplicate: res.duplicate, run: res.run })
}
