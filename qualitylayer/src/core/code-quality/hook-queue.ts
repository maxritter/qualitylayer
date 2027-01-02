// Queue persistence, session identity, and path normalization for code-quality hooks.

import { createHash } from "node:crypto"
import { isAbsolute, relative, resolve, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { detectAgent } from "../agents/detect.ts"
import { QUALITY_HOOK_PENDING_MAX } from "../home-caps.ts"

export type Payload = Record<string, unknown>
/** `task`: it was edited for a task, whose Verify checks the whole change. */
export type Pending = { path: string; version: number; attempted?: number; task?: true }
export type Queue = {
  sequence: number
  pending: Pending[]
  /** The findings the agent was already asked to fix, by fingerprint: each is asked once. */
  asked: string[]
  /** Code-health continuations in a row; a turn end that asks nothing resets it. */
  streak: number
}

/** The fingerprints a session remembers. */
const ASKED_KEPT = 50

const MAX_PATH = 2048
const QUEUE_BYTES = 1024 * 1024
export const HOOK_LOCK = { waitMs: 100, staleMs: 10_000 }

export const digest = (text: string): string => createHash("sha256").update(text).digest("hex")

export const asObject = (value: unknown): Payload | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Payload) : null

function detectPayloadAgent(ctx: Ctx, payload: Payload): string {
  const known = detectAgent(ctx.env, () => null)
  if (known !== "unknown") return known
  if (typeof payload.turn_id === "string") return "codex"
  return typeof payload.permission_mode === "string" ? "claude-code" : "unknown"
}

export function hookIdentity(ctx: Ctx, payload: Payload): string | null {
  if (ctx.env.get("QUALITYLAYER_REVIEW_READ_ONLY") === "1") return null
  const session = payload.session_id
  if (typeof session !== "string" || !session.trim() || session.length > 256) return null
  const agent = detectPayloadAgent(ctx, payload)
  if (agent === "unknown") return null
  const child = typeof payload.agent_id === "string" ? payload.agent_id.slice(0, 256) : ""
  return digest(`${agent}\0${session}\0${child}`)
}

function hasControlChar(text: string): boolean {
  return [...text].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
}

function isInsideRoot(local: string): boolean {
  if (!local || Buffer.byteLength(local) > MAX_PATH) return false
  return local !== ".." && !local.startsWith(`..${sep}`) && !isAbsolute(local)
}

export function cleanHookPath(root: string, cwd: string, path: string): string | null {
  if (!path || Buffer.byteLength(path) > MAX_PATH || hasControlChar(path)) return null
  const local = relative(root, resolve(cwd, path))
  return isInsideRoot(local) ? local.split(sep).join("/") : null
}

function emptyQueue(): Queue {
  return { sequence: 0, pending: [], asked: [], streak: 0 }
}

function parsePendingEntry(item: unknown): Pending[] {
  const entry = asObject(item)
  const valid =
    entry !== null &&
    typeof entry.path === "string" &&
    Buffer.byteLength(entry.path) <= MAX_PATH &&
    Number.isSafeInteger(entry.version)
  if (!valid) return []
  const version = entry.version as number
  return [
    {
      path: entry.path as string,
      version,
      ...(entry.attempted === version ? { attempted: version } : {}),
      ...(entry.task === true ? { task: true as const } : {}),
    },
  ]
}

function parseQueueRow(row: Payload): Queue {
  const pending = (row.pending as unknown[])
    .flatMap(parsePendingEntry)
    .slice(0, QUALITY_HOOK_PENDING_MAX)
  // Older queues kept a note for the person's next prompt; it is dropped, never delivered.
  const asked = Array.isArray(row.asked)
    ? row.asked.filter((item): item is string => typeof item === "string" && item.length <= 64)
    : []
  return {
    sequence: Number.isSafeInteger(row.sequence) ? (row.sequence as number) : 0,
    pending,
    asked: asked.slice(-ASKED_KEPT),
    streak: Number.isSafeInteger(row.streak) ? Math.max(0, row.streak as number) : 0,
  }
}

/** Records that the agent was asked about these findings; false when it already was. */
export function askOnce(queue: Queue, fingerprint: string): boolean {
  if (queue.asked.includes(fingerprint)) return false
  queue.asked = [...queue.asked, fingerprint].slice(-ASKED_KEPT)
  return true
}

export async function readQueue(ctx: Ctx, file: string): Promise<Queue> {
  try {
    if (((await ctx.fs.stat?.(file))?.size ?? 0) > QUEUE_BYTES) return emptyQueue()
    const text = await ctx.fs.readFile(file)
    const row = Buffer.byteLength(text) <= QUEUE_BYTES ? asObject(JSON.parse(text)) : null
    return row && Array.isArray(row.pending) ? parseQueueRow(row) : emptyQueue()
  } catch {
    return emptyQueue()
  }
}

export const writeQueue = (ctx: Ctx, file: string, queue: Queue) =>
  ctx.fs.atomicWrite(file, `${JSON.stringify({ schema: 3, ...queue })}\n`)
