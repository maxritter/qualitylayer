// The person's answer to a question from Home, before it belongs to a task.

import type { Ctx } from "../ctx.ts"
import * as api from "./api.ts"
import { body, json } from "./http-result.ts"
import { readAnswerRequest } from "./question-files.ts"

const HOME_QUESTION_ACTIONS = new Set(["answer", "cancel", "change"])

/** `POST /api/projects/<id>/question/<answer|cancel|change>` from Home. */
export async function homeQuestionRoute(
  ctx: Ctx,
  parts: string[],
  request: Request,
): Promise<Response | null> {
  const method = request.method
  const action = parts[4]
  const isQuestionPost = parts.length === 5 && method === "POST" && parts[3] === "question"
  if (
    !isQuestionPost ||
    parts[2] === undefined ||
    action === undefined ||
    !HOME_QUESTION_ACTIONS.has(action)
  )
    return null
  if (action === "answer" || action === "change") {
    const parsed = await readAnswerRequest(request)
    return json(
      parsed.ok
        ? await api.postHomeQuestion(ctx, parts[2], action, parsed.data.body, parsed.data.files)
        : parsed,
    )
  }
  return json(await api.postHomeQuestion(ctx, parts[2], "cancel", await body(request)))
}
