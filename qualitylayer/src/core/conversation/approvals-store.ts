import { createHash, randomUUID } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import { isNativeAgent, type NativeAgent } from "../agents/ids.ts"
import { procStartChecked } from "../process-info.ts"
import { pidAlive } from "../self.ts"
import {
  type ApprovalWhere,
  approvalFolder,
  isApprovalObject,
  PENDING_MAX_MS,
  readApprovalJson,
  validApprovalId,
} from "./approvals-viewing.ts"
import { CONVERSATION_LIMITS, type PendingApproval, type ToolKind } from "./types.ts"

const MAX_PENDING = 8
/** Longer than any command a person reads through; past it a request is marked `cut`. */
export const APPROVAL_MAX_TARGET = 20_000
export const APPROVAL_MAX_NAME = 200
export const APPROVAL_MAX_CWD = 4_000

const TOOL_KINDS: ReadonlySet<string> = new Set<ToolKind>([
  "read",
  "write",
  "edit",
  "search",
  "list",
  "shell",
  "web",
  "subagent",
  "todo",
  "qualitylayer",
  "mcp",
  "other",
])

/** What the file for one request holds; the request itself is what the App sees. */
export type StoredApproval = {
  approval: PendingApproval
  at: number
  pid?: number
  start?: string
  call?: { id?: string; hash: string }
}

export type AddOptions = {
  pid?: number
  start?: string
  toolUseId?: string
  input?: unknown
}

export function newApprovalId(): string {
  return randomUUID().replaceAll("-", "")
}

/** A hash of a tool call's input, the same for the request and for the hooks that follow the call. */
export function callHash(input: unknown): string {
  let text = ""
  try {
    text = JSON.stringify(input ?? null) ?? ""
  } catch {
    text = ""
  }
  return createHash("sha256").update(text).digest("hex").slice(0, 16)
}

function validOptionalField(value: unknown, max: number): boolean {
  return value === undefined || (typeof value === "string" && value.length <= max)
}

function isValidApprovalPayload(a: Record<string, unknown>): boolean {
  const hasIdentity =
    validApprovalId(a.id) &&
    isNativeAgent(a.agent) &&
    typeof a.name === "string" &&
    a.name.length <= APPROVAL_MAX_NAME
  if (!hasIdentity) return false
  const hasTool = typeof a.tool === "string" && TOOL_KINDS.has(a.tool)
  const hasTime =
    typeof a.canAllowSession === "boolean" &&
    typeof a.createdAt === "string" &&
    !Number.isNaN(Date.parse(a.createdAt))
  const fits =
    validOptionalField(a.target, APPROVAL_MAX_TARGET + 100) &&
    validOptionalField(a.cwd, APPROVAL_MAX_CWD) &&
    validOptionalField(a.input, CONVERSATION_LIMITS.inputChars + 100)
  return hasTool && hasTime && fits
}

type Unanswered = NonNullable<PendingApproval["unanswered"]>
const UNANSWERED: ReadonlySet<unknown> = new Set<Unanswered>(["asks", "denied", "reviewer"])

/** The request of a record that was found valid. */
function requestOf(a: Record<string, unknown>): PendingApproval {
  return {
    id: a.id as string,
    agent: a.agent as NativeAgent,
    name: a.name as string,
    tool: a.tool as ToolKind,
    ...(typeof a.target === "string" ? { target: a.target } : {}),
    ...(typeof a.cwd === "string" ? { cwd: a.cwd } : {}),
    ...(typeof a.cut === "boolean" ? { cut: a.cut } : {}),
    ...(typeof a.input === "string" ? { input: a.input } : {}),
    ...(a.changeShown === true ? { changeShown: true as const } : {}),
    canAllowSession: a.canAllowSession as boolean,
    ...(UNANSWERED.has(a.unanswered) ? { unanswered: a.unanswered as Unanswered } : {}),
    ...(Array.isArray(a.remembers) ? { remembers: a.remembers.map(String) } : {}),
    createdAt: a.createdAt as string,
  }
}

export function readStoredApproval(value: unknown): StoredApproval | null {
  if (!isApprovalObject(value) || !isApprovalObject(value.approval)) return null
  if (typeof value.at !== "number" || !Number.isFinite(value.at)) return null
  const a = value.approval
  if (!isValidApprovalPayload(a)) return null
  const pid = value.pid
  const start = typeof value.start === "string" && value.start !== "" ? value.start : undefined
  const call =
    isApprovalObject(value.call) && typeof value.call.hash === "string" ? value.call : undefined
  return {
    approval: requestOf(a),
    at: value.at,
    ...(typeof pid === "number" && Number.isInteger(pid) && pid > 0 ? { pid } : {}),
    ...(start !== undefined && start.length <= 100 ? { start } : {}),
    ...(call
      ? {
          call: {
            hash: String(call.hash).slice(0, 64),
            ...(typeof call.id === "string" ? { id: call.id.slice(0, 200) } : {}),
          },
        }
      : {}),
  }
}

function hookAlive(stored: StoredApproval, exact: boolean): boolean {
  if (stored.pid === undefined) return true
  if (!pidAlive(stored.pid)) return false
  if (!exact || stored.start === undefined) return true
  const [now, error] = procStartChecked(stored.pid)
  return error !== null || now === null || now.trim() === stored.start.trim()
}

function isLiveStored(
  stored: StoredApproval | null,
  where: ApprovalWhere,
  name: string,
  now: number,
  exact: boolean,
): stored is StoredApproval {
  if (!stored || stored.approval.agent !== where.agent || `${stored.approval.id}.json` !== name)
    return false
  if (now - stored.at > PENDING_MAX_MS || stored.at > now + 1_000) return false
  return hookAlive(stored, exact)
}

async function sweepBeats(ctx: Ctx, w: ApprovalWhere, live: ReadonlySet<string>): Promise<void> {
  const dir = `${approvalFolder(ctx, w)}/beats`
  try {
    for (const name of (await ctx.fs.readdir(dir)).slice(0, MAX_PENDING * 4)) {
      if (name.includes(".tmp")) continue
      if (name.endsWith(".json") && live.has(name.slice(0, -5))) continue
      await ctx.fs.remove(`${dir}/${name}`).catch(() => {})
    }
  } catch {
    // No beats, or housekeeping only.
  }
}

export async function readPendingApprovals(
  ctx: Ctx,
  w: ApprovalWhere,
  exact = false,
): Promise<StoredApproval[]> {
  const dir = `${approvalFolder(ctx, w)}/pending`
  let names: string[]
  try {
    names = await ctx.fs.readdir(dir)
  } catch {
    await sweepBeats(ctx, w, new Set())
    return []
  }
  const now = ctx.clock.now()
  const out: StoredApproval[] = []
  for (const name of names.slice(0, MAX_PENDING * 4)) {
    const path = `${dir}/${name}`
    const stored = name.endsWith(".json")
      ? readStoredApproval(await readApprovalJson(ctx, path))
      : null
    if (!isLiveStored(stored, w, name, now, exact)) {
      if (!name.includes(".tmp")) await ctx.fs.remove(path).catch(() => {})
      continue
    }
    out.push(stored)
  }
  if (names.length <= MAX_PENDING * 4)
    await sweepBeats(ctx, w, new Set(out.map((stored) => stored.approval.id)))
  return out
}

export const APPROVAL_MAX_PENDING = MAX_PENDING
