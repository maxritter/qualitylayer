import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { isNativeAgent, type NativeAgent } from "../agents/ids.ts"
import type { Task } from "./store.ts"

export type PickerReference = {
  agent: NativeAgent
  session: string
  callId: string
  inputDigest: string
  seenAt: number
}

export type PickerState = {
  pending: number
  expired: number
  recorded: number
  unavailable?: boolean
  /** Native pickers that closed with no answer at all (Codex's Default mode resolves an unanswered one after about two minutes). */
  unanswered?: number
}

export type PickerPayload = {
  session_id?: unknown
  tool_name?: unknown
  tool_use_id?: unknown
  tool_input?: unknown
  is_error?: unknown
}

export const MAX_PICKER_REFERENCES = 32
export const MAX_PICKER_BYTES = 32 * 1024
export const MAX_PICKER_AGE = 24 * 60 * 60 * 1000

export const pickerRefFile = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "native-picker-completions.json")

export const emptyPickerState = (): PickerState => ({ pending: 0, expired: 0, recorded: 0 })

export const samePickerRef = (a: PickerReference, b: PickerReference) =>
  a.agent === b.agent && a.session === b.session && a.callId === b.callId

export function pickerAgent(tool: unknown): NativeAgent | null {
  switch (tool) {
    case "AskUserQuestion":
      return "claude-code"
    case "request_user_input":
      return "codex"
    case "ql_ask":
      return "pi"
    case "question":
      return "opencode"
    default:
      return null
  }
}

function validateReference(ref: Record<string, unknown> | null): void {
  const validSession =
    ref !== null &&
    isNativeAgent(ref.agent) &&
    typeof ref.session === "string" &&
    /^[A-Za-z0-9_.-]{1,128}$/.test(ref.session)
  if (!validSession) throw new Error("Invalid native picker session")
  const validCallId =
    typeof ref.callId === "string" && ref.callId.length > 0 && ref.callId.length <= 256
  const validDigest = typeof ref.inputDigest === "string" && /^[a-f0-9]{64}$/.test(ref.inputDigest)
  if (!validCallId || !validDigest) throw new Error("Invalid native picker call")
  if (typeof ref.seenAt !== "number" || !Number.isFinite(ref.seenAt) || ref.seenAt <= 0)
    throw new Error("Invalid native picker timestamp")
}

export async function readPickerReferences(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<PickerReference[]> {
  const path = pickerRefFile(task)
  if (!(await ctx.fs.exists(path))) return []
  const info = await ctx.fs.stat?.(path)
  if (info && info.size > MAX_PICKER_BYTES)
    throw new Error("Native picker references exceed their byte bound")
  const text = await ctx.fs.readFile(path)
  if (Buffer.byteLength(text) > MAX_PICKER_BYTES)
    throw new Error("Native picker references exceed their byte bound")
  const value = JSON.parse(text)
  if (
    value?.version !== 1 ||
    !Array.isArray(value.pending) ||
    value.pending.length > MAX_PICKER_REFERENCES
  )
    throw new Error("Invalid native picker references")
  for (const ref of value.pending) validateReference(ref)
  return value.pending as PickerReference[]
}

export async function updatePickerReferences(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  change: (refs: PickerReference[]) => PickerReference[],
): Promise<void> {
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.withLock(`${pickerRefFile(task)}.lock`, async () => {
    const next = change(await readPickerReferences(ctx, task))
    const text = `${JSON.stringify({ version: 1, pending: next })}\n`
    if (next.length > MAX_PICKER_REFERENCES || Buffer.byteLength(text) > MAX_PICKER_BYTES)
      throw new Error("Native picker reference capacity reached")
    await ctx.fs.atomicWrite(pickerRefFile(task), text)
  })
}

export function pickerPending(
  state: PickerState,
):
  | { native_picker_pending: { count: number; expired: number; status: string } }
  | { native_picker_unanswered: { count: number; status: string } }
  | Record<string, never> {
  if (!state.pending && !state.unavailable && state.unanswered)
    return {
      native_picker_unanswered: {
        count: state.unanswered,
        status:
          "The picker closed without a pick, which is no answer. Print the question with its choices numbered, end your turn, and record the person's next message with qualitylayer question answered.",
      },
    }
  if (!state.pending && !state.unavailable) return {}
  return {
    native_picker_pending: {
      count: state.pending,
      expired: state.expired,
      status: state.unavailable
        ? "Native picker completion could not be retained or read; no answer was recorded. Retry the picker or inspect the local runtime."
        : state.expired
          ? "Native picker evidence exceeded its 24-hour retry window; ask the pending question again. No answer was inferred."
          : "Waiting for the native client to save its picker result. Run qualitylayer question poll to collect the saved result. Show the picker only once. If the person's answer appears as a message in this chat, record their exact words with qualitylayer question answered --id <question-id>.",
    },
  }
}
