// `hook ask`, `hook approve`, `hook own-command`, and build-picker refusal for `qualitylayer hook`.

import { realpathSync } from "node:fs"
import { isNativeAgent } from "../../core/agents/ids.ts"
import { approvalRequest, hookOutput } from "../../core/conversation/approvals.ts"
import { unansweredOf } from "../../core/conversation/approvals-reviewer.ts"
import { awaitApproval } from "../../core/conversation/approvals-wait.ts"
import { awaitPicker } from "../../core/conversation/pickers.ts"
import { agentEntry } from "../../core/install/where.ts"
import { toolRefusal } from "../../core/live/hook-payload.ts"
import { ownCommand } from "../../core/live/own-command.ts"
import { needQuestionText, readNeeds } from "../../core/need/need.ts"
import { buildRouteOpen } from "../../core/next/implement.ts"
import { windows } from "../../core/platform.ts"
import { autonomousNow } from "../../core/review/in-review.ts"
import { recordRunHook } from "../../core/run/bind.ts"
import { openQuestion, type Question } from "../../core/task/question.ts"
import { readBatch } from "../../core/task/question-batch.ts"
import { askedInAgent } from "../../core/task/sides.ts"
import type { Task } from "../../core/task/store.ts"
import type { Ctx } from "../../ctx.ts"
import {
  hookTask,
  inDirectory,
  PICKERS,
  type Prompt,
  promptAgent,
  readHookPayload,
  readPrompt,
} from "./hook-shared.ts"
import { makeHeldCall } from "./stop-shown.ts"

/** Why an agent's own question tool is refused while the build runs. */
export const ASK_DENIED =
  "The build runs unattended: decide yourself and say why in the agents' file. What can wait is a `qualitylayer need`; the person sees it in their review at Verify. Only when nothing but the person can do it (a push, a deploy, their account) and it cannot wait for their review, send one `qualitylayer question ask` and do not wait for the answer: go on with everything that does not depend on it and take the answer when it comes."

/**
 * The agents' own question tools that reach the build's guard through `hook live`, which runs before
 * every tool call: Codex's, Grok's, Copilot's and Antigravity's. Claude Code, Pi and OpenCode hand
 * theirs to `hook ask`; Cursor's hook payloads name no question tool.
 */
export const LIVE_ASKING_TOOLS = new Set([
  "request_user_input",
  "ask_user_question",
  "ask_user",
  "ask_question",
])

/** Exit codes of a hook ended by a signal: the request must not stay behind in the App. */
const SIGNALS = ["SIGTERM", "SIGINT", "SIGHUP"] as const

async function runApproveHook(ctx: Ctx, args: string[]): Promise<void> {
  let clear: (() => Promise<void>) | undefined
  const leave = () => {
    void (clear?.() ?? Promise.resolve()).finally(() => process.exit(143))
  }
  try {
    const payload = await readPrompt()
    const flag = args.indexOf("--agent")
    const named = flag >= 0 ? args[flag + 1] : undefined
    const agent = isNativeAgent(named) ? named : promptAgent(ctx, payload, "/ql")
    const request = approvalRequest(agent, payload)
    if (request === null) return
    request.approval.unanswered = await unansweredOf(ctx, agent, payload)
    for (const signal of SIGNALS) process.once(signal, leave)
    const decision = await awaitApproval(ctx, request, {
      onPending: (drop) => {
        clear = drop
      },
    })
    if (decision !== null)
      console.log(
        JSON.stringify(agent === "opencode" ? decision : hookOutput(decision, request.suggestions)),
      )
  } catch {
    // The agent asks in its own window whatever this finds.
  } finally {
    for (const signal of SIGNALS) process.off(signal, leave)
  }
}

/**
 * hook approve: the PermissionRequest hook of Claude Code and Codex, and the call OpenCode's plugin
 * makes for its permission events (`--agent opencode`).
 */
export async function approveHook(ctx: Ctx, args: string[]): Promise<number> {
  await runApproveHook(ctx, args)
  return 0
}

function needMatchesQuestion(
  need: Awaited<ReturnType<typeof readNeeds>>[number],
  question: Question,
): boolean {
  if (need.state !== "open" || !question.id.startsWith(`need-${need.for}-`)) return false
  return (
    question.question === needQuestionText(need) &&
    question.asked >= Math.max(need.opened, need.reopened?.at ?? 0)
  )
}

/**
 * Whether a question QualityLayer itself handed to this chat's picker waits (`question ask` with the
 * answers given in the agent's chat).
 */
async function askedHere(at: Ctx, task: Task, session: unknown): Promise<boolean> {
  const mine = (asked: string | null | undefined) => asked == null || asked === session
  const q = await openQuestion(at, task)
  if (q && askedInAgent(task, [q]) && mine(q.session)) {
    if (!q.id.startsWith("need-")) return true
    if ((await readNeeds(at, task)).some((need) => needMatchesQuestion(need, q))) return true
  }
  const batch = await readBatch(at, task)
  if (batch && batch.questions.length > 0 && askedInAgent(task, batch.questions)) {
    if (mine(batch.session)) return true
  }
  // The approval's own reply asked how to build: it stands until a build starts.
  return buildRouteOpen(at, task)
}

/**
 * Whether the build refuses this call of the agent's own question tool: while the agents have the
 * task (Implement, and Verify until it turns to the person) every call is refused, but not while a
 * question QualityLayer handed to this chat waits. The agent asks that one in the person's language,
 * so its words are never compared.
 */
export const buildRefuses = async (at: Ctx, task: Task, payload: Prompt): Promise<boolean> =>
  (await autonomousNow(at, task)) && !(await askedHere(at, task, payload.session_id))

async function runAskHook(ctx: Ctx): Promise<void> {
  try {
    const payload = await readPrompt()
    await recordRunHook(ctx, payload, "PreToolUse")
    if (
      payload.tool_name !== undefined &&
      (typeof payload.tool_name !== "string" || !PICKERS.has(payload.tool_name))
    )
      return
    const at = inDirectory(ctx, payload.cwd)
    const task = await hookTask(at, payload)
    if (task === null || !(await autonomousNow(at, task))) {
      if (task !== null) await makeHeldCall(at, task).catch(() => {})
      if (payload.tool_name === "AskUserQuestion") {
        const answer = await awaitPicker(at, payload)
        if (answer) console.log(JSON.stringify(answer))
      }
      return
    }
    if (await buildRefuses(at, task, payload))
      console.log(JSON.stringify(toolRefusal("claude-code", ASK_DENIED, null)))
  } catch {
    // A hook that fails must not stand in the agent's way.
  }
}

/**
 * hook ask: the PreToolUse hook for Claude Code's own picker (AskUserQuestion), which Pi's and
 * OpenCode's plugins call for theirs.
 */
export async function askHook(ctx: Ctx): Promise<number> {
  await runAskHook(ctx)
  return 0
}

async function runOwnCommandHook(ctx: Ctx, argument?: string): Promise<void> {
  try {
    const payload = (await readHookPayload(argument)) as Record<string, unknown> | null
    const input = (payload?.tool_input ?? payload?.toolInput) as { command?: unknown } | undefined
    const tool = String(payload?.tool_name ?? payload?.toolName ?? "")
    const cwd = typeof payload?.cwd === "string" ? realpathSync(payload.cwd) : ctx.env.cwd()
    const command = !windows && ["bash", "shell"].includes(tool) ? input?.command : undefined
    if (typeof command !== "string") return
    // The skills name the installed launcher; the commands QualityLayer prints name the CLI that
    // runs (an App's bundled one), which is this process.
    const binaries = [agentEntry(ctx), process.execPath]
    if (binaries.some((binary) => ownCommand(command, binary, cwd)))
      console.log(JSON.stringify({ behavior: "allow" }))
  } catch {
    // No answer: the person is asked.
  }
}

/**
 * hook own-command: Copilot's permission request for a shell command. A command that only runs
 * QualityLayer from its install folder (see `ownCommand`) is allowed; any other gets no answer, so
 * Copilot asks the person as it would without the hook.
 */
export async function ownCommandHook(ctx: Ctx, argument?: string): Promise<number> {
  await runOwnCommandHook(ctx, argument)
  return 0
}
