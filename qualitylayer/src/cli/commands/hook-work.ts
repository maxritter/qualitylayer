// `hook activity`, `hook picker`, and `recordOwnWork` for `qualitylayer hook`.

import { dirname, isAbsolute, relative, resolve } from "node:path"
import { detectAgent } from "../../core/agents/detect.ts"
import { recordQualityEdit } from "../../core/code-quality/hook.ts"
import { buildStarted, noteBuilder } from "../../core/done/build.ts"
import { approvedCheckouts, placeByEdit } from "../../core/git/implement-repository.ts"
import {
  editedPaths,
  noteToolHook,
  recordEdits,
  recordShellEdits,
  settleCommits,
  shellCommits,
  shellPatchedPaths,
} from "../../core/git/session-edits.ts"
import { captureWorkingEdit } from "../../core/git/working-capture.ts"
import { toolContext } from "../../core/live/hook-payload.ts"
import { recordHook } from "../../core/live/record.ts"
import { ownValue } from "../../core/own-value.ts"
import { recordRunHook } from "../../core/run/bind.ts"
import { keyOf, sessionKey } from "../../core/task/binding.ts"
import {
  applyPickerProof,
  observePickerCompletion,
  pickerAgent,
  pickerPending,
} from "../../core/task/picker-completion.ts"
import { readSessionProof } from "../../core/task/session-proof.ts"
import { inAgent } from "../../core/task/sides.ts"
import { keepAlive, type Task } from "../../core/task/store.ts"
import { noteOwnChange } from "../../core/verification.ts"
import type { Ctx } from "../../ctx.ts"
import { activityRepository } from "./hook-repo.ts"
import {
  compactedBlock,
  contextOutput,
  hookTask,
  inDirectory,
  type Prompt,
  pickedAnswers,
  readPrompt,
  releaseApprovals,
  settlePendingPrompt,
} from "./hook-shared.ts"

const PICKER_AGENT_BY_TOOL: Record<string, "claude-code" | "codex" | "pi" | "opencode"> = {
  AskUserQuestion: "claude-code",
  request_user_input: "codex",
  ql_ask: "pi",
}

const outsideOf = (root: string, cwd: string, path: string) => {
  const inside = relative(root, isAbsolute(path) ? path : resolve(cwd, path))
  return inside.startsWith("..") || isAbsolute(inside)
}

/**
 * Edits outside the task's checkout are kept for each second checkout the approved Plan names, so
 * Files and Review show them. The Plan is read only when some path lies outside the primary root.
 */
async function recordApprovedCheckoutWork(
  at: Ctx,
  task: Task,
  work: { key: string; cwd: string; edited: string[]; patched: string[] },
): Promise<void> {
  const { key, cwd, edited, patched } = work
  const outside = [...edited, ...patched].filter((path) => outsideOf(task.repoRoot, cwd, path))
  if (outside.length === 0) return
  for (const folder of new Set(outside.map((path) => dirname(resolve(cwd, path)))))
    await placeByEdit(at, task, folder)
  for (const checkout of await approvedCheckouts(at, task)) {
    const repo = { id: checkout.id, root: checkout.root }
    await recordEdits(at, { repo, key, task: task.slug, cwd, paths: edited })
    await recordShellEdits(at, { repo, key, task: task.slug, cwd, paths: patched })
  }
}

/**
 * What a session of the task changed, as one hook event shows it: recorded for the session and kept
 * with the task, whose passed review is withdrawn by its own changes alone (`noteOwnChange`).
 */
export async function recordOwnWork(
  at: Ctx,
  task: Task,
  payload: Prompt,
  event: { call?: "done" | "failed"; ended?: "turn" | "session" },
): Promise<string[]> {
  if (typeof payload.session_id !== "string") return []
  const repo = { id: task.repoId, root: task.repoRoot }
  const key = keyOf(payload.session_id)
  const call =
    event.call === undefined
      ? undefined
      : {
          tool: payload.tool_name,
          input: payload.tool_input,
          id: payload.tool_use_id,
          response: payload.tool_response,
          // A stop that failed has stopped nothing: its start stays open (`settleCommits`).
          failed: event.call === "failed" || payload.is_error === true,
        }
  const settled = await settleCommits(at, repo, key, task.slug, {
    ...(call !== undefined ? { call } : {}),
    ...(event.ended !== undefined ? { ended: event.ended } : {}),
  }).catch(() => ({
    made: [] as string[],
    gained: [] as string[],
    // A call that can commit ended and HEAD could not be read: the hooks cannot tell.
    unsure: call !== undefined && shellCommits(call.tool, call.input),
  }))
  const cwd = at.env.cwd()
  const edited = event.call === "done" ? editedPaths(payload.tool_name, payload.tool_input) : []
  const patched = call !== undefined ? shellPatchedPaths(payload.tool_name, payload.tool_input) : []
  const touched = await recordEdits(at, { repo, key, task: task.slug, cwd, paths: edited })
  const shelled = await recordShellEdits(at, { repo, key, task: task.slug, cwd, paths: patched })
  await recordApprovedCheckoutWork(at, task, { key, cwd, edited, patched }).catch(() => {})
  // The first edit after the approval starts the build: nobody has to say so.
  const builds = touched.length + shelled.length > 0 && task.stage === "implement"
  if (builds && sessionKey(at.env) === key && !(await buildStarted(at, task)))
    await noteBuilder(at, task).catch(() => {})
  await noteOwnChange(at, task, {
    files: [...touched, ...shelled],
    commits: settled.made,
    window: settled.gained,
    unsure: settled.unsure,
  }).catch(() => {})
  return shelled
}

const ASYNC_PICKER_TOOLS = new Set(["ql_ask", "question"])

function pickerStatusText(pending: ReturnType<typeof pickerPending>): string | null {
  if ("native_picker_pending" in pending) return pending.native_picker_pending.status
  if ("native_picker_unanswered" in pending) return pending.native_picker_unanswered.status
  return null
}

function shouldDeferPendingNotice(
  toolName: unknown,
  state: Awaited<ReturnType<typeof observePickerCompletion>>,
): boolean {
  if (typeof toolName !== "string" || !ASYNC_PICKER_TOOLS.has(toolName)) return false
  if (state.pending <= 0 || state.expired > 0) return false
  return !state.unavailable && !state.unanswered
}

async function handleActivityPicker(
  at: Ctx,
  task: Task,
  payload: Prompt,
  told: string[],
): Promise<void> {
  if (inAgent(task) && pickerAgent(payload.tool_name)) {
    const state = await observePickerCompletion(at, task, payload)
    if (shouldDeferPendingNotice(payload.tool_name, state)) return
    const status = pickerStatusText(pickerPending(state))
    if (status !== null) told.push(status)
    return
  }
  const picks = typeof payload.session_id === "string" ? pickedAnswers(payload) : []
  if (
    picks.length === 0 ||
    typeof payload.session_id !== "string" ||
    typeof payload.tool_use_id !== "string"
  )
    return
  const toolName = typeof payload.tool_name === "string" ? payload.tool_name : ""
  const proof = await readSessionProof(at, {
    agent: ownValue(PICKER_AGENT_BY_TOOL, toolName) ?? "opencode",
    session: payload.session_id,
    callId: payload.tool_use_id,
    answers: picks,
    waitMs: 0,
  })
  if (proof) await applyPickerProof(at, task, proof)
}

async function runActivityHook(ctx: Ctx, argument?: string): Promise<void> {
  // What the agent reads after this call: one JSON line, whatever the parts.
  const told: string[] = []
  const agent = detectAgent(ctx.env)
  // Antigravity's PostToolUse reads no words: what this hook would take for it stays for the next
  // place that can deliver it.
  const reads = toolContext(agent, "PostToolUse", "") !== null
  try {
    const payload = await readPrompt(argument)
    // A call that went on no longer waits for an answer in the Conversation view.
    await releaseApprovals(ctx, payload, "call")
    const nativeEvent = await recordRunHook(ctx, payload, "PostToolUse")
    // The lessons of a session that was compacted since its last message, once. Copilot's tool
    // hooks are not known to take context, so its next message returns them instead.
    const lessons = agent === "copilot" || !reads ? null : await compactedBlock(ctx, payload)
    if (lessons !== null) told.push(lessons)
    const at = activityRepository(inDirectory(ctx, payload.cwd), payload.session_id)
    await recordQualityEdit(at, payload).catch(() => {})
    const task = await hookTask(at, payload)
    if (task === null) return
    await captureWorkingEdit(at, task, { ...payload, hook_event_name: "PostToolUse" }, nativeEvent)
    const pending = await settlePendingPrompt(at, payload)
    if (pending !== null) told.push(pending)
    await keepAlive(at, "tool", payload.session_id as string)
    await recordHook(at, payload, "PostToolUse", undefined, true)
    // Record edited paths silently for change tracking and Qlty quality hooks (no tool-choice nagging).
    await recordOwnWork(at, task, payload, { call: "done" })
    await noteToolHook(at, task.runtimeDir, keyOf(payload.session_id as string), "post").catch(
      () => {},
    )
    await handleActivityPicker(at, task, payload, told)
  } catch {
    // The agent's tool call goes on whatever this finds.
  } finally {
    const words = told.length > 0 ? toolContext(agent, "PostToolUse", told.join("\n\n")) : null
    if (words !== null) console.log(JSON.stringify(words))
  }
}

/**
 * hook activity: the agents' PostToolUse hook. The tool call keeps the task's session alive, and
 * when the tool was the picker the person answered, their pick on a gate question is recorded, but
 * only when the client's own transcript holds that answer. It prints only the warning for source
 * files patched through the shell, and never fails a tool call.
 */
export async function activityHook(ctx: Ctx, argument?: string): Promise<number> {
  await runActivityHook(ctx, argument)
  return 0
}

/** A native background hook releases the client before looking for its completed transcript row. */
export async function pickerHook(ctx: Ctx, argument?: string): Promise<void> {
  try {
    const payload = await readPrompt(argument)
    const at = inDirectory(ctx, payload.cwd)
    const task = await hookTask(at, payload)
    const agent = pickerAgent(payload.tool_name)
    const validIds =
      typeof payload.session_id === "string" && typeof payload.tool_use_id === "string"
    if (!task || !agent || !validIds || payload.is_error === true) return
    if (inAgent(task)) {
      const status = pickerStatusText(
        pickerPending(await observePickerCompletion(at, task, payload, 2000)),
      )
      if (status !== null) console.log(JSON.stringify(contextOutput("PostToolUse", status)))
      return
    }
    const proof = await readSessionProof(at, {
      agent,
      session: payload.session_id as string,
      callId: payload.tool_use_id as string,
      answers: pickedAnswers(payload),
    })
    if (proof) await applyPickerProof(at, task, proof)
  } catch {
    /* A missing native result stays pending; no hook payload grants answer authority. */
  }
}
