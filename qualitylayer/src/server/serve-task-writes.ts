import { readConfig } from "../core/config.ts"
import { ownValue } from "../core/own-value.ts"
import { type Ctx, err, ok } from "../ctx.ts"
import * as api from "./api.ts"
import { type GuardConfig, hasKeyHeader, sessionAuthority } from "./guard.ts"
import { body, json } from "./http-result.ts"
import type { RunAttachments } from "./runs.ts"
import { TASK_POST_HANDLERS } from "./serve-task-posts.ts"
import { handleTaskSharedAndReadRoute, type TaskReadDeps } from "./serve-task-reads.ts"
import { taskDecisionRoute } from "./task-decision-route.ts"

export type TaskRouteDeps = TaskReadDeps & {
  checked: GuardConfig
  runs: RunAttachments
  lists: (key: string, fn: () => Promise<api.TaskSummary[]>) => Promise<api.TaskSummary[]>
}

async function handleTaskCollectionRoute(
  deps: TaskRouteDeps,
  request: Request,
  url: URL,
): Promise<Response> {
  if (request.method === "POST") return json(await api.postTask(deps.ctx, await body(request)))
  if (request.method !== "GET") return new Response("method not allowed", { status: 405 })
  const project = url.searchParams.get("project") ?? undefined
  return json(
    ok({ tasks: await deps.lists(project ?? "", () => api.listAllTasks(deps.ctx, project)) }),
  )
}

async function handleTaskPutRoute(
  ctx: Ctx,
  id: string,
  sub: string | undefined,
  request: Request,
): Promise<Response | null> {
  if (sub === "comments") return json(await api.putComments(ctx, id, await body(request)))
  if (sub === "archive") return json(await api.putArchived(ctx, id, await body(request)))
  if (sub === "profile") return json(await api.putProfile(ctx, id, await body(request)))
  return null
}

async function handleChatPromoteRoute(
  deps: TaskRouteDeps,
  id: string,
  request: Request,
): Promise<Response | null> {
  if (request.method === "GET") return json(await api.chatPromotionState(deps.ctx, id))
  if (request.method !== "POST") return null
  const input = await body(request)
  if (typeof input === "object" && input !== null && "native" in input)
    return deps.runs.startChatWorkflow(request, id, input)
  return json(await api.postChatPromote(deps.ctx, id, input))
}

async function handleTaskPickerRoute(
  deps: TaskRouteDeps,
  id: string,
  request: Request,
): Promise<Response> {
  const canAnswer = async () => {
    const config = await readConfig(deps.ctx)
    const authority = sessionAuthority(request, deps.checked)
    return authority !== null && (authority.keyPaired || config.typeFrom === "anyPaired")
  }
  if (!(await canAnswer())) return new Response("This browser may only watch", { status: 403 })
  return json(await api.postTaskPicker(deps.ctx, id, await body(request), canAnswer))
}

async function handleTaskSpecialRoutes(
  deps: TaskRouteDeps,
  id: string,
  parts: string[],
  request: Request,
): Promise<Response | null> {
  if (parts[3] === "chat" && parts[4] === "promote" && parts.length === 5)
    return handleChatPromoteRoute(deps, id, request)
  if (parts[3] === "picker" && parts.length === 4 && request.method === "POST")
    return handleTaskPickerRoute(deps, id, request)
  return null
}

/** The person's approvals and answers on a task. */
const BY_PERSON = new Set(["gate", "build-here", "factory-gate", "landing", "question"])
const ONLY_PERSON =
  "Only the person approves and answers: in the App, or in their agent's chat. The App's key does not do it for them."

/** Whether this is an approval or an answer from a program that only holds the key: it never signed in. */
function decidesWithoutPerson(deps: TaskRouteDeps, parts: string[], request: Request): boolean {
  const theirs =
    BY_PERSON.has(parts[3] ?? "") || (parts[3] === "interaction" && parts[4] === "turn")
  return (
    theirs &&
    request.method !== "GET" &&
    sessionAuthority(request, deps.checked)?.keyPaired !== true
  )
}

export async function handleTasksApiRoute(
  deps: TaskRouteDeps,
  parts: string[],
  request: Request,
  url: URL,
): Promise<Response | null> {
  const id = parts[2]
  if (id === undefined) return handleTaskCollectionRoute(deps, request, url)
  if (decidesWithoutPerson(deps, parts, request))
    return json(err({ code: "not_owner", message: ONLY_PERSON }))
  const mayChange =
    sessionAuthority(request, deps.checked)?.keyPaired === true ||
    hasKeyHeader(request, deps.checked)
  const matched =
    (await handleTaskSpecialRoutes(deps, id, parts, request)) ??
    (await handleTaskSharedAndReadRoute(deps, id, parts, request, { url, mayChange })) ??
    (await taskDecisionRoute(deps.ctx, id, parts, request, mayChange))
  if (matched !== null) return matched
  if (request.method === "PUT") return handleTaskPutRoute(deps.ctx, id, parts[3], request)
  const postHandler = request.method === "POST" ? ownValue(TASK_POST_HANDLERS, parts[3]) : undefined
  return postHandler
    ? postHandler(deps.ctx, id, parts, request, { opener: deps.opener, runs: deps.runs })
    : null
}
