import { createHash } from "node:crypto"
import type { NativeAgent } from "../agents/ids.ts"

export type SessionAnswer = {
  question: string
  answer: string
  labels?: string[]
  notes?: string
  /** What the person typed instead of, or beside, a choice the question offered. */
  typed?: string
  /** The labels this question offered in the dialog, as the agent wrote them. */
  offered?: string[]
}
/** `person`: the client's record says they answered it themselves; `nobody`: the dialog ran out of time. */
export type AnsweredBy = "person" | "nobody"
export type SessionProof = {
  agent: NativeAgent
  session: string
  callId: string
  recordedAt: number
  input: unknown
  answers: SessionAnswer[]
  completionDigest?: string
  /** Unsaid where the record names someone else, or no one. */
  by?: AnsweredBy
  /** The client kept the choice taken, not the others it offered. */
  onlyTaken?: true
}
export type SessionRequest = { agent: NativeAgent; session: string; cwd?: string }
export type UserMessageProof = SessionRequest & {
  /** When the person sent it; for words in a dialog when it was asked, for they answer what stood then. */
  recordedAt: number
  prompt: string
  /** The question of the agent's own dialog these words were typed into. */
  dialog?: { callId: string; question: string }
}
export type Row = Record<string, unknown>
export type Call = {
  input: unknown
  result?: unknown
  recordedAt: number | null
  questions?: unknown
  by?: AnsweredBy
  onlyTaken?: true
}
export type NativeCall = Call & { id: string }

/** The agents whose picks are read from their own record, with no answer hook to name the call. */
export const RECORDED_PICKERS = new Set<NativeAgent>(["antigravity", "grok", "copilot"])
export const NO_ANSWER = { answers: {} }

export const asObject = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

export const safeSessionId = (id: string) => /^[A-Za-z0-9_.-]{1,128}$/.test(id)

export const parseStamp = (value: unknown): number | null => {
  const at =
    typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : Number.NaN
  return Number.isFinite(at) && at > 0 ? at : null
}

export const contentText = (value: unknown): string =>
  typeof value === "string"
    ? value
    : Array.isArray(value)
      ? value.map((p) => asObject(p)?.text ?? "").join("\n")
      : ""

export const parseJsonValue = (value: unknown): unknown => {
  if (typeof value !== "string") return value
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

export function completedCall(call: Call | null, result: unknown, at: unknown): Call | null {
  const ended = parseStamp(at)
  return call !== null && call.recordedAt !== null && ended !== null && ended >= call.recordedAt
    ? { ...call, result }
    : null
}

function canonicalOrder(value: unknown, state: { nodes: number }, depth = 0): unknown {
  if (++state.nodes > 4096 || depth > 16)
    throw new Error("Native picker input is too deeply nested")
  if (Array.isArray(value)) return value.map((part) => canonicalOrder(part, state, depth + 1))
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, part]) => [key, canonicalOrder(part, state, depth + 1)]),
    )
  return value
}

export function sessionInputDigest(input: unknown): string {
  const raw = JSON.stringify(input)
  if (!raw || Buffer.byteLength(raw) > 128 * 1024)
    throw new Error("Native picker input exceeds its bound")
  return createHash("sha256")
    .update(JSON.stringify(canonicalOrder(input, { nodes: 0 })))
    .digest("hex")
}

/** Claude completion hooks include `answers` (and optionally `annotations`) beside the original questions. */
export function pickerCallInput(agent: NativeAgent, input: unknown): unknown {
  if (agent !== "claude-code") return input
  const value = asObject(input)
  if (!value || !Array.isArray(value.questions) || !asObject(value.answers)) return input
  const keys = Object.keys(value)
  if (keys.length === 2) return { questions: value.questions }
  if (keys.length === 3 && asObject(value.annotations)) return { questions: value.questions }
  return input
}

export function emptySelection(input: unknown, result: unknown): boolean {
  const body = asObject(parseJsonValue(result))
  const answers = asObject(body?.answers)
  if (body === null || Object.keys(body).length !== 1) return false
  if (answers === null || Object.keys(answers).length !== 0) return false
  const questions = asObject(input)?.questions
  return (
    Array.isArray(questions) &&
    questions.length > 0 &&
    questions.every((q) => typeof asObject(q)?.question === "string")
  )
}
