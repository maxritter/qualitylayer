import { readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import type { RunRecord, StartRequest } from "../core/run/contracts.ts"
import { windowsRunCapability } from "../core/run/windows.ts"
import { assertBuildWaits } from "./build-waits.ts"
import { handoffChatWorkflow } from "./chat-workflow-handoff.ts"
import { refuse, sessionAuthority } from "./guard.ts"
import { readLaunchBody } from "./run-launch-files.ts"
import { parseRunStart, readRunBody } from "./run-start-request.ts"
import type { RouteDeps } from "./runs-routes.ts"
import { validateStartUpload } from "./runs-routes-control.ts"
import { summarizeRun } from "./runs-summary.ts"
import { type Attachment, json, refusal } from "./runs-types.ts"

export type AppQuitFailure = {
  at: number
  reason: string
  failures: { run: string; message: string }[]
}

export function readAppQuitFailure(home: string): AppQuitFailure | undefined {
  try {
    const file = join(home, "app-quit-failure.json")
    if (statSync(file).size > 64 * 1024) return undefined
    const saved = JSON.parse(readFileSync(file, "utf8")) as Partial<AppQuitFailure> | null
    if (!saved || !Number.isFinite(saved.at) || saved.reason !== "app-quit") return undefined
    if (!Array.isArray(saved.failures) || saved.failures.length > 128) return undefined
    const valid = saved.failures.every(
      (failure) => typeof failure.run === "string" && typeof failure.message === "string",
    )
    return valid ? (saved as AppQuitFailure) : undefined
  } catch {
    return undefined
  }
}

const COMMAND_SETTINGS = new Set(["answers", "model", "effort"])

/**
 * What the command line may start with this computer's key: a task's planning, a new task's planning
 * and an approved Plan's build, each on a native agent. Permission modes, resumed conversations,
 * plain terminals and every other purpose stay with the App.
 */
export function commandMayStart(input: StartRequest): boolean {
  const planning =
    input.purpose.kind === "task" ||
    (input.purpose.kind === "new-task" && input.allocateTask === true)
  const asksMore = input.resumeNative !== undefined || input.confirmBypass !== undefined
  const plainSettings = Object.keys(input.settings ?? {}).every((key) => COMMAND_SETTINGS.has(key))
  return planning && input.agent !== "other" && !asksMore && plainSettings
}

export async function handleStartByKey(
  deps: RouteDeps,
  request: Request,
): Promise<Response | null> {
  try {
    const upload = await readLaunchBody(request, readRunBody)
    const input = parseRunStart(upload.input)
    if (!commandMayStart(input)) return null
    const denied = validateStartUpload(upload, input, { keyPaired: false })
    if (denied) return json({ error: await denied.text() }, denied.status)
    if (process.platform === "win32" && !windowsRunCapability().supported)
      return refusal(409, `Windows terminal is unavailable: ${windowsRunCapability().reason}`)
    if (input.purpose.kind === "task" && input.purpose.phase === undefined)
      await assertBuildWaits(deps.ctx, input.purpose.task)
    const run = await new Promise<RunRecord>((resolve, reject) => {
      void deps.startRun(input, null, resolve, upload.files).then(resolve, reject)
    })
    return json(await summarizeRun(deps.ctx, run, true, false))
  } catch (cause) {
    return json({ error: cause instanceof Error ? cause.message : String(cause) }, 409)
  }
}

type ChatWorkflowBody = {
  type?: unknown
  retry?: unknown
  fromSavedPlan?: unknown
  native?: { run?: unknown; generation?: unknown; nativeSession?: unknown }
}

function isValidNativeWindow(
  native: ChatWorkflowBody["native"],
): native is { run: string; generation: number; nativeSession: string } {
  if (!native || !Number.isSafeInteger(native.generation)) return false
  const validRun = typeof native.run === "string" && /^[a-f0-9-]{1,128}$/.test(native.run)
  const validSession =
    typeof native.nativeSession === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(native.nativeSession)
  return validRun && validSession
}

function parseChatWorkflowInput(value: unknown, proof: string | null) {
  const input = value as ChatWorkflowBody | null
  if (!input || !proof || !/^[a-f0-9]{64}$/.test(proof)) return null
  if (input.type !== "feature" && input.type !== "bugfix") return null
  if (!isValidNativeWindow(input.native)) return null
  return {
    type: input.type as "feature" | "bugfix",
    retry: input.retry === true,
    fromSavedPlan: input.fromSavedPlan === true,
    native: { ...input.native, proof },
  }
}

function isChatControllerCurrent(
  deps: RouteDeps,
  authority: ReturnType<typeof sessionAuthority>,
  native: { run: string; generation: number; proof: string },
  attachment: Attachment | undefined,
): boolean {
  const controller = deps.controllers.get(native.run)
  if (!authority || !controller || !attachment) return false
  if (attachment.closed || attachment.replaying || !deps.currentAttachment(attachment)) return false
  if (controller.data.session !== authority.id || controller.data.generation !== native.generation)
    return false
  return (
    attachment.pickerProof?.value === native.proof &&
    attachment.pickerProof.generation === native.generation
  )
}

function makeChatControllerGuard(
  deps: RouteDeps,
  authority: ReturnType<typeof sessionAuthority>,
  native: { run: string; generation: number; proof: string },
) {
  const controller = deps.controllers.get(native.run)
  const attachment = controller && deps.attachments.get(controller)
  const current = () =>
    Boolean(controller) &&
    deps.controllers.get(native.run) === controller &&
    isChatControllerCurrent(deps, authority, native, attachment)
  return { attachment, current }
}

export async function handleStartChatWorkflow(
  deps: RouteDeps,
  request: Request,
  id: string,
  value: unknown,
): Promise<Response> {
  const denied = refuse(request, deps.guard, true)
  if (denied) return refusal(denied.status, denied.reason)
  const parsed = parseChatWorkflowInput(value, request.headers.get("x-qualitylayer-picker-proof"))
  if (!parsed) return refusal(400, "A bounded current native window is required to start the Plan")
  const authority = sessionAuthority(request, deps.guard)
  const { attachment, current } = makeChatControllerGuard(deps, authority, parsed.native)
  if (!current())
    return refusal(403, "Only the current replay-complete controller can start the Plan")
  try {
    const result = await handoffChatWorkflow(
      deps.ctx,
      id,
      parsed.type,
      parsed.native,
      parsed.retry,
      {
        current,
        capable: async () =>
          current() && Boolean(attachment) && (await deps.capable(attachment as Attachment)),
      },
      undefined,
      parsed.fromSavedPlan,
    )
    return json(result)
  } catch (cause) {
    return refusal(
      409,
      cause instanceof Error ? cause.message : "The Plan request could not be sent",
    )
  }
}
