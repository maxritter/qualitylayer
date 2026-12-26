import type { ServerWebSocket } from "bun"
import { readConfig } from "../core/config.ts"
import type { CodexPickerAdapter } from "../core/conversation/codex-picker.ts"
import type { Incoming } from "../core/interaction-docs/attachments.ts"
import type { ControlRequest, RunRecord, StartRequest } from "../core/run/contracts.ts"
import type { ResumePreparation } from "../core/run/control.ts"
import { isAgentRunsRoute } from "../core/run/protocol.ts"
import { readRun } from "../core/run/registry.ts"
import type { Ctx } from "../ctx.ts"
import { prepareCanvasDelivery } from "./canvas-delivery.ts"
import {
  approvalResponse,
  approvalRoute,
  conversationClosedId,
  conversationClosedResponse,
  conversationResponse,
  conversationRunId,
} from "./conversation.ts"
import { conversationCatalogId, conversationCatalogResponse } from "./conversation-catalog.ts"
import { type GuardConfig, hasKeyHeader, refuse, sessionAuthority } from "./guard.ts"
import { pickerRunId } from "./pickers.ts"
import { messageFilesResponse, messageFilesRunId } from "./run-message-files.ts"
import { readRunBody } from "./run-start-request.ts"
import { handleStartByKey } from "./runs-routes-chat.ts"
import { handleMutatingRunRoute } from "./runs-routes-control.ts"
import { handleListRuns } from "./runs-routes-list.ts"
import { type AgentSocketData, type Attachment, attachRunId, json, refusal } from "./runs-types.ts"
import { turnChangesResponse, turnChangesRunId } from "./turn-changes.ts"

export { handleStartChatWorkflow } from "./runs-routes-chat.ts"

export type Authority = NonNullable<ReturnType<typeof sessionAuthority>>

export type RouteDeps = {
  ctx: Ctx
  guard: GuardConfig
  pickerAdapter: CodexPickerAdapter
  controllers: Map<string, ServerWebSocket<AgentSocketData>>
  attachments: Map<ServerWebSocket<AgentSocketData>, Attachment>
  prepare: (request: Request) => AgentSocketData | Response
  ensureStartupRecovery: () => void
  applySettings: (run: RunRecord) => Promise<RunRecord>
  prepareResume: (run: RunRecord, input: ControlRequest) => Promise<ResumePreparation>
  startRun: (
    input: StartRequest,
    session: string | null,
    recorded?: (run: RunRecord) => void,
    files?: Incoming[],
  ) => Promise<RunRecord>
  sendRequest: (run: RunRecord) => Promise<RunRecord>
  pickerResponse: (
    request: Request,
    picker: string,
    authority: Authority,
    canStart: boolean,
  ) => Promise<Response>
  lease: (run: string, reader: string) => void
  release: (run: string, reader: string) => boolean
  currentAttachment: (attachment: Attachment) => { keyPaired: boolean } | null
  capable: (attachment: Attachment) => Promise<boolean>
}

function isControllerAuthorized(
  deps: RouteDeps,
  runId: string,
  authority: Authority,
  canStart: boolean,
): boolean {
  const controller = deps.controllers.get(runId)
  const attachment = controller && deps.attachments.get(controller)
  if (!canStart || !controller || !attachment) return false
  if (attachment.closed || attachment.replaying) return false
  if (!deps.guard.sessions?.authority(authority.id)) return false
  return (
    controller.data.session === authority.id &&
    controller.data.generation === readRun(deps.ctx.home, runId)?.generation
  )
}

function canPickForRun(
  deps: RouteDeps,
  runId: string,
  authority: Authority,
  canStart: boolean,
  proof: string | null,
): boolean {
  if (!canStart || !proof) return false
  const controller = deps.controllers.get(runId)
  const attachment = controller && deps.attachments.get(controller)
  if (!controller || !attachment || attachment.closed || attachment.replaying) return false
  if (controller.data.session !== authority.id) return false
  const gen = attachment.pickerProof?.generation
  return (
    attachment.pickerProof?.value === proof &&
    gen === controller.data.generation &&
    gen === readRun(deps.ctx.home, runId)?.generation
  )
}

function handleOtherSubroutes(
  deps: RouteDeps,
  request: Request,
  path: string,
  authority: Authority,
  canStart: boolean,
): Promise<Response> | Response | null {
  const changed = turnChangesRunId(path)
  if (changed && request.method === "GET") return turnChangesResponse(deps.ctx, request, changed)
  const closed = conversationClosedId(path)
  if (closed && request.method === "POST") {
    return conversationClosedResponse(deps.ctx, closed, {
      canAnswer: canStart,
      closed: () => deps.release(closed, authority.id),
    })
  }
  const approval = approvalRoute(path)
  if (approval && request.method === "POST") {
    if (!canStart)
      return refusal(403, "Answering for the agent requires a browser that may type to it")
    return approvalResponse(deps.ctx, request, approval)
  }
  return null
}

async function handleRunSubroutes(
  deps: RouteDeps,
  request: Request,
  path: string,
  authority: Authority,
  canStart: boolean,
): Promise<Response | null> {
  const delivery = /^\/api\/agent-runs\/([a-f0-9-]+)\/canvas-request$/.exec(path)?.[1]
  if (delivery && request.method === "POST")
    return canvasRequestRoute(deps, request, delivery, authority, canStart)
  const picker = pickerRunId(path)
  if (picker && request.method === "POST")
    return deps.pickerResponse(request, picker, authority, canStart)
  const upload = messageFilesRunId(path)
  if (upload && request.method === "POST") {
    return messageFilesResponse(deps.ctx, request, upload, () =>
      isControllerAuthorized(deps, upload, authority, canStart),
    )
  }
  return (
    (await conversationReadRoute(deps, request, path, authority, canStart)) ??
    handleOtherSubroutes(deps, request, path, authority, canStart)
  )
}

async function canvasRequestRoute(
  deps: RouteDeps,
  request: Request,
  delivery: string,
  authority: Authority,
  canStart: boolean,
): Promise<Response> {
  try {
    if (!isControllerAuthorized(deps, delivery, authority, canStart))
      return refusal(403, "Open the owning agent to send this request.")
    const body = await readRunBody(request)
    if (!isControllerAuthorized(deps, delivery, authority, canStart))
      return refusal(403, "The controller changed. Keep your draft and reconnect.")
    const result = prepareCanvasDelivery(deps.ctx, delivery, body)
    return result.ok ? json(result.data) : refusal(409, result.error.message)
  } catch {
    return refusal(400, "Review the canvas request before sending.")
  }
}

async function conversationReadRoute(
  deps: RouteDeps,
  request: Request,
  path: string,
  authority: Authority,
  canStart: boolean,
): Promise<Response | null> {
  const catalog = conversationCatalogId(path)
  if (catalog && request.method === "GET") {
    return conversationCatalogResponse(deps.ctx, request, catalog, {
      keyPaired: authority.keyPaired,
      current: () => deps.guard.sessions?.authority(authority.id)?.keyPaired === true,
      canConfigure: canStart,
    })
  }
  const watched = conversationRunId(path)
  if (watched && request.method === "GET") {
    return conversationResponse(deps.ctx, request, watched, {
      canAnswer: canStart,
      canPick: canPickForRun(
        deps,
        watched,
        authority,
        canStart,
        request.headers.get("x-qualitylayer-picker-proof"),
      ),
      submitted: (callId) => {
        const run = readRun(deps.ctx.home, watched)
        return deps.pickerAdapter.submitted(
          watched,
          callId,
          `${run?.nativeSession}:${run?.generation}`,
        )
      },
      viewing: () => deps.lease(watched, authority.id),
    })
  }
  return null
}

async function routePairedRequest(
  deps: RouteDeps,
  request: Request,
  path: string,
  authority: Authority | null,
  canStart: boolean,
): Promise<Response> {
  if (
    !authority &&
    path === "/api/agent-runs" &&
    request.method === "POST" &&
    hasKeyHeader(request, deps.guard)
  ) {
    const started = await handleStartByKey(deps, request)
    if (started !== null) return started
  }
  if (!authority) return refusal(401, "Agent controls require a paired browser session")
  const sub = await handleRunSubroutes(deps, request, path, authority, canStart)
  if (sub !== null) return sub
  return handleMutatingRunRoute(deps, request, path, authority, canStart)
}

export async function handleRunHttpRoute(deps: RouteDeps, request: Request): Promise<Response> {
  const path = new URL(request.url).pathname
  if (!isAgentRunsRoute(path)) return refusal(404, "not found")
  const denied = refuse(request, deps.guard, true)
  if (denied) return refusal(denied.status, denied.reason)
  if (attachRunId(path) !== undefined && request.method === "GET") {
    const data = deps.prepare(request)
    return data instanceof Response ? data : refusal(426, "WebSocket upgrade required")
  }
  const authority = sessionAuthority(request, deps.guard)
  const config = await readConfig(deps.ctx)
  const canStart = authority !== null && (authority.keyPaired || config.typeFrom === "anyPaired")
  if (path === "/api/agent-runs" && request.method === "GET")
    return handleListRuns(deps, request, authority, canStart)
  return routePairedRequest(deps, request, path, authority, canStart)
}
