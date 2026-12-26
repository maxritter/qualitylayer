// `hook prompt` for `qualitylayer hook`.

import { isApproval, recordChatApproval } from "../../core/gate/gate.ts"
import { interruptedIn, realProbe } from "../../core/live/read.ts"
import { ownAgentProcess, ownTranscript, recordHook } from "../../core/live/record.ts"
import { resolveRepo } from "../../core/paths.ts"
import { productSessionGuidance } from "../../core/product/knowledge-prompt.ts"
import { promptLine } from "../../core/prompt-invocation.ts"
import { startDueSweep } from "../../core/retention.ts"
import { managedArtifactPrompt, recordRunHook } from "../../core/run/bind.ts"
import { startedByAgent } from "../../core/run/session-caller.ts"
import { recordTurnInterrupted, recordTurnPrompt } from "../../core/run/stop-guard.ts"
import { recordPrompt } from "../../core/task/prompts.ts"
import { viewingLine } from "../../core/viewing.ts"
import type { Ctx } from "../../ctx.ts"
import { sessionBlock } from "../../memory-session.ts"
import {
  adoptTerminalSession,
  hookTask,
  inDirectory,
  type Prompt,
  promptAgent,
  readPrompt,
} from "./hook-shared.ts"
import { printPendingWakes } from "./hook-wake.ts"

/**
 * A standalone or explicitly requested command can arrive as plain words after other text.
 * Silent without a command or the name, and it never fails the message.
 */
async function invokedInMessage(ctx: Ctx, payload: Prompt, prompt: string): Promise<void> {
  try {
    const cwd = typeof payload.cwd === "string" ? payload.cwd : ctx.env.cwd()
    const line = await promptLine(ctx, prompt, cwd, (marker) => promptAgent(ctx, payload, marker))
    if (line !== null) console.log(line)
  } catch {
    // A hook that fails would stop the person's message from reaching the agent.
  }
}

/**
 * The lessons a session starts with, printed on its first message: pinned ones and those that match
 * the message.
 */
async function lessonBlock(ctx: Ctx, payload: Prompt, prompt: string): Promise<void> {
  try {
    if (typeof payload.session_id !== "string") return
    const input = {
      cwd: typeof payload.cwd === "string" ? payload.cwd : ctx.env.cwd(),
      session: payload.session_id.trim(),
      message: prompt,
    }
    let block = await sessionBlock(ctx, { ...input, reason: "first" })
    // A session compacted since its last message that no earlier return point served.
    if (block.text === null) block = await sessionBlock(ctx, { ...input, reason: "compact" })
    if (block.text !== null) console.log(block.text)
  } catch {
    // Lessons are never worth a message that does not reach the agent.
  }
}

async function reportViewing(ctx: Ctx, payload: Prompt): Promise<void> {
  try {
    const at = inDirectory(ctx, payload.cwd)
    const task = await hookTask(at, payload)
    const line = task ? await viewingLine(at, task) : null
    if (line !== null) console.log(line)
  } catch {
    // Viewing context never holds the person's message.
  }
}

async function recordPromptMessage(
  ctx: Ctx,
  payload: Prompt,
  prompt: string,
  agent: number | null | undefined,
): Promise<boolean> {
  try {
    const at = inDirectory(ctx, payload.cwd)
    const verified = await recordPrompt(at, {
      session: typeof payload.session_id === "string" ? payload.session_id : "",
      prompt,
      agent: promptAgent(at, payload, prompt.trimStart().startsWith("$ql") ? "$ql" : "/ql"),
    })
    await recordHook(
      at,
      payload,
      "UserPromptSubmit",
      agent === undefined ? undefined : () => agent,
      true,
    )
    return verified
  } catch {
    // Keeping it is never worth a message that does not reach the agent.
    return false
  }
}

async function handleChatApproval(
  ctx: Ctx,
  payload: Prompt,
  session: string,
  prompt: string,
): Promise<void> {
  try {
    const at = inDirectory(ctx, payload.cwd)
    const told = startedByAgent(at) ? null : await recordChatApproval(at, { session, prompt })
    if (told !== null) console.log(told)
    else
      await recordPrompt(at, {
        session,
        prompt,
        agent: promptAgent(at, payload, "/ql"),
        pending: true,
      })
  } catch {
    // A hook that fails would stop the person's message from reaching the agent.
  }
}

export async function recordStopGuardPrompt(
  ctx: Ctx,
  payload: Record<string, unknown>,
  session: unknown,
  cwd: unknown,
  prompt: string,
): Promise<void> {
  if (typeof session !== "string" || session === "") return
  const atPrompt = inDirectory(ctx, cwd)
  const boundTask = await hookTask(atPrompt, payload).catch(() => null)
  if (!boundTask) return
  // Esc runs no Stop hook in Claude Code; the session's record says it.
  const transcript = ownTranscript(ctx, payload.transcript_path)
  if (transcript && interruptedIn(realProbe.tail(transcript, 8192)))
    await recordTurnInterrupted(atPrompt, boundTask, session).catch(() => {})
  await recordTurnPrompt(atPrompt, boundTask, session, prompt).catch(() => {})
}

/** The agent process above this hook, looked for while git answers for the repository. */
function agentWhileRepoResolves(ctx: Ctx, cwd: unknown): number | null | undefined {
  try {
    void resolveRepo(inDirectory(ctx, cwd)).catch(() => null)
    return ownAgentProcess()
  } catch {
    // The steps after it look again, and fail or not as they always did.
    return undefined
  }
}

/** hook prompt: what the person's message records, and the context it adds for the agent. */
export async function promptHook(ctx: Ctx, args: string[]): Promise<void> {
  const payload = await readPrompt(args[1])
  await adoptTerminalSession(ctx, payload)
  // Antigravity fires PreInvocation before every model call; only invocation 0 is a new prompt.
  const midTurn = typeof payload.invocation_num === "number" && payload.invocation_num > 0
  const runEvent = midTurn
    ? null
    : await recordRunHook(ctx, payload, "UserPromptSubmit").catch(() => null)
  const artifactContext = await managedArtifactPrompt(ctx, runEvent).catch(() => null)
  if (artifactContext) console.log(artifactContext)
  const { session_id: session, cwd } = payload
  const prompt = [payload.prompt, payload.last_user_input].find((text) => typeof text === "string")
  if (typeof prompt !== "string") return
  if (!midTurn) await recordStopGuardPrompt(ctx, payload, session, cwd, prompt)
  // Every step below needs the repository, which git answers in two processes. They are started now
  // and the agent above this hook is looked for while they run.
  const agent = agentWhileRepoResolves(ctx, cwd)
  if (midTurn) {
    await recordHook(
      inDirectory(ctx, cwd),
      { ...payload, hook_event_name: "PreInvocation" },
      "PreInvocation",
      agent === undefined ? undefined : () => agent,
      true,
    ).catch(() => {})
    return
  }
  // The person's last message, kept locally per session: the agent may act on their own words.
  const verified = await recordPromptMessage(ctx, payload, prompt, agent)
  // Once a day a prompt starts the retention sweep, detached.
  await startDueSweep(ctx).catch(() => {})
  const [product] = await Promise.all([
    productSessionGuidance(ctx, {
      cwd: typeof cwd === "string" ? cwd : ctx.env.cwd(),
      session: typeof session === "string" ? session : undefined,
      query: prompt,
    }),
    lessonBlock(ctx, payload, prompt),
  ])
  if (product) console.log(product)
  if (!isApproval(prompt) || typeof session !== "string") {
    await invokedInMessage(ctx, payload, prompt)
  } else if (verified) {
    await handleChatApproval(ctx, payload, session, prompt)
  }
  await reportViewing(ctx, payload)
  await printPendingWakes(ctx, payload, session)
}
