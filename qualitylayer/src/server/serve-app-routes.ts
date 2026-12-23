import { readPlanners } from "../core/board/planners.ts"
import { integrationsRoute } from "../core/integrations/route.ts"
import { isMakekitInstalled } from "../core/product/makekit-availability.ts"
import { isAgentRunsRoute } from "../core/run/protocol.ts"
import { type Ctx, err, ok } from "../ctx.ts"
import { agentHistoryRoute } from "./agent-history.ts"
import { agentSessionsRoute } from "./agent-sessions.ts"
import * as api from "./api.ts"
import * as library from "./artifact-library.ts"
import type { ArtifactBrowser } from "./artifacts.ts"
import { automationsRoute } from "./automations.ts"
import { askBoard, boardRoute, boardTargetRoute } from "./board.ts"
import { collectBoards } from "./board-collection.ts"
import { boardRemoteRoute } from "./board-remote.ts"
import { type buildScheduler, schedulesCommandRoute, schedulesRoute } from "./build-schedule.ts"
import { componentRoute } from "./component-routes.ts"
import { diskUseRoute } from "./disk-use.ts"
import type { EventAccess } from "./event-socket.ts"
import { exportFile } from "./export-files.ts"
import { factoryRoute } from "./factory-routes.ts"
import type { FolderPicker } from "./folder-picker.ts"
import { foundProjectsRoute } from "./found-projects.ts"
import { type GuardConfig, hasKeyHeader, sessionAuthority } from "./guard.ts"
import { HANDOFF_ATTACHMENTS_PATH, handoffAttachmentsRoute } from "./handoff-attachments.ts"
import { herdrRoute } from "./herdr-view.ts"
import { body, json } from "./http-result.ts"
import { interactionRoute } from "./interaction.ts"
import type { limitResume } from "./limit-resume.ts"
import { limitsRoute } from "./limits.ts"
import type { Machines } from "./machines/manager.ts"
import { machinesRoute } from "./machines/routes.ts"
import type { Ssh } from "./machines/ssh.ts"
import type { createMemoryHandler } from "./memory.ts"
import type { Opener } from "./open-file.ts"
import { outsideStreamInterest } from "./outside-conversation-watch.ts"
import { catalogRoute } from "./product-catalog.ts"
import { projectLookRoute } from "./project-look.ts"
import { projectFolderRoute } from "./projects.ts"
import { readAnswerRequest } from "./question-files.ts"
import { EXPORT_BYTES, readArtifactBody } from "./request-body.ts"
import type { RunAttachments } from "./runs.ts"
import { artifactRoute } from "./serve-artifacts.ts"
import { productRoute } from "./serve-product.ts"
import { handleSettingsApiRoute } from "./serve-settings-routes.ts"
import { eventStreamResponse } from "./serve-stream.ts"
import { type ServerLifecycle, serverPortRoute } from "./server-port.ts"
import { sessionsCommandRoute } from "./sessions-command.ts"
import type { Thumbs } from "./thumbs.ts"
import type { Hub } from "./watch.ts"

export type AppRoutesDeps = {
  ctx: Ctx
  checked: GuardConfig
  hub: Hub
  opener: Opener
  folderPicker: FolderPicker
  thumbs: Thumbs
  memory: ReturnType<typeof createMemoryHandler>
  resume: ReturnType<typeof limitResume>
  schedules: ReturnType<typeof buildScheduler>
  runs: RunAttachments
  server?: ServerLifecycle
  machines?: Machines
  ssh?: Ssh
  browserStreamSession: (
    request: Request,
  ) => { access: EventAccess; session: string | null } | undefined
  openArtifactBrowser: (request: Request) => ArtifactBrowser
}

async function handleExportPost(ctx: Ctx, request: Request): Promise<Response> {
  const bytes = await readArtifactBody(request, EXPORT_BYTES)
  let input: unknown
  try {
    input = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return json(err({ code: "bad_args", message: "The export request could not be read." }))
  }
  return json(await exportFile(ctx, input))
}

function isValidEventWebsocketUpgrade(deps: AppRoutesDeps, request: Request, url: URL): boolean {
  if (request.method !== "GET" || request.headers.has("x-qualitylayer-token")) return false
  const sameOrigin = request.headers.get("origin") === `http://${request.headers.get("host")}`
  return (
    sameOrigin &&
    outsideStreamInterest(url) !== false &&
    Boolean(sessionAuthority(request, deps.checked))
  )
}

function handleStreamRoute(deps: AppRoutesDeps, request: Request, url: URL): Response {
  if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
    if (!isValidEventWebsocketUpgrade(deps, request, url)) {
      return new Response("event stream requires a same-origin browser session", { status: 403 })
    }
    return new Response(null, { status: 426 })
  }
  return eventStreamResponse(request, deps.hub, deps.browserStreamSession(request))
}

async function handleDirectSubsystemPath(
  deps: AppRoutesDeps,
  request: Request,
  url: URL,
): Promise<Response | null> {
  if (url.pathname === HANDOFF_ATTACHMENTS_PATH)
    return handoffAttachmentsRoute(deps.ctx, deps.checked, request)
  if (isAgentRunsRoute(url.pathname)) return deps.runs.route(request)
  if (url.pathname === "/stream") return handleStreamRoute(deps, request, url)
  return null
}

export async function handleAppSubsystemRoutes(
  deps: AppRoutesDeps,
  request: Request,
  url: URL,
): Promise<Response | null> {
  const { ctx, checked, hub } = deps
  if (url.pathname === "/api/export" && request.method === "POST")
    return handleExportPost(ctx, request)
  const authSession = sessionAuthority(request, checked)
  const keyPaired = authSession?.keyPaired === true
  const mayChange = keyPaired || hasKeyHeader(request, checked)
  const humanSessionId = keyPaired && authSession ? authSession.id : null
  const onFactoryMutated = () => hub.publish({ type: "task-changed" })
  const machineConfig =
    deps.machines === undefined
      ? undefined
      : { ctx, machines: deps.machines, ssh: deps.ssh ?? null }
  const matched =
    (await factoryRoute(
      { ctx, mayChange, humanSessionId, onMutated: onFactoryMutated },
      request,
      url,
    )) ??
    (await componentRoute({ ctx, humanSessionId, onMutated: onFactoryMutated }, request, url)) ??
    (await boardRemoteRoute({ ctx, checked, hub, runs: deps.runs }, request, url)) ??
    (await catalogRoute(ctx, request, url, mayChange)) ??
    (await machinesRoute(request, machineConfig, () => mayChange)) ??
    (await projectLookRoute(ctx, checked, request, () => hub.publish({ type: "task-changed" }))) ??
    (await herdrRoute(ctx, request, url)) ??
    (await diskUseRoute(ctx, checked, request)) ??
    (await serverPortRoute(checked, request, deps.server)) ??
    (await deps.memory(request, keyPaired)) ??
    (await limitsRoute(ctx, request, deps.resume, {
      keyPaired,
      byKey: hasKeyHeader(request, checked),
    })) ??
    (await schedulesRoute(ctx, request, deps.schedules, keyPaired)) ??
    (await schedulesCommandRoute(ctx, request, deps.schedules, checked)) ??
    (await agentSessionsRoute(ctx, request, keyPaired)) ??
    (await sessionsCommandRoute({ ctx, runs: deps.runs }, request, checked)) ??
    (await automationsRoute(ctx, request, mayChange)) ??
    (await foundProjectsRoute(ctx, checked, request)) ??
    (await agentHistoryRoute(ctx, checked, request)) ??
    (await projectFolderRoute(ctx, checked, request, deps.folderPicker))
  return matched ?? handleDirectSubsystemPath(deps, request, url)
}

const HOME_QUESTION_ACTIONS = new Set(["answer", "cancel", "change"])

async function handleProjectApiRoute(
  deps: AppRoutesDeps,
  parts: string[],
  request: Request,
  url: URL,
): Promise<Response | null> {
  const method = request.method
  const mayChange =
    sessionAuthority(request, deps.checked)?.keyPaired === true ||
    hasKeyHeader(request, deps.checked)
  const projectId = parts[2]
  if (parts[3] === "board") return projectBoardRoute(deps, parts, request, url, mayChange)
  if (projectId !== undefined && parts[3] === "product") {
    const answer = await productRoute(deps.ctx, projectId, parts.slice(4), {
      method,
      request,
      mayChange,
    })
    return announceChange(deps, method, answer)
  }
  if (projectId !== undefined && parts[3] === "artifacts") {
    const answer = await artifactRoute({
      ctx: deps.ctx,
      thumbs: deps.thumbs,
      opener: deps.opener,
      scope: "project",
      id: projectId,
      rest: parts.slice(4),
      method,
      request,
      url,
      browser: deps.openArtifactBrowser(request),
      mayChange,
    })
    return announceChange(deps, method, answer)
  }
  return parts.length <= 2 && method === "GET"
    ? json(ok({ projects: await api.listProjects(deps.ctx) }))
    : homeQuestionRoute(deps, parts, request)
}

/** Tells open pages when a POST changed the project's product or artifacts. */
function announceChange(deps: AppRoutesDeps, method: string, answer: Response | null) {
  if (answer?.ok && method === "POST") {
    deps.hub.publish({ type: "task-changed" })
    deps.hub.publish({ type: "artifact-changed" })
  }
  return answer
}

/** `/api/projects/<id>/board` and its one-segment actions. */
async function projectBoardRoute(
  deps: AppRoutesDeps,
  parts: string[],
  request: Request,
  url: URL,
  mayChange: boolean,
): Promise<Response | null> {
  const projectId = parts[2]
  if (!projectId) return null
  if (parts.length === 4)
    return boardRoute(deps.ctx, projectId, request, {
      authorised: mayChange,
      hub: deps.hub,
      machines: deps.machines,
    })
  const action = parts[4]
  if (!action || parts.length !== 5) return null
  if (action === "ask")
    return askBoard(deps.ctx, projectId, request, hasKeyHeader(request, deps.checked), (input) =>
      deps.runs.startScheduled(input),
    )
  return boardTargetRoute(deps.ctx, projectId, action, {
    request,
    url,
    authorised: mayChange,
    hub: deps.hub,
    machines: deps.machines,
  })
}

/** `POST /api/projects/<id>/question/<answer|cancel|change>` from Home. */
async function homeQuestionRoute(
  deps: AppRoutesDeps,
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
        ? await api.postHomeQuestion(
            deps.ctx,
            parts[2],
            action,
            parsed.data.body,
            parsed.data.files,
          )
        : parsed,
    )
  }
  return json(await api.postHomeQuestion(deps.ctx, parts[2], "cancel", await body(request)))
}

const GLOBAL_SECTION_HANDLERS: Record<
  string,
  (deps: AppRoutesDeps, parts: string[], request: Request, url: URL) => Promise<Response | null>
> = {
  interaction: (deps, parts, request) => interactionRoute(deps.ctx, null, parts.slice(2), request),
  artifacts: async (deps, parts, request, url) => {
    if (parts.length !== 2 || request.method !== "GET") return null
    const thumbs = url.searchParams.get("thumbnails") === "0" ? undefined : deps.thumbs
    return json(await library.artifactsOverview(deps.ctx, thumbs))
  },
  boards: async (deps, parts, request) => {
    if (parts.length !== 2 || request.method !== "GET") return null
    if (!sessionAuthority(request, deps.checked)?.keyPaired && !hasKeyHeader(request, deps.checked))
      return json(
        err({
          code: "not_owner",
          message: "Open the board in the local App or a browser it opened.",
        }),
      )
    const [collection, planners] = await Promise.all([
      collectBoards(deps.ctx),
      readPlanners(deps.ctx),
    ])
    return json(ok({ ...collection, ...planners }))
  },
  projects: handleProjectApiRoute,
  "makekit-availability": async (deps, parts, request) =>
    parts.length === 2 && request.method === "GET"
      ? json(ok({ installed: await isMakekitInstalled(deps.ctx) }))
      : null,
  "home-questions": async (deps, parts, request) =>
    parts.length === 2 && request.method === "GET"
      ? json(ok({ questions: await api.homeQuestions(deps.ctx) }))
      : null,
  find: async (deps, _parts, request, url) =>
    request.method === "GET"
      ? json(ok({ results: await api.findAll(deps.ctx, url.searchParams.get("q") ?? "") }))
      : null,
  integrations: async (deps, parts, request, url) => {
    const allowed =
      hasKeyHeader(request, deps.checked) ||
      sessionAuthority(request, deps.checked)?.keyPaired === true
    if (!allowed) return new Response("This browser may only watch", { status: 403 })
    const answer = await integrationsRoute(deps.ctx, request.method, parts.slice(2), url)
    return answer !== null ? json(answer) : null
  },
}

export async function handleGlobalApiRoute(
  deps: AppRoutesDeps,
  parts: string[],
  request: Request,
  url: URL,
): Promise<Response | null> {
  const section = parts[1]
  if (section === undefined) return null
  const direct = GLOBAL_SECTION_HANDLERS[section]
  if (direct !== undefined) return direct(deps, parts, request, url)
  return handleSettingsApiRoute(deps.ctx, deps.checked, section, request)
}
