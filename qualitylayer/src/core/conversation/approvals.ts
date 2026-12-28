// Answering an agent's permission request from the Conversation view. The agent's PermissionRequest hook
// (`qualitylayer hook approve`) asks here: while the person looks at that session, it leaves a pending
// request, waits for the App's answer and prints it; otherwise it prints nothing and the agent's own
// dialog asks, as before.
//
// Nothing here throws into a hook: a file that is missing, torn or not ours reads as "nothing".

import type { Ctx } from "../../ctx.ts"
import { isNativeAgent, type NativeAgent } from "../agents/ids.ts"
import {
  addPending,
  beatPending,
  clearCall,
  clearPending,
  clearSession,
  isPending,
  listPending,
  pendingRunApproval,
} from "./approvals-lifecycle.ts"
import { toolKindAndTarget } from "./approvals-shown.ts"
import { callHash, newApprovalId, readPendingApprovals } from "./approvals-store.ts"
import { allowSuggestions, approvalRequest, hookOutput } from "./approvals-tools.ts"
import {
  type ApprovalWhere,
  approvalFolder,
  CUT_WAIT_MS,
  decisionFile,
  ensureApprovalDir,
  HOOK_BEAT_MS,
  isApprovalObject,
  isOpen,
  isViewed,
  markViewing,
  PENDING_MAX_MS,
  pendingFile,
  readApprovalJson,
  readViewing,
  stopAllViewing,
  stopViewing,
  VIEW_CONFIRM_MS,
  VIEW_LEASE_MS,
  VIEW_MAX_MS,
  validApprovalId,
  validApprovalSession,
  WAIT_MAX_MS,
} from "./approvals-viewing.ts"
import {
  type ApprovalAnswer,
  type ApprovalDecision,
  approvalCut,
  asksInTerminal,
  type PendingApproval,
  rememberedRules,
  tooLongWords,
} from "./types.ts"

export {
  addPending,
  allowSuggestions,
  approvalRequest,
  beatPending,
  CUT_WAIT_MS,
  callHash,
  clearCall,
  clearPending,
  clearSession,
  HOOK_BEAT_MS,
  hookOutput,
  isOpen,
  isPending,
  isViewed,
  listPending,
  markViewing,
  newApprovalId,
  PENDING_MAX_MS,
  pendingRunApproval,
  readViewing,
  stopAllViewing,
  stopViewing,
  toolKindAndTarget,
  VIEW_CONFIRM_MS,
  VIEW_LEASE_MS,
  VIEW_MAX_MS,
  WAIT_MAX_MS,
}

type StoredDecision = ApprovalDecision & { at: number }

function readDecision(value: unknown, approval: PendingApproval): ApprovalDecision | null {
  if (!isApprovalObject(value) || (value.behavior !== "allow" && value.behavior !== "deny"))
    return null
  const message =
    typeof value.message === "string" && value.message.trim() !== ""
      ? value.message.trim().slice(0, 2_000)
      : undefined
  if (value.behavior === "deny") return { behavior: "deny", ...(message ? { message } : {}) }
  // Nobody allows what the App could not show them whole.
  if (approvalCut(approval)) return null
  return {
    behavior: "allow",
    scope: value.scope === "session" && rememberedRules(approval) ? "session" : "once",
  }
}

async function writeExclusiveDecision(
  ctx: Ctx,
  where: ApprovalWhere,
  id: string,
  clean: ApprovalDecision,
): Promise<boolean> {
  await ensureApprovalDir(ctx, `${approvalFolder(ctx, where)}/decisions`)
  const row: StoredDecision = { ...clean, at: ctx.clock.now() }
  const path = decisionFile(ctx, where, id)
  try {
    await ctx.fs.writeFile(path, `${JSON.stringify(row)}\n`, { mode: 0o600, exclusive: true })
  } catch (cause) {
    if (!/EEXIST/.test(`${(cause as { code?: string }).code ?? ""} ${String(cause)}`))
      await ctx.fs.remove(path).catch(() => {})
    return false
  }
  if (!(await ctx.fs.exists(pendingFile(ctx, where, id)))) {
    await ctx.fs.remove(path).catch(() => {})
    return false
  }
  return true
}

/**
 * Write the person's answer for a waiting request. False for an id nothing waits on or one already
 * answered. The file is created exclusively, so of two answers at once exactly one wins. The answer
 * `terminal` drops the request instead: its hook ends without an answer, and the agent's own dialog asks.
 * Where that is not sure the request stays (approvals-reviewer.ts).
 */
export async function decide(
  ctx: Ctx,
  agent: NativeAgent,
  session: string,
  id: string,
  decision: ApprovalAnswer,
): Promise<boolean> {
  try {
    if (!isNativeAgent(agent) || !validApprovalSession(session) || !validApprovalId(id))
      return false
    const where = { agent, session }
    const stored = (await readPendingApprovals(ctx, where, true)).find(
      (entry) => entry.approval.id === id,
    )
    if (stored && decision.behavior === "terminal") {
      if (!asksInTerminal(stored.approval)) return false
      await clearPending(ctx, agent, session, id)
      return !(await isPending(ctx, agent, session, id))
    }
    const clean = stored ? readDecision(decision, stored.approval) : null
    return clean ? await writeExclusiveDecision(ctx, where, id, clean) : false
  } catch {
    return false
  }
}

/** Why {@link decide} did not take an answer: what was cut still waits for another one. */
export async function notTaken(
  ctx: Ctx,
  agent: NativeAgent,
  session: string,
  id: string,
): Promise<string> {
  const asked = (await listPending(ctx, agent, session)).find((request) => request.id === id)
  if (asked === undefined) return "This request was already answered or is no longer waiting"
  return approvalCut(asked) ? tooLongWords(asked) : "This session would not ask you in the terminal"
}

/** The answer for a request, once: it is removed as it is read. Null while there is none. */
export async function takeDecision(
  ctx: Ctx,
  agent: NativeAgent,
  session: string,
  id: string,
): Promise<ApprovalDecision | null> {
  try {
    if (!isNativeAgent(agent) || !validApprovalSession(session) || !validApprovalId(id)) return null
    const where = { agent, session }
    const path = decisionFile(ctx, where, id)
    const row = await readApprovalJson(ctx, path)
    if (row === null) return null
    await ctx.fs.remove(path)
    const stored = (await readPendingApprovals(ctx, where)).find(
      (entry) => entry.approval.id === id,
    )
    return stored === undefined ? null : readDecision(row, stored.approval)
  } catch {
    return null
  }
}
