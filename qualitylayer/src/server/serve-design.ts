// Local HTTP route handler for `/api/projects/:id/artifacts/:name/design[/*]`.

import type { DesignOp } from "../core/design/schema.ts"
import {
  applyOpsToDesignDir,
  designArtifactDir,
  initDesignArtifact,
  readDesignDir,
} from "../core/design/store.ts"
import { publishProductChange } from "../core/product/changes.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { findProject } from "./artifacts-list.ts"
import { body, json, type RouteCall } from "./http-result.ts"

type DesignTarget = { projectId: string; name: string; subAction: string | undefined }
type DesignPlace = { repoRoot: string; dir: string }

async function locateDesign(
  ctx: Ctx,
  { projectId, name }: DesignTarget,
): Promise<Result<DesignPlace>> {
  const project = await findProject(ctx, projectId)
  if (!project.ok) return project
  const repoRoot = project.data.paths[0]
  if (!repoRoot)
    return err({ code: "no_task", message: `project ${projectId} has no checkout on disk` })
  const dir = designArtifactDir(repoRoot, name)
  return dir.ok ? ok({ repoRoot, dir: dir.data }) : dir
}

async function readDesign(
  { subAction }: DesignTarget,
  { repoRoot, dir }: DesignPlace,
): Promise<Response | null> {
  if (subAction !== undefined && subAction !== "inspect") return null
  return json(await readDesignDir(dir, repoRoot))
}

async function changeDesign(
  ctx: Ctx,
  { projectId, name, subAction }: DesignTarget,
  { repoRoot, dir }: DesignPlace,
  payload: Record<string, unknown>,
): Promise<Response | null> {
  if (subAction === "init") {
    const title = typeof payload.title === "string" ? payload.title : undefined
    const purpose = typeof payload.purpose === "string" ? payload.purpose : undefined
    const saved = await initDesignArtifact(repoRoot, name, { title, purpose })
    if (saved.ok) await publishProductChange(ctx, projectId, "You", "design")
    return json(saved)
  }
  if (subAction !== "apply") return null
  const ops = payload.ops
  if (!Array.isArray(ops)) {
    return json(err({ code: "bad_args", message: "design apply requires an ops array" }))
  }
  const ifMatch = typeof payload.ifMatch === "string" ? payload.ifMatch : undefined
  const saved = await applyOpsToDesignDir(dir, ops as DesignOp[], ifMatch, repoRoot)
  if (saved.ok) await publishProductChange(ctx, projectId, "You", "design")
  return json(saved)
}

/** Handle `/api/projects/:projectId/artifacts/:name/design[/<subAction>]`. */
export async function designArtifactRoute(
  ctx: Ctx,
  target: DesignTarget,
  call: RouteCall,
): Promise<Response | null> {
  const place = await locateDesign(ctx, target)
  if (!place.ok) return json(place)
  if (call.method === "GET") return readDesign(target, place.data)
  if (call.method !== "POST") return null
  if (!call.mayChange) return new Response("This browser may only watch", { status: 403 })
  return changeDesign(
    ctx,
    target,
    place.data,
    (await body(call.request)) as Record<string, unknown>,
  )
}
