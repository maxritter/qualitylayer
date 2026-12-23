// An artifact's canvas routes: the canvas itself, its pictures, Product evidence and a kept selection.

import { runCanvas } from "../core/artifact/canvas.ts"
import type { ArtifactHome } from "../core/artifact/store.ts"
import { workspaceHome } from "./artifacts-locate.ts"
import { resolveWritableHome } from "./artifacts-workspace.ts"
import { canvasPicture } from "./canvas-picture.ts"
import { keepSelection, searchCanvasEvidence } from "./canvas-selection.ts"
import { body, json } from "./http-result.ts"
import type { ArtifactRouteContext } from "./serve-artifacts.ts"

const CANVAS_READS = new Set(["canvas-picture", "product-context"])

/** The canvas opens with any method; a selection is posted; its picture and evidence are read. */
export function isCanvasRoute(rc: ArtifactRouteContext, action: string | undefined): boolean {
  if (rc.rest.length !== 2) return false
  if (action === "canvas") return true
  return (
    (action === "selection" && rc.method === "POST") ||
    (rc.method === "GET" && CANVAS_READS.has(action ?? ""))
  )
}

export async function canvasRoute(
  rc: ArtifactRouteContext,
  file: string,
  action: string | undefined,
): Promise<Response | null> {
  if (!rc.mayChange) return new Response("Open this workspace in the local App.", { status: 403 })
  if (rc.method !== "GET" && rc.method !== "POST") return null
  const writing = rc.method === "POST"
  const home = await (writing ? resolveWritableHome : workspaceHome)(rc.ctx, rc.scope, rc.id, file)
  if (!home.ok) return json(home)
  return json(await canvasAction(rc, home.data, file, action))
}

async function canvasAction(
  rc: ArtifactRouteContext,
  home: ArtifactHome,
  file: string,
  action: string | undefined,
) {
  if (action === "product-context")
    return searchCanvasEvidence(rc.ctx, home, rc.id, rc.url.searchParams)
  if (action === "selection")
    return keepSelection(rc.ctx, home, rc.id, file, await body(rc.request))
  if (action === "canvas-picture")
    return canvasPicture(rc.ctx, { home, id: rc.id, file }, rc.url.searchParams, {
      signal: rc.request.signal,
    })
  return runCanvas(rc.ctx, home, file, rc.method === "POST" ? await body(rc.request) : undefined)
}
