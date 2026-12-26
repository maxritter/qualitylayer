import { ARTIFACT_NAME } from "../core/artifact/format.ts"
import { type Ctx, ok } from "../ctx.ts"
import { resolveArtifactAgentContext } from "./artifact-agent.ts"
import { type ArtifactFeedbackAction, artifactFeedbackRoute } from "./artifact-feedback.ts"
import * as library from "./artifact-library.ts"
import { newLasting } from "./artifact-new.ts"
import * as artifacts from "./artifacts.ts"
import { body, json } from "./http-result.ts"
import type { Opener } from "./open-file.ts"
import { planStill } from "./plan-still.ts"
import { runtimeRecordRoute } from "./runtime-records.ts"
import {
  canvasRoute,
  isCanvasRoute,
  isPageEditRoute,
  pageEditRoute,
} from "./serve-artifact-canvas.ts"
import { designArtifactRoute } from "./serve-design.ts"
import type { Thumbs } from "./thumbs.ts"

export type ArtifactRouteContext = {
  ctx: Ctx
  thumbs: Thumbs
  opener: Opener
  scope: "task" | "project"
  id: string
  rest: string[]
  method: string
  request: Request
  url: URL
  browser?: artifacts.ArtifactBrowser
  mayChange?: boolean
}

const FEEDBACK_ACTIONS = new Set(["threads", "thread", "resolve", "reopen", "helper", "attachment"])

async function projectLibraryPost(
  rc: ArtifactRouteContext,
  file: string,
  action: string | undefined,
): Promise<Response | null> {
  if (action === undefined && file === "keep")
    return json(await library.keepLasting(rc.ctx, rc.id, await body(rc.request)))
  if (action === undefined && file === "new")
    return json(await newLasting(rc.ctx, rc.id, await body(rc.request)))
  return action === "manage"
    ? json(await library.manageLasting(rc.ctx, rc.id, file, await body(rc.request)))
    : null
}

async function projectLibraryArtifactRoute(
  rc: ArtifactRouteContext,
  pictures: Thumbs | undefined,
): Promise<Response | null> {
  const [file, action] = rc.rest
  if (file === undefined) return null
  if (rc.method === "POST") return projectLibraryPost(rc, file, action)
  const namedGet = rc.method === "GET" && ARTIFACT_NAME.test(file)
  if (namedGet && (action === "history" || action === "lasting")) {
    return json(
      action === "history"
        ? await library.lastingArtifactHistory(rc.ctx, rc.id, file)
        : await library.lastingArtifactOf(rc.ctx, rc.id, file, pictures),
    )
  }
  return null
}

async function taskDraftArtifactRoute(rc: ArtifactRouteContext): Promise<Response | null> {
  const [file, action] = rc.rest
  if (action !== undefined) return null
  if (file === "fold" && rc.method === "GET")
    return json(
      await library.foldPreviewOfTask(rc.ctx, rc.id, rc.url.searchParams.get("draft") ?? ""),
    )
  if (file === "fold" && rc.method === "POST")
    return json(await library.foldTaskDraft(rc.ctx, rc.id, await body(rc.request)))
  if (file === "draft-on" && rc.method === "POST")
    return json(await library.draftOnOfTask(rc.ctx, rc.id, await body(rc.request)))
  return null
}

type ItemRoute = (rc: ArtifactRouteContext, file: string) => Promise<Response | null>

async function planStillRoute(rc: ArtifactRouteContext, file: string): Promise<Response | null> {
  if (rc.scope !== "task" || rc.rest.length !== 2) return null
  const asked = rc.url.searchParams
  const drawn = rc.mayChange && asked.get("draw") === "1"
  const theme = asked.get("theme") === "dark" ? ("dark" as const) : ("light" as const)
  return planStill(
    rc.ctx,
    rc.id,
    file,
    asked.get("evidence") === "1",
    drawn ? { theme, signal: rc.request.signal } : undefined,
  )
}

async function agentContextRoute(rc: ArtifactRouteContext, file: string): Promise<Response> {
  const { ctx, scope, id } = rc
  const context = await resolveArtifactAgentContext(ctx, { scope, id, file, request: "" })
  if (!context.ok) return json(context)
  const { revision, prompt, binding } = context.data
  return json(ok({ revision, prompt, folder: binding.folder }))
}

const workspaceRead =
  (action: "source" | "history"): ItemRoute =>
  async ({ ctx, scope, id, url }, file) => {
    const whole = url.searchParams.get("whole") === "1"
    return json(await artifacts.artifactWorkspaceRead(ctx, scope, id, file, action, whole))
  }

const ITEM_READS = new Map<string | undefined, ItemRoute>([
  [
    undefined,
    async (rc, file) => json(await artifacts.artifactPage(rc.ctx, rc.scope, rc.id, file)),
  ],
  ["plan-still", planStillRoute],
  ["agent-context", agentContextRoute],
  ["source", workspaceRead("source")],
  ["history", workspaceRead("history")],
  [
    "revision",
    async ({ ctx, scope, id, url }, file) => {
      const revision = url.searchParams.get("id") ?? ""
      return json(await artifacts.artifactRevisionPage(ctx, scope, id, file, revision))
    },
  ],
  [
    "thumb",
    async ({ ctx, thumbs, scope, id, url }, file) =>
      artifacts.artifactThumb(ctx, thumbs, scope, id, file, url.searchParams.get("k") ?? ""),
  ],
  [
    "original-plan",
    async ({ ctx, scope, id, rest }, file) => {
      if (rest.length !== 2) return null
      const { originalArtifact } = await import("./api-docs.ts")
      return json(await originalArtifact(ctx, scope, id, file))
    },
  ],
])

async function artifactItemReadRoute(
  rc: ArtifactRouteContext,
  file: string,
  action: string | undefined,
): Promise<Response | null> {
  return (await ITEM_READS.get(action)?.(rc, file)) ?? null
}

async function artifactItemPostRoute(
  rc: ArtifactRouteContext,
  file: string,
  action: string | undefined,
): Promise<Response | null> {
  if (action === "workspace")
    return json(
      await artifacts.artifactWorkspaceWrite(rc.ctx, rc.scope, rc.id, file, await body(rc.request)),
    )
  if (action === "comments")
    return json(
      await artifacts.postArtifactComment(rc.ctx, rc.scope, rc.id, file, await body(rc.request)),
    )
  if (action === "resolve")
    return json(
      await artifacts.resolveArtifact(rc.ctx, rc.scope, rc.id, file, await body(rc.request)),
    )
  if (action === "open")
    return json(
      await artifacts.openArtifact(
        rc.ctx,
        rc.scope,
        rc.id,
        file,
        await body(rc.request),
        rc.opener,
        rc.browser,
      ),
    )
  return null
}

async function dispatchArtifactItem(
  rc: ArtifactRouteContext,
  file: string,
  action: string | undefined,
): Promise<Response | null> {
  if (isPageEditRoute(rc, action)) return pageEditRoute(rc, file)
  if (isCanvasRoute(rc, action)) return canvasRoute(rc, file, action)
  if (rc.scope === "project" && action === "records") {
    return runtimeRecordRoute(
      rc.ctx,
      { scope: "artifact", id: rc.id, file },
      rc.rest.slice(2),
      rc.method,
    )
  }
  if (action === "feedback" && rc.rest[2] !== undefined && FEEDBACK_ACTIONS.has(rc.rest[2])) {
    return artifactFeedbackRoute(
      rc.ctx,
      { scope: rc.scope, id: rc.id, file },
      rc.rest[2] as ArtifactFeedbackAction,
      rc.request,
    )
  }
  const route = ITEM_ROUTES.get(rc.method)
  return route ? route(rc, file, action) : null
}

const ITEM_ROUTES = new Map([
  ["GET", artifactItemReadRoute],
  ["POST", artifactItemPostRoute],
])

/**
 * An artifact's routes, the same under a task (`/api/tasks/<id>/artifacts/…`) and a project
 * (`/api/projects/<id>/artifacts/…`): the list, one artifact's page, its picture, a comment, resolving
 * one, and opening it. `rest` is what follows `artifacts`; the file is one encoded segment.
 */
export async function artifactRoute(rc: ArtifactRouteContext): Promise<Response | null> {
  const [file, action] = rc.rest
  if (rc.scope === "project" && file !== undefined && action === "design") {
    return designArtifactRoute(
      rc.ctx,
      { projectId: rc.id, name: file, subAction: rc.rest[2] },
      { method: rc.method, request: rc.request, mayChange: rc.mayChange === true },
    )
  }
  const pictures = rc.url.searchParams.get("thumbnails") === "0" ? undefined : rc.thumbs
  const scoped =
    rc.scope === "project"
      ? await projectLibraryArtifactRoute(rc, pictures)
      : await taskDraftArtifactRoute(rc)
  if (scoped !== null) return scoped
  if (file === undefined) {
    if (rc.method !== "GET") return null
    return json(
      rc.scope === "task"
        ? await artifacts.taskArtifacts(rc.ctx, rc.id, pictures)
        : await artifacts.projectArtifacts(rc.ctx, rc.id, pictures),
    )
  }
  return dispatchArtifactItem(rc, file, action)
}
