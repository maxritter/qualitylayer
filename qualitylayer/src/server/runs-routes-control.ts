import { admit } from "../core/licensing-client/admission.ts"
import { type ControlRequest, PROTECTED_SETTINGS, type RunRecord } from "../core/run/contracts.ts"
import { controlRun, validateControl } from "../core/run/control.ts"
import { NativeSettingsUnknownError } from "../core/run/effective-native-settings.ts"
import { readRun } from "../core/run/registry.ts"
import { queueSettings } from "../core/run/settings-intent.ts"
import { windowsRunCapability } from "../core/run/windows.ts"
import type { sessionAuthority } from "./guard.ts"
import { json as refusedJson } from "./http-result.ts"
import { readLaunchBody } from "./run-launch-files.ts"
import { parseRunStart, parseSettings, readRunBody } from "./run-start-request.ts"
import type { RouteDeps } from "./runs-routes.ts"
import { summarizeRun } from "./runs-summary.ts"
import { json, refusal } from "./runs-types.ts"

type Authority = NonNullable<ReturnType<typeof sessionAuthority>>

export function validateStartUpload(
  upload: Awaited<ReturnType<typeof readLaunchBody>>,
  input: ReturnType<typeof parseRunStart>,
  authority: Pick<Authority, "keyPaired">,
): Response | null {
  if (
    upload.files.length &&
    (input.agent === "other" || !["new-task", "task", "artifact"].includes(input.purpose.kind))
  )
    return refusal(400, "Attachments require a native task or artifact launch")
  const { fromPlan, design } = input.purpose.kind === "new-task" ? input.purpose : {}
  const has = (name: string) => upload.files.some((file) => file.name === name)
  if (fromPlan !== undefined && !has(fromPlan))
    return refusal(400, "Attach the plan the task starts from")
  if (design !== undefined && !has(design))
    return refusal(400, "Attach the page the task builds from")
  if (
    input.settings &&
    PROTECTED_SETTINGS.some((key) => key in (input.settings ?? {})) &&
    !authority.keyPaired
  )
    return refusal(403, "Only the App and browsers it opened can override protected run settings")
  return null
}

async function handlePostStart(
  deps: RouteDeps,
  request: Request,
  authority: Authority,
  canStart: boolean,
): Promise<Response> {
  if (process.platform === "win32" && !windowsRunCapability().supported)
    return refusal(409, `Windows terminal is unavailable: ${windowsRunCapability().reason}`)
  if (!canStart)
    return refusal(
      403,
      "This browser can watch and stop; start from the App or a browser it opened",
    )
  const upload = await readLaunchBody(request, readRunBody)
  const input = parseRunStart(upload.input)
  const denied = validateStartUpload(upload, input, authority)
  if (denied) return denied
  // Answered once the run and its host are recorded (or the start ends or is refused first).
  const run = await new Promise<RunRecord>((resolve, reject) => {
    void deps.startRun(input, authority.id, resolve, upload.files).then(resolve, reject)
  })
  return json(await summarizeRun(deps.ctx, run, canStart, authority.keyPaired))
}

async function handleConfigureControl(
  deps: RouteDeps,
  run: RunRecord,
  input: ControlRequest,
  authority: Authority,
  canStart: boolean,
): Promise<Response> {
  const proof = deps.guard.sessions?.authorityProof(authority.id)
  if (!authority.keyPaired || !proof) return refusal(403, "This browser cannot change settings")
  const queued = await queueSettings(deps.ctx, run, input, proof)
  const changed = await deps.applySettings(queued)
  if (changed.pendingSettings?.error) {
    return json(
      {
        error: changed.pendingSettings.error,
        ...(changed.pendingSettings.missing
          ? { code: "native_settings_unknown", fields: changed.pendingSettings.missing }
          : {}),
      },
      409,
    )
  }
  if (changed.status === "failed" && changed.error) return json({ error: changed.error }, 409)
  return json(await summarizeRun(deps.ctx, changed, canStart, true))
}

function checkControlAuthority(
  run: RunRecord,
  input: ControlRequest,
  authority: Authority,
  canStart: boolean,
): Response | null {
  if (input.generation !== run.generation) return refusal(409, "stale run generation")
  if (input.action === "take-control") {
    return refusal(
      409,
      "Take control must use the mounted terminal's socket; a cookie cannot identify a tab",
    )
  }
  if (input.action !== "stop" && !canStart)
    return refusal(403, "This browser can watch and stop this run")
  if (input.settings && !authority.keyPaired)
    return refusal(403, "Only the App and browsers it opened can change run settings")
  return null
}

async function handleControlPost(
  deps: RouteDeps,
  id: string,
  request: Request,
  authority: Authority,
  canStart: boolean,
): Promise<Response> {
  const run = readRun(deps.ctx.home, id)
  if (!run) return refusal(404, "Agent run not found")
  const input = validateControl(await readRunBody(request))
  const denied = checkControlAuthority(run, input, authority, canStart)
  if (denied) return denied
  // The route is open so that a running agent can always be stopped.
  if (input.action !== "stop") {
    const admitted = await admit(deps.ctx)
    if (!admitted.ok) return refusedJson(admitted)
  }
  parseSettings(input.settings)
  if (input.action === "configure")
    return handleConfigureControl(deps, run, input, authority, canStart)
  const changed =
    input.action === "send-request"
      ? await deps.sendRequest(run)
      : await controlRun(deps.ctx, run, input, {
          prepareResume: (current, choice) => deps.prepareResume(current, choice),
        })
  return json(await summarizeRun(deps.ctx, changed, canStart, authority.keyPaired))
}

export async function handleMutatingRunRoute(
  deps: RouteDeps,
  request: Request,
  path: string,
  authority: Authority,
  canStart: boolean,
): Promise<Response> {
  try {
    if (path === "/api/agent-runs" && request.method === "POST")
      return await handlePostStart(deps, request, authority, canStart)
    const id = /^\/api\/agent-runs\/([a-f0-9-]+)\/control$/.exec(path)?.[1]
    if (id && request.method === "POST")
      return await handleControlPost(deps, id, request, authority, canStart)
  } catch (cause) {
    if (cause instanceof NativeSettingsUnknownError)
      return json({ error: cause.message, code: cause.code, fields: cause.fields }, 409)
    return json({ error: cause instanceof Error ? cause.message : String(cause) }, 409)
  }
  return refusal(404, "agent run route not available")
}
