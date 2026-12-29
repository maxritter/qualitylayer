// Redacted REST API routes implementing `ComponentBrowserApi` (`/api/components/*`).

import { catalog as openCatalog } from "#factory-components"
import { componentEngine, validateComponentTree } from "../core/factory/index.ts"
import type { ComponentEnginePort } from "../core/factory/ports.ts"
import { projectComponentSection } from "../core/factory-runtime/component-data.ts"
import { locateFactoryRunDir, readFactoryPin } from "../core/factory-runtime/pin-store.ts"
import { componentPreviewService } from "../core/factory-runtime/preview.ts"
import type { Ctx } from "../ctx.ts"
import {
  COMPONENT_BRIDGE_LIMITS,
  type ComponentDraftPayload,
  type ComponentRef,
  type ComponentRenderSpec,
  type ComponentScope,
} from "../factory-contracts.ts"
import { errJson, okJson, resolveCheckout, sha256 } from "./factory-helpers.ts"
import { body } from "./http-result.ts"

export type ComponentRouteDeps = {
  ctx: Ctx
  engine?: ComponentEnginePort
  /** Optional provider for bundled `protocol/bridge-client.js` (zero external network fetches). */
  readBridgeClient?: () => Promise<string>
}

async function defaultBridgeClient(): Promise<string> {
  const entry = openCatalog.files.find((f) => f.path === "protocol/bridge-client.js")
  if (entry) return entry.text
  return 'window.QLComponentBridge={protocol:1,bridge:"ql:component-v1"};'
}

function defaultCatalogDigest(): string {
  return openCatalog.digest
}

/** The personal factory a request names; anything but its own folder in the home is refused. */
function personalOf(value: unknown): Pick<ComponentScope, "personal"> {
  if (value === null || value === undefined) return {}
  if (typeof value !== "string" || !/^factories\/[a-z0-9][a-z0-9-]{0,63}$/.test(value))
    throw new Error("personal names a factory in QualityLayer's home.")
  return { personal: value }
}

async function resolveScopeFromQuery(
  ctx: Ctx,
  url: URL,
): Promise<{ scope: ComponentScope; root: string } | null> {
  const projectId = url.searchParams.get("projectId") ?? ""
  const checkoutId = url.searchParams.get("checkoutId")
  const checkout = await resolveCheckout(ctx, projectId, checkoutId)
  if (!checkout) return null
  return {
    scope: {
      projectId: checkout.projectId,
      checkoutId: checkout.checkoutId,
      ...personalOf(url.searchParams.get("personal")),
    },
    root: checkout.root,
  }
}

async function handleList(deps: ComponentRouteDeps, url: URL): Promise<Response> {
  const resolved = await resolveScopeFromQuery(deps.ctx, url)
  if (!resolved) return errJson(404, "not_found", "Project or checkout not found.")
  const engine = deps.engine ?? componentEngine
  const components = await engine.listComponents(deps.ctx, resolved.root, resolved.scope)
  return okJson({ components, catalogDigest: defaultCatalogDigest() })
}

async function handleGet(deps: ComponentRouteDeps, url: URL): Promise<Response> {
  const resolved = await resolveScopeFromQuery(deps.ctx, url)
  const ref = (url.searchParams.get("ref") ?? "") as ComponentRef
  if (!resolved || !ref) return errJson(400, "bad_args", "projectId and ref are required.")
  const engine = deps.engine ?? componentEngine
  const loaded = await engine.loadComponent(deps.ctx, resolved.scope, ref)
  const files = Object.keys(loaded.rawFiles).sort((a, b) => a.localeCompare(b))
  let example: unknown = null
  const rawExample = loaded.rawFiles["example.json"]?.content
  if (rawExample) {
    try {
      example = JSON.parse(rawExample)
    } catch {
      example = null
    }
  }
  return okJson({ descriptor: loaded.descriptor, files, example })
}

async function handleValidateDraft(deps: ComponentRouteDeps, request: Request): Promise<Response> {
  const draft = (await body(request)) as unknown as ComponentDraftPayload
  if (!draft?.scope || typeof draft.name !== "string" || !Array.isArray(draft.files)) {
    return errJson(400, "bad_args", "Expected a ComponentDraftPayload.")
  }
  const engine = deps.engine ?? componentEngine
  const res = await engine.validateComponentDraft(deps.ctx, draft)
  return okJson({
    valid: res.valid,
    diagnostics: res.diagnostics,
    ...(res.descriptor ? { descriptor: res.descriptor } : {}),
  })
}

function viewResponse(
  view: { html: string; client: string; viewDigest: string },
  tooLarge: string,
): Response {
  return Buffer.byteLength(view.html, "utf8") > COMPONENT_BRIDGE_LIMITS.viewBytes
    ? errJson(413, "too_large", tooLarge)
    : okJson(view)
}

/** The view an immutable pinned run closure holds, or null when the run pinned none. */
async function pinnedView(
  ctx: ComponentRouteDeps["ctx"],
  projectId: string,
  runId: string,
  ref: ComponentRef,
) {
  const runDir = await locateFactoryRunDir(ctx, projectId, runId)
  const pin = runDir ? await readFactoryPin(ctx, runDir) : null
  return pin?.pinnedComponentViews?.[ref] ?? null
}

async function handleComponentView(deps: ComponentRouteDeps, url: URL): Promise<Response> {
  const resolved = await resolveScopeFromQuery(deps.ctx, url)
  const ref = (url.searchParams.get("ref") ?? "") as ComponentRef
  const runId = url.searchParams.get("runId") ?? undefined
  if (!resolved || !ref) return errJson(400, "bad_args", "projectId and ref are required.")

  const client = await (deps.readBridgeClient ?? defaultBridgeClient)()

  // If `runId` is specified, serve from the immutable pinned run closure first!
  const pinned = runId ? await pinnedView(deps.ctx, resolved.scope.projectId, runId, ref) : null
  if (pinned)
    return viewResponse(
      { html: pinned.html, client, viewDigest: pinned.viewDigest },
      "Pinned component view exceeds 512 KiB limit.",
    )

  const engine = deps.engine ?? componentEngine
  const loaded = await engine.loadComponent(deps.ctx, resolved.scope, ref)
  const viewEntry = loaded.rawFiles["view.html"]
  if (!viewEntry) {
    return errJson(404, "not_found", `Component "${ref}" has no view.html.`)
  }
  return viewResponse(
    {
      html: viewEntry.content,
      client,
      viewDigest: viewEntry.sha256 || sha256(viewEntry.content),
    },
    "Component view.html exceeds 512 KiB limit.",
  )
}

async function handlePreview(deps: ComponentRouteDeps, request: Request): Promise<Response> {
  const raw = await body(request)
  const projectId = typeof raw.projectId === "string" ? raw.projectId : ""
  const checkoutId = typeof raw.checkoutId === "string" ? raw.checkoutId : ""
  const ref = (typeof raw.ref === "string" ? raw.ref : "") as ComponentRef
  if (!projectId || !ref) return errJson(400, "bad_args", "projectId and ref are required.")
  const checkout = await resolveCheckout(deps.ctx, projectId, checkoutId)
  if (!checkout) return errJson(404, "not_found", "Project or checkout not found.")
  const scope: ComponentScope = {
    projectId: checkout.projectId,
    checkoutId: checkout.checkoutId,
    ...personalOf(raw.personal),
  }

  const engine = deps.engine ?? componentEngine
  const loaded = await engine.loadComponent(deps.ctx, scope, ref)
  const desc = loaded.descriptor
  const parsed = loaded.rawFiles["component.yaml"]
    ? validateComponentTree({
        ref: desc.ref,
        origin: desc.origin,
        folderName: desc.name,
        relDir: desc.relDir,
        rawFiles: loaded.rawFiles,
        gitShareState: desc.gitShareState,
        usedBy: desc.usedBy,
      })
    : null
  const renderSpec: ComponentRenderSpec =
    parsed?.renderSpec ??
    (desc.render?.tier === 2
      ? {
          tier: 2,
          fallback: [],
          height: { initial: 320, max: 1200 },
          intents: desc.render.intents,
          viewDigest: loaded.rawFiles["view.html"]?.sha256 ?? desc.digest,
        }
      : { tier: 1, tree: [] })

  const { view, diagnostics } = projectComponentSection(
    {
      component: desc.ref,
      componentDigest: desc.digest,
      title: desc.title,
      render: renderSpec,
      source: desc.dataSource ?? "fence",
      markdown: "",
      explicitData: raw.data !== undefined ? raw.data : (parsed?.example ?? undefined),
      readOnly: true,
    },
    engine,
  )

  const session = componentPreviewService.create({
    scope,
    theme: raw.theme === "dark" ? "dark" : "light",
    view,
    diagnostics,
    now: deps.ctx.clock.now(),
  })

  return okJson({
    ...view,
    diagnostics,
    previewId: session.previewId,
  })
}

const COMPONENT_ROUTES: Readonly<
  Record<string, (deps: ComponentRouteDeps, request: Request, url: URL) => Promise<Response>>
> = {
  "GET /api/components": (deps, _req, url) => handleList(deps, url),
  "GET /api/components/get": (deps, _req, url) => handleGet(deps, url),
  "POST /api/components/validate": (deps, req) => handleValidateDraft(deps, req),
  "GET /api/components/view": (deps, _req, url) => handleComponentView(deps, url),
  "POST /api/components/preview": (deps, req) => handlePreview(deps, req),
}

function handlePreviewSession(deps: ComponentRouteDeps, pathname: string): Response {
  const previewId = decodeURIComponent(pathname.slice("/api/components/preview-session/".length))
  const session = componentPreviewService.get(previewId, deps.ctx.clock.now())
  if (!session) return errJson(404, "not_found", "Preview session not found or expired.")
  return okJson({ session })
}

/** Handle `/api/components` and `/api/components/*`, returning `null` for non-matching paths. */
export async function componentRoute(
  deps: ComponentRouteDeps,
  request: Request,
  url: URL,
): Promise<Response | null> {
  const { pathname } = url
  if (pathname !== "/api/components" && !pathname.startsWith("/api/components/")) return null
  const key = `${request.method} ${pathname}`
  try {
    if (request.method === "GET" && pathname.startsWith("/api/components/preview-session/")) {
      return handlePreviewSession(deps, pathname)
    }
    const handler = COMPONENT_ROUTES[key]
    if (!handler) return errJson(404, "not_found", `Unknown component route: ${key}`)
    return await handler(deps, request, url)
  } catch (error) {
    return errJson(
      400,
      "bad_args",
      error instanceof Error ? error.message : "Component request failed.",
    )
  }
}
