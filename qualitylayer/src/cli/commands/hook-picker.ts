// The person's pick in the agent's own dialog, as its hooks see it: `hook picker` and the pick's part of
// `hook activity`.

import { buildStarted, noteBuilder } from "../../core/done/build.ts"
import { taskConfig } from "../../core/factory/task-settings.ts"
import {
  FINAL,
  type GateFile,
  openGate,
  PLAN_TARGET,
  readGate,
} from "../../core/gate/gate-types.ts"
import { pickedWords } from "../../core/gate/request-picked.ts"
import { factoryBuilds, factoryGoesOn } from "../../core/next/after-approval.ts"
import { approvedHandover } from "../../core/next/implement.ts"
import { slicesFirst } from "../../core/next/shared.ts"
import { ownValue } from "../../core/own-value.ts"
import { keyOf, sessionKey } from "../../core/task/binding.ts"
import {
  applyPickerProof,
  observePickerCompletion,
  pickerAgent,
  pickerPending,
} from "../../core/task/picker-completion.ts"
import { readSessionProof } from "../../core/task/session-proof.ts"
import { inAgent } from "../../core/task/sides.ts"
import { loadTask, type Task } from "../../core/task/store.ts"
import type { Ctx } from "../../ctx.ts"
import {
  contextOutput,
  hookTask,
  inDirectory,
  type Prompt,
  pickedAnswers,
  readPrompt,
} from "./hook-shared.ts"

const PICKER_AGENT_BY_TOOL: Record<string, "claude-code" | "codex" | "pi" | "opencode"> = {
  AskUserQuestion: "claude-code",
  request_user_input: "codex",
  ql_ask: "pi",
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

/** What the agent does once the person approved, by the stop they decide. */
const APPROVED: Record<string, (ctx: Ctx, task: Task, gate: GateFile) => Promise<string>> = {
  [PLAN_TARGET]: async (ctx, task, gate) => {
    if (!(await factoryBuilds(ctx, task)))
      return "If they approved the Plan, build nothing here: `qualitylayer done` says what comes now."
    return approvedHandover(gate, await taskConfig(ctx, task)) === "continue"
      ? `If they approved the Plan, build it here and test it, then run \`qualitylayer done\`. ${slicesFirst(task)}`
      : "If they approved the Plan, `qualitylayer gate decide approve` says where it is built."
  },
  [FINAL]: async (ctx, task) =>
    (await factoryGoesOn(ctx, task))
      ? "If they approved the change, `qualitylayer next` says what the factory does now."
      : `If they approved the change, nothing is left to run. ${pickedWords(task.slug)} Otherwise only when they ask for the pull request: the same with \`--asked "<their exact words>"\`.`,
}

/**
 * What a pick settles, said once. QualityLayer reads the pick from the session's own record, a moment
 * after the agent has it: no command collects it.
 */
async function pickedNote(ctx: Ctx, task: Task, gate: GateFile | null): Promise<string> {
  const approved = gate === null ? undefined : await APPROVED[gate.target]?.(ctx, task, gate)
  const words =
    gate === null
      ? ""
      : ` Words of theirs beside a choice decide with it, and you read them: \`qualitylayer gate decide approve --asked "<their exact words>"\`, or \`changes "<what>"\`.`
  return `QualityLayer records a plain pick itself: run nothing for it and show the picker only once.${words} ${approved ?? "Work each answer in and go on."}`
}

/** The session whose dialog the Plan was approved in builds it from that moment, where nothing says otherwise. */
async function buildsHere(at: Ctx, { slug, repoRoot: root, repoId: id }: Task, payload: Prompt) {
  const own = typeof payload.session_id === "string" && keyOf(payload.session_id)
  const task = own === sessionKey(at.env) ? await loadTask(at, { root, id }, slug) : null
  if (task?.stage !== "implement" || (await buildStarted(at, task))) return
  const gate = await readGate(at, task)
  if (approvedHandover(gate, await taskConfig(at, task)) === "continue") await noteBuilder(at, task)
}

/** The part of `hook activity` that follows an answered picker: the pick recorded, and what it settles. */
export async function handleActivityPicker(
  at: Ctx,
  task: Task,
  payload: Prompt,
  told: string[],
): Promise<void> {
  if (inAgent(task) && pickerAgent(payload.tool_name)) {
    const gate = await openGate(at, task)
    const state = await observePickerCompletion(at, task, payload)
    if (state.recorded > 0) await buildsHere(at, task, payload)
    if (shouldDeferPendingNotice(payload.tool_name, state)) return
    // Not in the record yet is the usual case here; `hook picker` waits for it and says when it never came.
    const usual = state.recorded > 0 || (state.pending > 0 && !state.unavailable && !state.expired)
    const status = usual ? await pickedNote(at, task, gate) : pickerStatusText(pickerPending(state))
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
      const state = await observePickerCompletion(at, task, payload, 2000)
      await buildsHere(at, task, payload)
      const status = pickerStatusText(pickerPending(state))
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
