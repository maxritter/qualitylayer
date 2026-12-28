import type { Ctx } from "../../ctx.ts"
import { isNativeAgent, type NativeAgent } from "../agents/ids.ts"
import type { RunRecord } from "../run/contracts.ts"
import { readRun } from "../run/registry.ts"
import {
  type AddOptions,
  APPROVAL_MAX_NAME,
  APPROVAL_MAX_PENDING,
  APPROVAL_MAX_TARGET,
  callHash,
  readPendingApprovals,
  readStoredApproval,
  type StoredApproval,
} from "./approvals-store.ts"
import {
  approvalFolder,
  beatFile,
  decisionFile,
  ensureApprovalDir,
  pendingFile,
  readApprovalJson,
  validApprovalId,
  validApprovalSession,
  writeApprovalJson,
} from "./approvals-viewing.ts"
import { bounded, CONVERSATION_LIMITS, type PendingApproval } from "./types.ts"

/** Whether the store keeps only a part of this request. */
export const tooLong = ({ cut, target = "" }: PendingApproval): boolean =>
  cut === true || target.length > APPROVAL_MAX_TARGET

/** Leave a request for the person. False when it could not be left (too many waiting, a bad id). */
export async function addPending(
  ctx: Ctx,
  request: PendingApproval & { session: string },
  options: AddOptions = {},
): Promise<boolean> {
  try {
    const { session, ...approval } = request
    const where = { agent: approval.agent, session }
    if (
      !validApprovalSession(session) ||
      !isNativeAgent(approval.agent) ||
      !validApprovalId(approval.id)
    )
      return false
    const stored: StoredApproval = {
      approval: {
        ...approval,
        name: approval.name.slice(0, APPROVAL_MAX_NAME),
        cut: tooLong(approval),
        ...(approval.target !== undefined
          ? { target: approval.target.slice(0, APPROVAL_MAX_TARGET) }
          : {}),
        ...(approval.input !== undefined
          ? { input: bounded(approval.input, CONVERSATION_LIMITS.inputChars) }
          : {}),
      },
      at: ctx.clock.now(),
      ...(options.pid !== undefined ? { pid: options.pid } : {}),
      ...(options.start !== undefined ? { start: options.start } : {}),
      call: {
        hash: callHash(options.input),
        ...(options.toolUseId ? { id: options.toolUseId.slice(0, 200) } : {}),
      },
    }
    if (readStoredApproval(stored) === null) return false
    if ((await readPendingApprovals(ctx, where)).length >= APPROVAL_MAX_PENDING) return false
    await ensureApprovalDir(ctx, `${approvalFolder(ctx, where)}/pending`)
    await writeApprovalJson(ctx, pendingFile(ctx, where, approval.id), stored)
    return true
  } catch {
    return false
  }
}

/** What waits for the person in a session, oldest first; this is the snapshot's `approvals`. */
export async function listPending(
  ctx: Ctx,
  agent: NativeAgent,
  session: string,
): Promise<PendingApproval[]> {
  try {
    if (!isNativeAgent(agent) || !validApprovalSession(session)) return []
    return (await readPendingApprovals(ctx, { agent, session }, true))
      .map((stored) => stored.approval)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .slice(0, APPROVAL_MAX_PENDING)
  } catch {
    return []
  }
}

/** The current run's live callback, shared by App presentation and CLI manager status. */
export async function pendingRunApproval(
  ctx: Ctx,
  run: RunRecord,
): Promise<PendingApproval | null> {
  const current = () => {
    const latest = readRun(ctx.home, run.id)
    return (
      latest?.generation === run.generation &&
      latest.nativeSession === run.nativeSession &&
      (latest.status === "running" || latest.status === "starting")
    )
  }
  if (
    !isNativeAgent(run.agent) ||
    !run.nativeSession ||
    (run.status !== "running" && run.status !== "starting") ||
    !current()
  )
    return null
  const pending = await listPending(ctx, run.agent, run.nativeSession)
  if (!current()) return null
  return (
    pending.find(
      (request) =>
        Date.parse(request.createdAt) >= Date.parse(run.generationStartedAt ?? run.startedAt),
    ) ?? null
  )
}

/** Whether a request still waits: the agent went on without it, or something cleared it, when it does not. */
export async function isPending(
  ctx: Ctx,
  agent: NativeAgent,
  session: string,
  id: string,
): Promise<boolean> {
  try {
    if (!isNativeAgent(agent) || !validApprovalSession(session) || !validApprovalId(id))
      return false
    return (await readPendingApprovals(ctx, { agent, session })).some(
      (entry) => entry.approval.id === id,
    )
  } catch {
    return false
  }
}

export async function beatPending(
  ctx: Ctx,
  agent: NativeAgent,
  session: string,
  id: string,
): Promise<boolean> {
  try {
    if (!isNativeAgent(agent) || !validApprovalSession(session) || !validApprovalId(id))
      return false
    const where = { agent, session }
    const request = pendingFile(ctx, where, id)
    if (readStoredApproval(await readApprovalJson(ctx, request)) === null) return false
    const path = beatFile(ctx, where, id)
    await ensureApprovalDir(ctx, `${approvalFolder(ctx, where)}/beats`)
    await writeApprovalJson(ctx, path, { at: ctx.clock.now() })
    if (!(await ctx.fs.exists(request))) {
      await ctx.fs.remove(path).catch(() => {})
      return false
    }
    return true
  } catch {
    return false
  }
}

/** Drop one request, its beat and its answer. */
export async function clearPending(
  ctx: Ctx,
  agent: NativeAgent,
  session: string,
  id: string,
): Promise<void> {
  try {
    if (!isNativeAgent(agent) || !validApprovalSession(session) || !validApprovalId(id)) return
    const where = { agent, session }
    await ctx.fs.remove(pendingFile(ctx, where, id))
    await ctx.fs.remove(beatFile(ctx, where, id))
    await ctx.fs.remove(decisionFile(ctx, where, id))
  } catch {
    // Already gone.
  }
}

/** Drop every request, beat and answer of a session (its turn or the session ended). */
export async function clearSession(ctx: Ctx, agent: NativeAgent, session: string): Promise<void> {
  try {
    if (!isNativeAgent(agent) || !validApprovalSession(session)) return
    const dir = approvalFolder(ctx, { agent, session })
    if (!(await ctx.fs.exists(dir))) return
    await ctx.fs.remove(`${dir}/pending`)
    await ctx.fs.remove(`${dir}/beats`)
    await ctx.fs.remove(`${dir}/decisions`)
  } catch {
    // Already gone.
  }
}

/** Drop the request of one tool call that went on, finished or failed, by its id or by its tool and input. */
export async function clearCall(
  ctx: Ctx,
  agent: NativeAgent,
  session: string,
  call: { toolUseId?: string; name?: string; input?: unknown },
): Promise<void> {
  try {
    if (!isNativeAgent(agent) || !validApprovalSession(session)) return
    if (!(await ctx.fs.exists(approvalFolder(ctx, { agent, session })))) return
    const where = { agent, session }
    const hash = callHash(call.input)
    for (const stored of await readPendingApprovals(ctx, where)) {
      const sameId =
        call.toolUseId !== undefined && stored.call?.id !== undefined
          ? stored.call.id === call.toolUseId
          : undefined
      const same = sameId ?? (stored.approval.name === call.name && stored.call?.hash === hash)
      if (same) await clearPending(ctx, agent, session, stored.approval.id)
    }
  } catch {
    // Already gone.
  }
}
