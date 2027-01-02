// `hook live` and `hook stop` for `qualitylayer hook`.

import { detectAgent } from "../../core/agents/detect.ts"
import { qualityTurnContinuation, recordQualityBase } from "../../core/code-quality/hook.ts"
import { shellWriteDenial, shellWriteTool } from "../../core/git/shell-write-policy.ts"
import {
  fromHelper,
  isCleanStopPayload,
  stopContinuation,
  toolContext,
  toolRefusal,
} from "../../core/live/hook-payload.ts"
import { recordHook } from "../../core/live/record.ts"
import { continueRunIntent, recordRunHook, settleRunStop } from "../../core/run/bind.ts"
import { type RunEvent, stoppedSentence } from "../../core/run/contracts.ts"
import type { Ctx } from "../../ctx.ts"
import { ASK_DENIED, buildRefuses, LIVE_ASKING_TOOLS } from "./hook-ask.ts"
import { releaseEventApprovals, trackLiveWork, updateWorkingState } from "./hook-live-work.ts"
import {
  adoptTerminalSession,
  hookTask,
  inDirectory,
  type Prompt,
  readHookPayload,
  settlePendingPrompt,
} from "./hook-shared.ts"
import { planningAnswerContext, type StopHookOutcome, stopHook } from "./hook-stop.ts"
import { makeHeldCall } from "./stop-shown.ts"

async function checkPreToolDenial(
  ctx: Ctx,
  at: Ctx,
  payload: Prompt,
  pending: string | null,
): Promise<boolean> {
  if (payload.hook_event_name !== "PreToolUse") return false
  const task = await hookTask(at, payload)
  if (!task) return false
  // Codex's, Grok's, Copilot's and Antigravity's own question tool, refused while the build runs
  // as `hook ask` does.
  if (typeof payload.tool_name === "string" && LIVE_ASKING_TOOLS.has(payload.tool_name)) {
    if (await buildRefuses(at, task, payload)) {
      console.log(JSON.stringify(toolRefusal(detectAgent(ctx.env), ASK_DENIED, pending)))
      return true
    }
    await makeHeldCall(at, task).catch(() => {})
  }
  if (shellWriteTool(payload.tool_name)) {
    const reason = await shellWriteDenial(at, task, payload.tool_name, payload.tool_input)
    if (reason) {
      console.log(JSON.stringify(toolRefusal(detectAgent(ctx.env), reason, pending)))
      return true
    }
  }
  return false
}

/** `performance.now()` counts from the start of this process, which the agent's limit does too. */
const PROCESS_START = 0

/** The agents whose helpers read Claude Code's `block` at SubagentStop and keep working. */
const HELPER_CONTINUES = new Set(["claude-code", "codex"])

/** The agents that show a Stop hook's `systemMessage` to the person. */
const TELLS_PERSON = new Set(["claude-code", "codex", "grok"])

async function finishLiveEvent(
  ctx: Ctx,
  at: Ctx,
  payload: Prompt,
  state: {
    named: string
    forceStop: boolean
    event: RunEvent | null
  },
): Promise<void> {
  const { named, forceStop, event } = state
  const stopping = forceStop || named === "Stop"
  if (!stopping && named !== "SubagentStop") return
  const agent = detectAgent(ctx.env)
  // The workflow's continuation is decided first; the code check after it is bounded well under the
  // hook's timeout, so it never costs the workflow its liveness.
  const { blocked, continueReason, ended }: StopHookOutcome = stopping
    ? await stopHook(at, payload, event)
    : { blocked: false, continueReason: null }
  // Code health speaks to the agent alone, by continuing its turn; the person never sees it.
  // From Verify on, `done` checks the whole change: a hint here would change what the person reads or approved.
  // A task that is approved has let the session go: what was edited for it is settled.
  const task = ended?.task ?? (await hookTask(at, payload).catch(() => null))
  const checked = task?.stage === "verify"
  const goesOn = stopping ? isCleanStopPayload(payload) : HELPER_CONTINUES.has(agent)
  const health =
    blocked || ended?.held || checked || !goesOn
      ? null
      : await qualityTurnContinuation(at, payload, PROCESS_START, task !== null).catch(() => null)
  if (ended && health === null) await continueRunIntent(at, event, ended.task, ended.halt)
  // A Stop that returns a continuation is not a turn boundary: the agent goes on.
  if (stopping)
    await settleRunStop(ctx, event, blocked || continueReason !== null || health !== null)
  const reason = [health, continueReason].filter(Boolean).join("\n\n")
  if (reason) {
    console.log(JSON.stringify(stopContinuation(agent, reason)))
    return
  }
  if (ended && !ended.held) await makeHeldCall(at, ended.task).catch(() => {})
  // The guard gave up: the person is told in the agent's own window too.
  if (ended?.halt?.kind === "unfinished" && TELLS_PERSON.has(agent)) {
    const systemMessage = `QualityLayer: ${stoppedSentence(agent, ended.halt)}`
    console.log(JSON.stringify({ systemMessage }))
  }
}

async function liveHook(ctx: Ctx, payload: Prompt, forceStop: boolean): Promise<void> {
  try {
    const named = String(payload.hook_event_name ?? "")
    await releaseEventApprovals(ctx, payload, named, forceStop)
    const at = inDirectory(ctx, payload.cwd)
    // What the person said or decided goes to the lead: in a helper's hook it stays queued.
    const helper = fromHelper(payload)
    const pending = helper ? null : await settlePendingPrompt(at, payload)
    if (!forceStop && (await checkPreToolDenial(ctx, at, payload, pending))) return
    // An edit about to run: its files as they are now are the turn's code-health base.
    const forTask = async () => (await hookTask(at, payload)) !== null
    if (!forceStop && named === "PreToolUse")
      await recordQualityBase(at, payload, forTask).catch(() => {})
    await trackLiveWork(at, payload, named, forceStop)
    const answers =
      forceStop || helper ? null : await planningAnswerContext(at, payload).catch(() => null)
    const allowContext = !forceStop && named !== "Stop"
    const words =
      allowContext && (pending !== null || answers !== null)
        ? toolContext(
            detectAgent(ctx.env),
            String(payload.hook_event_name ?? "PreToolUse"),
            [pending, answers].filter(Boolean).join("\n\n"),
          )
        : null
    if (words !== null) console.log(JSON.stringify(words))
    const event = await recordRunHook(ctx, payload, forceStop ? "Stop" : "")
    await recordHook(at, payload, forceStop ? "Stop" : "", undefined, true)
    await updateWorkingState(at, payload, named, forceStop, event)
    await finishLiveEvent(ctx, at, payload, { named, forceStop, event })
  } catch {
    // The agent goes on whatever this finds.
  }
}

/** A hook that marks no start or end of a turn (Grok's Stop at shutdown) records nothing. */
export async function liveCmd(ctx: Ctx, forceStop = false, argument?: string): Promise<number> {
  const payload = await readHookPayload(argument)
  if (payload !== null) {
    await adoptTerminalSession(ctx, payload)
    await liveHook(ctx, payload, forceStop)
  }
  return 0
}
