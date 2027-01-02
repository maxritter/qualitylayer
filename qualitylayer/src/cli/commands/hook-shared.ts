// Shared payload, task resolution, session adoption, and approval cleanup for `qualitylayer hook`.

import { readFileSync, realpathSync } from "node:fs"
import { detectAgent, sessionIdentity, sessionVariables } from "../../core/agents/detect.ts"
import { clearCall, clearSession } from "../../core/conversation/approvals.ts"
import { isApproval, recordChatApproval } from "../../core/gate/gate.ts"
import { hasHookFile } from "../../core/install/agent-hooks.ts"
import { normalizeHookPayload } from "../../core/live/hook-payload.ts"
import { resolveRepo } from "../../core/paths.ts"
import type { PromptAgent } from "../../core/prompt-invocation.ts"
import { isArchived } from "../../core/task/archive.ts"
import { adoptPaneBinding, boundSlug, keyOf, sessionKey } from "../../core/task/binding.ts"
import { observedTarget } from "../../core/task/bound-target.ts"
import { recordPrompt, verifyPendingPrompt } from "../../core/task/prompts.ts"
import { type SessionAnswer, sessionAnswers } from "../../core/task/session-proof.ts"
import { isTerminal, loadTask, type Task } from "../../core/task/store.ts"
import type { Ctx } from "../../ctx.ts"
import { sessionBlock } from "../../memory-session.ts"

export type Prompt = {
  session_id?: unknown
  agent_pid?: unknown
  cwd?: unknown
  prompt?: unknown
  last_user_input?: unknown
  invocation_num?: unknown
  tool_name?: unknown
  tool_use_id?: unknown
  tool_input?: unknown
  tool_response?: unknown
  is_error?: unknown
  hook_event_name?: unknown
  turn_id?: unknown
  permission_mode?: unknown
  prompt_id?: unknown
  stop_hook_active?: unknown
  transcript_path?: unknown
  reason?: unknown
  notification_type?: unknown
  source?: unknown
  trigger?: unknown
}

export const contextOutput = (hookEventName: string, additionalContext: string) => ({
  hookSpecificOutput: { hookEventName, additionalContext },
})

/**
 * The running hook's payload as Claude Code's (`event` is what the hook command named for an agent
 * whose payload has no event name), or null for a hook that starts or ends no turn.
 */
export async function readHookPayload(event?: string): Promise<Prompt | null> {
  try {
    const raw = process.stdin.isTTY ? "" : readFileSync(0, "utf8").trim()
    return normalizeHookPayload(
      raw === "" ? {} : (JSON.parse(raw) as unknown),
      event,
    ) as Prompt | null
  } catch {
    return {}
  }
}

export async function readPrompt(event?: string): Promise<Prompt> {
  return (await readHookPayload(event)) ?? {}
}

/** The directory as the agent names it may sit behind a symlink; a process's own is always the real one. */
export function inDirectory(ctx: Ctx, cwd: unknown): Ctx {
  const where = typeof cwd === "string" ? realpathSync(cwd) : ctx.env.cwd()
  return {
    ...ctx,
    env: {
      get: (name) => (name === "QUALITYLAYER_TASK" ? undefined : ctx.env.get(name)),
      cwd: () => where,
    },
  }
}

async function activeHookTask(
  ctx: Ctx,
  repo: { id: string; root: string },
  slug: string,
): Promise<Task | null> {
  const task = await loadTask(ctx, repo, slug)
  return task === null || isTerminal(task.stage) || (await isArchived(ctx, task)) ? null : task
}

/** Hooks observe the payload's already joined session; they never select a repository task. */
export async function hookTask(ctx: Ctx, payload: Prompt): Promise<Task | null> {
  const session = typeof payload.session_id === "string" ? payload.session_id.trim() : ""
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(session)) return null
  const target = await observedTarget(ctx, keyOf(session))
  if (target.kind === "blocked") return null
  if (target.kind === "bound") return activeHookTask(ctx, target.repo, target.slug)
  const repo = await resolveRepo(ctx)
  const slug = repo.ok ? boundSlug(ctx, repo.data.id, keyOf(session)) : null
  return repo.ok && slug !== null ? activeHookTask(ctx, repo.data, slug) : null
}

/** Only these native question tools can supply a picker answer. */
export const PICKERS = new Set(["AskUserQuestion", "request_user_input", "question", "ql_ask"])

/** Payload claims retain every selection; the native transcript must still prove them. */
export function pickedAnswers(payload: Prompt): SessionAnswer[] {
  if (typeof payload.tool_name !== "string" || !PICKERS.has(payload.tool_name)) return []
  return sessionAnswers(payload.tool_input, payload.tool_response)
}

/** The agent that sent the payload: Codex's carries a turn id, Claude Code's a permission mode; else the environment says. */
export function promptAgent(ctx: Ctx, payload: Prompt, marker: string): PromptAgent {
  const native = detectAgent(ctx.env)
  if (native === "pi" || native === "opencode" || hasHookFile(native)) return native
  if (typeof payload.turn_id === "string") return "codex"
  if (typeof payload.permission_mode === "string" || typeof payload.prompt_id === "string")
    return "claude-code"
  if (native === "codex" || native === "claude-code") return native
  return marker === "$ql" ? "codex" : "claude-code"
}

/**
 * An answer given in the agent's own window, or a call that went on, removes its card from the
 * Conversation view: one tool call for a finished or failed call, the whole session when its turn
 * or the session ended. Quiet and cheap when no view ever looked at the session.
 */
export async function releaseApprovals(
  ctx: Ctx,
  payload: Prompt,
  scope: "call" | "session",
): Promise<void> {
  try {
    if (typeof payload.session_id !== "string") return
    const agent = promptAgent(ctx, payload, "/ql")
    if (scope === "session") await clearSession(ctx, agent, payload.session_id)
    else
      await clearCall(ctx, agent, payload.session_id, {
        ...(typeof payload.tool_use_id === "string" ? { toolUseId: payload.tool_use_id } : {}),
        ...(typeof payload.tool_name === "string" ? { name: payload.tool_name } : {}),
        input: payload.tool_input,
      })
  } catch {
    // Housekeeping never stops a tool call.
  }
}

/**
 * An agent that hides its session id from its commands (Copilot started in a terminal) bound its
 * task under the terminal pane; the hook, in that pane, binds the payload's session to it too.
 */
export async function adoptTerminalSession(ctx: Ctx, payload: Prompt): Promise<void> {
  try {
    if (sessionIdentity(ctx.env) !== null) return
    const session = typeof payload.session_id === "string" ? payload.session_id.trim() : ""
    if (!/^[A-Za-z0-9_.-]{1,128}$/.test(session)) return
    const at = inDirectory(ctx, payload.cwd)
    const pane = sessionKey(at.env)
    const target = pane !== null ? await observedTarget(at, pane) : null
    if (target?.kind === "blocked") return
    const repo =
      target?.kind === "bound" ? { ok: true as const, data: target.repo } : await resolveRepo(at)
    if (repo.ok) await adoptPaneBinding(at, repo.data.id, session)
  } catch {
    // The hook goes on with whatever binding the session has.
  }
}

export async function settlePendingPrompt(ctx: Ctx, payload: Prompt): Promise<string | null> {
  if (typeof payload.session_id !== "string") return null
  const prompt = await verifyPendingPrompt(ctx, payload.session_id)
  if (prompt === null) return null
  const approval = isApproval(prompt)
  const result = approval
    ? await recordChatApproval(ctx, { session: payload.session_id, prompt })
    : null
  if (result !== null || !approval)
    await recordPrompt(ctx, {
      session: payload.session_id,
      prompt,
      agent: promptAgent(ctx, payload, "/ql"),
    })
  return result
}

/** The block a marked session gets back, or null: nothing marked, nothing to send or a slow lookup. */
export async function compactedBlock(ctx: Ctx, payload: Prompt): Promise<string | null> {
  try {
    if (typeof payload.session_id !== "string") return null
    const block = await sessionBlock(ctx, {
      cwd: typeof payload.cwd === "string" ? payload.cwd : ctx.env.cwd(),
      session: payload.session_id.trim(),
      reason: "compact",
    })
    return block.text
  } catch {
    return null
  }
}

/**
 * The hook acting for the session it speaks of: Codex names it to its commands by a variable, and to its hooks
 * in the payload alone. Null where the variables name another session than the payload, such as a helper's.
 */
export function asHookSession(ctx: Ctx, payload: Prompt): Ctx | null {
  const session = payload.session_id
  if (typeof session !== "string") return null
  const own = sessionKey(ctx.env)
  if (own !== null) return own === keyOf(session) ? ctx : null
  const agent = promptAgent(ctx, payload, "")
  const named: Record<string, string> = {
    QUALITYLAYER_AGENT: agent,
    [sessionVariables(agent)[0] ?? ""]: session,
  }
  return { ...ctx, env: { ...ctx.env, get: (key) => named[key] ?? ctx.env.get(key) } }
}
