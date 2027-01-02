// `hook activity` and `recordOwnWork` for `qualitylayer hook`.

import { dirname, isAbsolute, relative, resolve } from "node:path"
import { detectAgent } from "../../core/agents/detect.ts"
import { recordQualityEdit } from "../../core/code-quality/hook.ts"
import { buildStarted, noteBuilder } from "../../core/done/build.ts"
import { noteSlices } from "../../core/done/slice-log.ts"
import { approvedCheckouts, placeByEdit } from "../../core/git/implement-repository.ts"
import {
  editedPaths,
  noteToolHook,
  recordEdits,
  recordShellEdits,
  settleCommits,
  shellPatchedPaths,
} from "../../core/git/session-edits.ts"
import { captureWorkingEdit } from "../../core/git/working-capture.ts"
import { toolContext } from "../../core/live/hook-payload.ts"
import { recordHook } from "../../core/live/record.ts"
import { recordRunHook } from "../../core/run/bind.ts"
import { keyOf } from "../../core/task/binding.ts"
import { keepAlive, type Task } from "../../core/task/store.ts"
import type { Ctx } from "../../ctx.ts"
import { handleActivityPicker } from "./hook-picker.ts"
import { activityRepository } from "./hook-repo.ts"
import {
  asHookSession,
  compactedBlock,
  hookTask,
  inDirectory,
  type Prompt,
  readPrompt,
  releaseApprovals,
  settlePendingPrompt,
} from "./hook-shared.ts"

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
 * What a session of the task changed, as one hook event shows it, recorded for the session.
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
  await settleCommits(at, repo, key, task.slug, {
    ...(call !== undefined ? { call } : {}),
    ...(event.ended !== undefined ? { ended: event.ended } : {}),
  }).catch(() => {})
  const cwd = at.env.cwd()
  const edited = event.call === "done" ? editedPaths(payload.tool_name, payload.tool_input) : []
  const patched = call !== undefined ? shellPatchedPaths(payload.tool_name, payload.tool_input) : []
  const touched = await recordEdits(at, { repo, key, task: task.slug, cwd, paths: edited })
  const shelled = await recordShellEdits(at, { repo, key, task: task.slug, cwd, paths: patched })
  await recordApprovedCheckoutWork(at, task, { key, cwd, edited, patched }).catch(() => {})
  // The first edit after the approval starts the build: nobody has to say so.
  if (touched.length + shelled.length > 0) await startsBuild(at, task, payload)
  return shelled
}

async function startsBuild(at: Ctx, task: Task, payload: Prompt): Promise<void> {
  if (task.stage !== "implement" || (await buildStarted(at, task))) return
  const builder = asHookSession(at, payload)
  if (builder) await noteBuilder(builder, task).catch(() => {})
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
    const task = await hookTask(at, payload)
    await recordQualityEdit(at, payload, async () => task !== null).catch(() => {})
    if (task === null) return
    await captureWorkingEdit(at, task, { ...payload, hook_event_name: "PostToolUse" }, nativeEvent)
    const pending = await settlePendingPrompt(at, payload)
    if (pending !== null) told.push(pending)
    await keepAlive(at, "tool", payload.session_id as string)
    await recordHook(at, payload, "PostToolUse", undefined, true)
    // Record edited paths silently for change tracking and Qlty quality hooks (no tool-choice nagging).
    await recordOwnWork(at, task, payload, { call: "done" })
    // An agent that writes its files in a way no edit shows has started too once its slices are there.
    if (await noteSlices(at, task).catch(() => false)) await startsBuild(at, task, payload)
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
