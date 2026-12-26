// Redacted REST API routes implementing `FactoryBrowserApi` (`/api/factories/*`).
// Calls WS1 strictly through `FactoryEnginePort` and enforces checkout-scoped path containment,
// 409 optimistic-concurrency conflict responses, watch-only 403 refusal, and zero path/secret leaks.

import { copyFactory } from "../core/factory/eject.ts"
import { factoryEngine } from "../core/factory/index.ts"
import { effectiveStandard } from "../core/factory/overlay-defaults.ts"
import type { FactoryEnginePort } from "../core/factory/ports.ts"
import { ownValue } from "../core/own-value.ts"
import type { Ctx } from "../ctx.ts"
import {
  type FactoryDraftPayload,
  type FactoryRef,
  STANDARD_FACTORY_ID,
} from "../factory-contracts.ts"
import { handleDraftRead, handleDraftWrite } from "./factory-ask-routes.ts"
import {
  handleAutomationReport,
  handleAutomationsList,
  handleAutomationTest,
  handleAutomationToggle,
} from "./factory-automation-routes.ts"
import {
  builtinFactories,
  defaultFactoryFor,
  factoryRunsAcrossRepos,
  projectFactories,
  type ScopedFactoryEntry,
} from "./factory-control.ts"
import { handleCommitDraft } from "./factory-draft-routes.ts"
import { applyFactoryGitignorePatch, computeGitVisibility } from "./factory-git-visibility.ts"
import {
  assertValidRepoItemName,
  errJson,
  forbiddenWatchOnly,
  okJson,
  parseFactoryRefFromParams,
  resolveCheckout,
} from "./factory-helpers.ts"
import {
  handleMigrationDismiss,
  handleMigrationGet,
  handleMigrationRetry,
} from "./factory-migration-routes.ts"
import { handleSharedPages, handleWriteSharedPage } from "./factory-page-routes.ts"
import { body } from "./http-result.ts"
import { standardDefaults } from "./standard-defaults.ts"

export type FactoryRouteDeps = {
  ctx: Ctx
  mayChange: boolean
  /** The person's own App session; null for a caller with this computer's key, as agents have. */
  humanSessionId: string | null
  engine?: FactoryEnginePort
  onMutated?: () => void
}

async function handleList(deps: FactoryRouteDeps, url: URL): Promise<Response> {
  const scope = url.searchParams.get("scope")
  const engine = deps.engine ?? factoryEngine
  const projectId = scope ?? url.searchParams.get("projectId") ?? "all"
  if (projectId === "all" || projectId === "builtin") {
    const factories: ScopedFactoryEntry[] = await builtinFactories(deps.ctx, engine)
    if (projectId === "all") factories.push(...(await projectFactories(deps.ctx, deps.engine)))
    return okJson({ checkoutId: "", factories, defaultFactory: await defaultFactoryFor(deps.ctx) })
  }
  const checkout = await resolveCheckout(
    deps.ctx,
    projectId,
    scope ? null : url.searchParams.get("checkoutId"),
  )
  if (!checkout) return errJson(404, "not_found", "Project or checkout not found.")
  const discovered = await engine.discoverFactories(deps.ctx, checkout.root, checkout.projectId)
  return okJson({
    checkoutId: checkout.checkoutId,
    factories: discovered.entries,
    defaultFactory: await defaultFactoryFor(deps.ctx, projectId),
  })
}

async function handleGet(deps: FactoryRouteDeps, url: URL): Promise<Response> {
  const rawRef = parseFactoryRefFromParams(url)
  if (!rawRef) return errJson(400, "bad_args", "projectId and factoryId are required.")
  const checkout = rawRef.projectId
    ? await resolveCheckout(deps.ctx, rawRef.projectId, rawRef.checkoutId)
    : { projectId: "", checkoutId: "", root: deps.ctx.home }
  if (!checkout) return errJson(404, "not_found", "Project or checkout not found.")
  const ref: FactoryRef = {
    projectId: checkout.projectId,
    checkoutId: checkout.checkoutId,
    factoryId: rawRef.factoryId,
  }
  const engine = deps.engine ?? factoryEngine
  const loaded = await engine.loadFactory(deps.ctx, ref)
  const state =
    ref.factoryId === STANDARD_FACTORY_ID
      ? await effectiveStandard(deps.ctx, loaded.spec, checkout.projectId, checkout.root)
      : null
  const revision = state?.revision ?? ""
  const readiness = await engine.resolveReadiness(deps.ctx, {
    ref,
    definitionDigest: loaded.treeDigest,
    overlayRevision: revision,
    parameters: {},
  })
  return okJson({
    spec: state?.spec ?? loaded.spec,
    ...(state
      ? {
          personal: state.personal,
          project: state.project,
          personalRevision: state.personalRevision,
          projectRevision: state.projectRevision,
        }
      : {}),
    readiness,
    treeDigest: loaded.treeDigest,
    overlayRevision: revision,
  })
}

async function handleValidate(deps: FactoryRouteDeps, request: Request): Promise<Response> {
  const draft = (await body(request)) as unknown as FactoryDraftPayload
  if (!draft?.ref || !Array.isArray(draft.files)) {
    return errJson(400, "bad_args", "Expected a FactoryDraftPayload with ref and files.")
  }
  const engine = deps.engine ?? factoryEngine
  const res = await engine.validateFactoryDraft(deps.ctx, draft)
  return okJson({
    valid: res.valid,
    diagnostics: res.diagnostics,
    ...(res.spec ? { spec: res.spec } : {}),
  })
}

async function handleReadiness(deps: FactoryRouteDeps, url: URL): Promise<Response> {
  const rawRef = parseFactoryRefFromParams(url)
  if (!rawRef) return errJson(400, "bad_args", "projectId and factoryId are required.")
  const checkout = rawRef.projectId
    ? await resolveCheckout(deps.ctx, rawRef.projectId, rawRef.checkoutId)
    : { projectId: "", checkoutId: "", root: deps.ctx.home }
  if (!checkout) return errJson(404, "not_found", "Project or checkout not found.")
  const ref: FactoryRef = {
    projectId: checkout.projectId,
    checkoutId: checkout.checkoutId,
    factoryId: rawRef.factoryId,
  }
  const engine = deps.engine ?? factoryEngine
  const loaded = await engine.loadFactory(deps.ctx, ref)
  const revision =
    ref.factoryId === STANDARD_FACTORY_ID
      ? (await effectiveStandard(deps.ctx, loaded.spec, checkout.projectId, checkout.root)).revision
      : ""
  const readiness = await engine.resolveReadiness(deps.ctx, {
    ref,
    definitionDigest: loaded.treeDigest,
    overlayRevision: revision,
    parameters: {},
  })
  return okJson({ readiness })
}

async function handleReadFile(deps: FactoryRouteDeps, url: URL): Promise<Response> {
  const rawRef = parseFactoryRefFromParams(url)
  const relPath = url.searchParams.get("relPath") ?? ""
  if (!rawRef || !relPath)
    return errJson(400, "bad_args", "projectId, factoryId, and relPath are required.")
  const checkout = rawRef.projectId
    ? await resolveCheckout(deps.ctx, rawRef.projectId, rawRef.checkoutId)
    : { projectId: "", checkoutId: "", root: deps.ctx.home }
  if (!checkout) return errJson(404, "not_found", "Project or checkout not found.")
  const ref: FactoryRef = {
    projectId: checkout.projectId,
    checkoutId: checkout.checkoutId,
    factoryId: rawRef.factoryId,
  }
  const engine = deps.engine ?? factoryEngine
  const loaded = await engine.loadFactory(deps.ctx, ref)
  const files = Object.keys(loaded.rawFiles).sort((a, b) => a.localeCompare(b))
  const direct = ownValue(loaded.rawFiles, relPath)
  if (direct) {
    return okJson({ content: direct.content, digest: direct.sha256, files })
  }
  return errJson(
    404,
    "not_found",
    `File "${relPath}" is not part of factory "${rawRef.factoryId}".`,
  )
}

/** The editable factory a draft names in its checkout, or the refusal as a response. */
async function handleGitignore(deps: FactoryRouteDeps, request: Request): Promise<Response> {
  if (!deps.mayChange) return forbiddenWatchOnly()
  const raw = await body(request)
  const projectId = typeof raw.projectId === "string" ? raw.projectId : ""
  const checkoutId = typeof raw.checkoutId === "string" ? raw.checkoutId : ""
  const expected =
    raw.expectedGitignoreDigest === null || typeof raw.expectedGitignoreDigest === "string"
      ? raw.expectedGitignoreDigest
      : null
  const checkout = await resolveCheckout(deps.ctx, projectId, checkoutId)
  if (!checkout) return errJson(404, "not_found", "Project or checkout not found.")
  const res = await applyFactoryGitignorePatch(deps.ctx, checkout.root, expected)
  if (!res.ok) {
    return errJson(409, "conflict", ".gitignore changed on disk.", {
      conflict: true,
      diskDigest: res.diskDigest,
    })
  }
  deps.onMutated?.()
  return okJson({ applied: true, gitVisibility: res.gitVisibility })
}

async function handleCopyOrEject(deps: FactoryRouteDeps, request: Request): Promise<Response> {
  if (!deps.mayChange) return forbiddenWatchOnly()
  const raw = await body(request)
  const projectId = typeof raw.projectId === "string" ? raw.projectId : ""
  const checkoutId = typeof raw.checkoutId === "string" ? raw.checkoutId : ""
  const factoryId = typeof raw.factoryId === "string" ? raw.factoryId : STANDARD_FACTORY_ID
  const targetName = typeof raw.targetName === "string" ? raw.targetName : ""
  const mode = raw.mode === "eject" ? "eject" : "copy"
  const checkout = await resolveCheckout(deps.ctx, projectId, checkoutId)
  if (!checkout) return errJson(404, "not_found", "Project or checkout not found.")

  let validName: string
  try {
    validName = assertValidRepoItemName(targetName)
  } catch (error) {
    return errJson(
      400,
      "bad_args",
      error instanceof Error ? error.message : "Invalid factory name.",
    )
  }

  const result = await copyFactory(deps.ctx, {
    root: checkout.root,
    ref: { projectId, checkoutId: checkout.checkoutId, factoryId },
    target: validName,
    mode,
    overwrite: raw.overwrite === true,
  })
  if (result.collision)
    return errJson(409, "factory_exists", "Choose a different name or confirm overwrite.", result)
  const writtenFiles = result.files
  const gitVisibility = await computeGitVisibility(deps.ctx, checkout.root, writtenFiles)
  deps.onMutated?.()
  return okJson({ factoryId: validName, files: writtenFiles, gitVisibility })
}

async function handleRuns(deps: FactoryRouteDeps, url: URL): Promise<Response> {
  // Runs are history across every registered repository; omit factoryId for every factory.
  const factoryId = url.searchParams.get("factoryId") ?? undefined
  return okJson(
    await factoryRunsAcrossRepos(deps.ctx, {
      ...(factoryId ? { factoryId } : {}),
      engine: deps.engine ?? factoryEngine,
    }),
  )
}

const FACTORY_ROUTES: Readonly<
  Record<string, (deps: FactoryRouteDeps, request: Request, url: URL) => Promise<Response>>
> = {
  "GET /api/factories": (deps, _req, url) => handleList(deps, url),
  "GET /api/factories/get": (deps, _req, url) => handleGet(deps, url),
  "POST /api/factories/validate": (deps, req) => handleValidate(deps, req),
  "GET /api/factories/readiness": (deps, _req, url) => handleReadiness(deps, url),
  "GET /api/factories/file": (deps, _req, url) => handleReadFile(deps, url),
  "POST /api/factories/commit": (deps, req) => handleCommitDraft(deps, req),
  "POST /api/factories/gitignore": (deps, req) => handleGitignore(deps, req),
  "GET /api/factories/draft": (deps, _req, url) => handleDraftRead(deps, url),
  "POST /api/factories/draft": (deps, req) => handleDraftWrite(deps, req, "begin"),
  "POST /api/factories/draft/merge": (deps, req) => handleDraftWrite(deps, req, "merge"),
  "POST /api/factories/draft/save": (deps, req) => handleDraftWrite(deps, req, "save"),
  "POST /api/factories/draft/discard": (deps, req) => handleDraftWrite(deps, req, "discard"),
  "GET /api/factories/standard-overlay": standardDefaults,
  "PUT /api/factories/standard-overlay": standardDefaults,
  "DELETE /api/factories/standard-overlay": standardDefaults,
  "GET /api/factories/pages": (deps, _req, url) => handleSharedPages(deps, url),
  "PUT /api/factories/pages": (deps, req) => handleWriteSharedPage(deps, req),
  "POST /api/factories/copy-or-eject": (deps, req) => handleCopyOrEject(deps, req),
  "GET /api/factories/runs": (deps, _req, url) => handleRuns(deps, url),
  "GET /api/factories/runs/report": (deps, _req, url) => handleAutomationReport(deps, url),
  "GET /api/factories/automations": (deps, _req, url) => handleAutomationsList(deps, url),
  "PUT /api/factories/automations/enabled": (deps, req) => handleAutomationToggle(deps, req),
  "POST /api/factories/automations/test": (deps, req) => handleAutomationTest(deps, req),
  "GET /api/factories/migration": (deps) => handleMigrationGet(deps),
  "POST /api/factories/migration/dismiss": (deps) => handleMigrationDismiss(deps),
  "POST /api/factories/migration/retry": (deps) => handleMigrationRetry(deps),
}

/** Handle `/api/factories` and `/api/factories/*`, returning `null` for non-matching paths. */
export async function factoryRoute(
  deps: FactoryRouteDeps,
  request: Request,
  url: URL,
): Promise<Response | null> {
  const { pathname } = url
  if (pathname !== "/api/factories" && !pathname.startsWith("/api/factories/")) return null
  const key = `${request.method} ${pathname}`
  const handler = FACTORY_ROUTES[key]
  if (!handler) return errJson(404, "not_found", `Unknown factory route: ${key}`)
  try {
    return await handler(deps, request, url)
  } catch (error) {
    return errJson(
      400,
      "bad_args",
      error instanceof Error ? error.message : "Factory request failed.",
    )
  }
}
