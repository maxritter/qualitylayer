import type { PickerRequest, PickerResult } from "../core/conversation/codex-picker.ts"
import type { ApprovalDecision } from "../core/conversation/types.ts"
import type { Attachment } from "../core/interaction-docs/attachments.ts"
import type { NativeAnswerUpload } from "./agent-window/conversation/Question.tsx"
import { licenceRefusal } from "./http.ts"
import { missingNativeSettings, NativeSettingsUnknown } from "./native-settings-error.ts"
import type { RunWindow } from "./run-context.tsx"
import { runTaskId } from "./runs-api.ts"

export type FetchRun = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

const HEX_PROOF_RE = /^[a-f0-9]{64}$/

/** One read of a session's record: undefined when the server has none, `problem` when the read fails. */
export async function readRecord<T>(
  fetcher: FetchRun,
  path: string,
  problem: string,
  init?: RequestInit,
) {
  const response = await fetcher(path, init)
  if (response.status === 404) return undefined
  if (!response.ok) throw new Error(problem)
  return (await response.json()) as T
}

/** The request as JSON, or as a form when files go with it. */
function runRequestBody(
  request: unknown,
  files?: readonly File[],
): Pick<RequestInit, "headers" | "body"> {
  if (!files?.length)
    return { headers: { "content-type": "application/json" }, body: JSON.stringify(request) }
  const upload = new FormData()
  upload.set("request", JSON.stringify(request))
  for (const file of files) upload.append("file", file, file.name)
  return { body: upload }
}

function jsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** Why the App refused a run call, as the error the page shows. */
function runRefusal(status: number, payload: unknown, text: string): Error {
  const missing = missingNativeSettings(payload)
  if (missing) return new NativeSettingsUnknown(missing)
  const reason = payload && typeof payload === "object" && "error" in payload ? payload.error : text
  if (status === 402 && typeof reason === "object" && reason !== null) return licenceRefusal(reason)
  return new Error(
    typeof reason === "string" && reason ? reason : "The agent run could not be loaded.",
  )
}

export async function callRunApi<T>(
  fetcher: FetchRun,
  path: string,
  request?: unknown,
  files?: readonly File[],
): Promise<T> {
  const response = await fetcher(
    path,
    request === undefined ? undefined : { method: "POST", ...runRequestBody(request, files) },
  )
  const text = await response.text()
  const payload = jsonOrNull(text)
  if (!response.ok) throw runRefusal(response.status, payload, text)
  if (payload === null) throw new Error("The App returned an unreadable agent run.")
  return payload as T
}

export async function handoffRunWorkflow(
  fetcher: FetchRun,
  opts: {
    run: RunWindow
    type: "feature" | "bugfix"
    proof: string
    retry: boolean
    fromSavedPlan: boolean
  },
): Promise<{ handoff: "sent" | "already_sent" | "pending" | "uncertain" }> {
  const task = runTaskId(opts.run)
  if (!task || !opts.run.nativeSession || !HEX_PROOF_RE.test(opts.proof))
    throw new Error("Take control of the current agent window before starting the Plan")
  const response = await fetcher(`/api/tasks/${encodeURIComponent(task)}/chat/promote`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-qualitylayer-picker-proof": opts.proof },
    body: JSON.stringify({
      type: opts.type,
      retry: opts.retry,
      ...(opts.fromSavedPlan ? { fromSavedPlan: true } : {}),
      native: {
        run: opts.run.id,
        generation: opts.run.generation,
        nativeSession: opts.run.nativeSession,
      },
    }),
  })
  const result = (await response.json()) as { handoff?: unknown; error?: unknown }
  const valid = ["sent", "already_sent", "pending", "uncertain"].includes(String(result.handoff))
  if (!response.ok || !valid) {
    throw new Error(
      typeof result.error === "string" ? result.error : "The Plan request could not be confirmed",
    )
  }
  return { handoff: result.handoff as "sent" | "already_sent" | "pending" | "uncertain" }
}

export async function attachRunFiles(
  fetcher: FetchRun,
  run: RunWindow,
  draft: string,
  files: readonly File[],
): Promise<Attachment[]> {
  const form = new FormData()
  form.set("draft", draft)
  form.set("generation", String(run.generation))
  for (const file of files) form.append("file", file, file.name)
  const response = await fetcher(`/api/agent-runs/${encodeURIComponent(run.id)}/message-files`, {
    method: "POST",
    body: form,
  })
  const payload = (await response.json()) as { files?: Attachment[]; error?: string }
  if (!response.ok || !Array.isArray(payload.files))
    throw new Error(payload.error || "Could not attach these files. Your draft is kept.")
  return payload.files
}

export async function answerRunApproval(
  fetcher: FetchRun,
  run: RunWindow,
  approval: string,
  answer: ApprovalDecision,
): Promise<void> {
  const response = await fetcher(
    `/api/agent-runs/${encodeURIComponent(run.id)}/approvals/${encodeURIComponent(approval)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(answer),
    },
  )
  if (response.ok) return
  let message = "The answer could not be sent."
  try {
    const body = (await response.json()) as { error?: unknown }
    if (typeof body.error === "string") message = body.error
  } catch {
    // Keep the plain message.
  }
  throw new Error(message)
}

function pickerFormBody(payloadBody: object, upload?: NativeAnswerUpload): FormData | string {
  if (!upload) return JSON.stringify(payloadBody)
  const form = new FormData()
  form.set("answer", JSON.stringify(payloadBody))
  form.set("draft", upload.draft)
  for (const file of upload.files) form.append("file", file, file.name)
  return form
}

export async function answerRunPicker(
  fetcher: FetchRun,
  run: RunWindow,
  answer: PickerRequest | { callId: string; answers: Record<string, string[]> },
  proof: string,
  upload?: NativeAnswerUpload,
): Promise<PickerResult> {
  if (!HEX_PROOF_RE.test(proof)) throw new Error("Take control to answer this question.")
  const body = pickerFormBody({ ...answer, generation: run.generation }, upload)
  const response = await fetcher(`/api/agent-runs/${encodeURIComponent(run.id)}/picker`, {
    method: "POST",
    headers: {
      ...(typeof body === "string" ? { "content-type": "application/json" } : {}),
      "x-qualitylayer-picker-proof": proof,
    },
    body,
  })
  const payload = (await response.json()) as {
    status?: unknown
    message?: unknown
    error?: unknown
  }
  const valid = ["submitted", "confirmed", "expired", "refused"].includes(String(payload.status))
  if (!response.ok || !valid) {
    throw new Error(
      typeof payload.error === "string"
        ? payload.error
        : "The answer could not be sent. Take control and try again.",
    )
  }
  return {
    status: payload.status as "submitted" | "confirmed" | "expired" | "refused",
    ...(typeof payload.message === "string" ? { message: payload.message } : {}),
  }
}
