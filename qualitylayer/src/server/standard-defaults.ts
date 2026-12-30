import { join } from "node:path"
import { writeConfig } from "../core/config.ts"
import { DEFAULT_CONFIG } from "../core/config-values.ts"
import { factoryEngine } from "../core/factory/index.ts"
import {
  readStandardOverlay,
  standardOverridePath,
  writeStandardOverlay,
} from "../core/factory/overlay.ts"
import {
  effectiveStandard,
  normalizeControls,
  projectOverlayContext,
  type Values,
  validateDefaults,
} from "../core/factory/overlay-defaults.ts"
import type { Ctx } from "../ctx.ts"
import type { FactorySpec } from "../factory-contracts.ts"
import { STANDARD_FACTORY_ID } from "../factory-contracts.ts"
import { errJson, okJson, resolveCheckout } from "./factory-helpers.ts"
import type { FactoryRouteDeps } from "./factory-routes.ts"
import { body } from "./http-result.ts"

/** Personal defaults (null) or one project's checkout. */
export type DefaultsTarget = { projectId: string; checkoutId: string; root: string } | null

/** A refused defaults read or write, with the HTTP status the App's route answers. */
export class DefaultsError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra?: Record<string, unknown>,
  ) {
    super(message)
  }
}

async function standardSpec(ctx: Ctx, target: DefaultsTarget) {
  const { spec } = await factoryEngine.loadFactory(ctx, {
    projectId: target?.projectId ?? "",
    checkoutId: target?.checkoutId ?? "",
    factoryId: STANDARD_FACTORY_ID,
  })
  return spec
}

/** Standard's effective parameters for the target, with the target scope's own overrides. */
export async function readStandardDefaults(ctx: Ctx, target: DefaultsTarget) {
  const spec = await standardSpec(ctx, target)
  const state = await effectiveStandard(ctx, spec, target?.projectId, target?.root)
  return {
    ...state,
    builtin: Object.fromEntries(Object.entries(spec.parameters).map(([id, d]) => [id, d.default])),
    scope: target ? ("project" as const) : ("personal" as const),
    overlayRevision: state.revision,
    revision: state.projectRevision ?? state.personalRevision,
    parameters: target ? state.project : state.personal,
  }
}

/** Patch (null removes a key) or reset the target scope's Standard defaults, strictly validated. */
export async function writeStandardDefaults(
  ctx: Ctx,
  target: DefaultsTarget,
  write: { parameters?: unknown; reset?: boolean; expectedRevision?: string | null },
) {
  const scoped = target ? projectOverlayContext(ctx, target.projectId, target.root) : ctx
  const spec = await standardSpec(ctx, target)
  return ctx.fs.withLock(join(ctx.home, "standard-defaults.lock"), async () => {
    const current = await readStandardOverlay(scoped)
    const expected = write.expectedRevision
    if (
      expected &&
      expected !== current.revision &&
      expected !== (await readStandardDefaults(ctx, target)).overlayRevision
    )
      throw new DefaultsError(409, "conflict", "Reload Standard defaults before saving.", {
        conflict: true,
        revision: current.revision,
      })
    if (write.reset) await resetOverlay(scoped)
    else await patchOverlay(scoped, spec, current, overlayPart(target, write.parameters))
    // Standard falls back to the person's Settings, so what is taken back here is taken back there.
    if (!target) await writeSettings(ctx, write)
    return { ...(await readStandardDefaults(ctx, target)), saved: true as const }
  })
}

const { secondOpinion: OPINION } = DEFAULT_CONFIG
/** The built-in value of each Standard parameter that has a place in Settings. */
const SETTINGS_OF: Readonly<Record<string, Record<string, unknown>>> = {
  planApproval: { gateMode: DEFAULT_CONFIG.gateMode },
  finalApproval: { gateMode: DEFAULT_CONFIG.gateMode },
  sessionMode: { planHandover: DEFAULT_CONFIG.planHandover },
  designReview: { designReview: DEFAULT_CONFIG.designReview },
  independentReview: { independentReview: DEFAULT_CONFIG.independentReview },
  // Who reads and on which model stays: that is Settings › Models.
  secondOpinion: {
    secondOpinion: { enabled: OPINION.enabled, plan: OPINION.plan, change: OPINION.change },
  },
  securityScans: { securityScans: DEFAULT_CONFIG.securityScans },
  pullRequestWatch: { pullRequests: DEFAULT_CONFIG.pullRequests },
}

const isPatch = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** Watching pull requests is one switch, in Settings: your own choice is never kept a second time. */
function overlayPart(target: DefaultsTarget, patch: unknown): unknown {
  if (target || !isPatch(patch) || typeof patch.pullRequestWatch !== "boolean") return patch
  return { ...patch, pullRequestWatch: null }
}

async function writeSettings(ctx: Ctx, write: { parameters?: unknown; reset?: boolean }) {
  const patch = isPatch(write.parameters) ? write.parameters : {}
  const back = Object.keys(SETTINGS_OF).filter((key) => write.reset || patch[key] === null)
  const settings = Object.assign({}, ...back.map((key) => SETTINGS_OF[key])) as Record<
    string,
    unknown
  >
  if (!write.reset && typeof patch.pullRequestWatch === "boolean")
    settings.pullRequests = { watch: patch.pullRequestWatch }
  if (Object.keys(settings).length > 0) await writeConfig(ctx, settings)
}

async function resetOverlay(scoped: Ctx) {
  await scoped.fs.remove(standardOverridePath(scoped))
  if (await scoped.fs.exists(standardOverridePath(scoped))) throw new Error("Reset was not saved.")
}

async function patchOverlay(
  scoped: Ctx,
  spec: FactorySpec,
  current: Awaited<ReturnType<typeof readStandardOverlay>>,
  patch: unknown,
) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch))
    throw new DefaultsError(400, "bad_args", "parameters object is required.")
  if (current.diagnostics.some((d) => d.severity === "error"))
    throw new DefaultsError(
      409,
      "invalid_overlay",
      "Repair or reset the unreadable defaults first.",
    )
  let parameters: Values
  try {
    parameters = mergeParameters(
      spec,
      current.overlay?.parameters ?? {},
      patch as Record<string, unknown>,
    )
  } catch (error) {
    throw new DefaultsError(400, "bad_args", error instanceof Error ? error.message : String(error))
  }
  await writeStandardOverlay(scoped, {
    ...current.overlay,
    overlay: 1,
    factory: STANDARD_FACTORY_ID,
    parameters,
  })
}

/** The scope a request names: personal (null target) or one project's checkout, else the refusal. */
async function requestedTarget(
  deps: FactoryRouteDeps,
  raw: Record<string, unknown>,
  url: URL,
): Promise<Response | { target: DefaultsTarget }> {
  const projectId = String(raw.projectId ?? url.searchParams.get("projectId") ?? "")
  const checkoutId = String(raw.checkoutId ?? url.searchParams.get("checkoutId") ?? "")
  const scope = raw.scope ?? url.searchParams.get("scope") ?? (projectId ? "project" : "personal")
  if (scope !== "project" && scope !== "personal")
    return errJson(400, "bad_args", "Choose personal or project defaults.")
  const checkout =
    scope === "project" ? await resolveCheckout(deps.ctx, projectId, checkoutId) : null
  if (scope === "project" && !checkout)
    return errJson(404, "not_found", "Project or checkout not found.")
  return { target: checkout }
}

function writeFailure(error: unknown): Response {
  return error instanceof DefaultsError
    ? errJson(error.status, error.code, error.message, error.extra)
    : errJson(
        500,
        "write_failed",
        "Standard defaults could not be saved. Check file permissions and retry.",
      )
}

export async function standardDefaults(deps: FactoryRouteDeps, req: Request, url: URL) {
  const writing = req.method !== "GET"
  if (writing && !deps.mayChange)
    return errJson(403, "forbidden", "Open the App to change Standard defaults.")
  const raw = writing ? await body(req) : {}
  const requested = await requestedTarget(deps, raw, url)
  if (requested instanceof Response) return requested
  const { target } = requested
  if (!writing) return okJson(await readStandardDefaults(deps.ctx, target))
  try {
    const saved = await writeStandardDefaults(deps.ctx, target, {
      parameters: raw.parameters,
      reset: req.method === "DELETE",
      expectedRevision: (raw.expectedRevision ?? url.searchParams.get("expectedRevision")) as
        | string
        | null,
    })
    deps.onMutated?.()
    return okJson(saved)
  } catch (error) {
    return writeFailure(error)
  }
}

function mergeParameters(spec: FactorySpec, current: Values, raw: Record<string, unknown>) {
  const patch = normalizeControls(raw)
  const next = { ...current }
  for (const [key, value] of Object.entries(patch)) {
    // Preserve extensions in migrated overlays even when their definition is no longer installed.
    const extension = Object.hasOwn(current, key) && !Object.hasOwn(spec.parameters, key)
    if (!extension || typeof value !== typeof current[key]) validateDefaults(spec, { [key]: value })
    if (value === null) delete next[key]
    else next[key] = value as Values[string]
  }
  return next
}
