// Runs Claude Code, Codex or Antigravity for one stage of a round, alone and closed in
// (round-agent-command.ts): what it reads may come from strangers, and nothing it does then may reach the
// person's sign-ins. Returns its last message and what it used, and leaves nothing of it running.

import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process"
import { realpath } from "node:fs/promises"
import { dirname } from "node:path"
import { createInterface } from "node:readline"
import type { Ctx } from "../../ctx.ts"
import { agentBinary } from "../agents/binary.ts"
import { AGENT_NAMES } from "../agents/ids.ts"
import { killProcessTree } from "../platform.ts"
import { type RoundCommand, type RoundTask, roundCommand } from "./round-agent-command.ts"
import { forgetConversation, noteConversation } from "./round-agent-conversation.ts"
import { followAgent } from "./round-agent-left.ts"
import { type Heard, roundListener } from "./round-agent-output.ts"
import type { RoundAnswer } from "./round-contract.ts"

/** An agent that prints nothing for this long hangs. */
const SILENT_MS = 30 * 60_000
/** What an ended agent's output may still take to arrive. */
const LAST_WORDS_MS = 2000

type Limits = { timeoutMs?: number; signal: AbortSignal }
type Ended = { heard: Heard; stopped: string | null; error: string }

/** The agent's program itself: Codex's sandbox starts it again, and a link in the home is closed to it. */
export async function roundProgram(ctx: Ctx, agent: RoundTask["agent"]): Promise<string | null> {
  const binary = await agentBinary(ctx, agent)
  return binary && realpath(binary)
}

/** Ends the agent for the first of its reasons: its time, the person's stop, silence, or what it did. */
function keepWatch(child: ChildProcessWithoutNullStreams, { timeoutMs, signal }: Limits) {
  let stopped: string | null = null
  const end = () => {
    try {
      if (child.pid !== undefined) killProcessTree(child.pid)
    } catch {
      // It ended by itself meanwhile.
    }
  }
  const stop = (reason: string) => {
    stopped ??= reason
    end()
  }
  const told = () => stop("It was told to stop.")
  const silent = setTimeout(() => stop("It said nothing for 30 minutes."), SILENT_MS)
  const late =
    timeoutMs === undefined ? undefined : setTimeout(() => stop("Its time was up."), timeoutMs)
  signal.addEventListener("abort", told, { once: true })
  if (signal.aborted) told()
  return {
    stop,
    end,
    heardFrom: () => silent.refresh(),
    reason: () => stopped,
    close() {
      clearTimeout(silent)
      clearTimeout(late)
      signal.removeEventListener("abort", told)
    },
  }
}

const lastLine = (words: string): string =>
  words
    .trim()
    .split("\n")
    .at(-1)
    ?.replace(/^error: /i, "")
    .slice(0, 300) ?? ""

/** Hears a started agent to its end. */
async function hear(
  child: ChildProcessWithoutNullStreams,
  limits: Limits,
  { heard, line }: ReturnType<typeof roundListener>,
): Promise<Ended> {
  const watch = keepWatch(child, limits)
  let stderr = ""
  const ended = new Promise<number | null>((resolve) => {
    child.once("exit", resolve)
    child.once("error", (error) => {
      stderr += error.message
      resolve(null)
    })
  })
  const lines = createInterface({ input: child.stdout })
  const read = new Promise<void>((resolve) => lines.once("close", resolve))
  lines.on("line", (raw) => {
    watch.heardFrom()
    line(raw)
    if (heard.broke) watch.stop(`It was stopped because it ${heard.broke}.`)
  })
  child.stderr.on("data", (chunk: Buffer) => {
    watch.heardFrom()
    stderr = (stderr + chunk).slice(-4000)
  })
  try {
    const code = await ended
    // What it left in its group holds its output open.
    watch.end()
    await Promise.race([read, Bun.sleep(LAST_WORDS_MS)])
    const error = heard.error || lastLine(stderr) || `It ended with code ${code}.`
    return { heard, stopped: watch.reason(), error }
  } finally {
    watch.close()
    lines.close()
    child.stdout.destroy()
    child.stderr.destroy()
  }
}

/** Runs the command in a group of its own, and ends everything it started with it. */
async function work(
  agent: RoundTask["agent"],
  { binary, args, cwd, env }: RoundCommand,
  { prompt, ...limits }: Limits & { prompt: string },
): Promise<Ended> {
  const beside = dirname(cwd)
  const child = spawn(binary, args, { cwd, env, detached: true, stdio: "pipe" })
  child.stdin.on("error", () => {})
  child.stdin.end(prompt)
  const heard = hear(
    child,
    limits,
    roundListener(agent, (id) => noteConversation(beside, id)),
  )
  const started = child.pid === undefined ? undefined : followAgent(beside, child.pid)
  const ended = await heard
  await started?.end()
  return ended
}

export async function runRoundAgent(
  ctx: Ctx,
  { prompt, timeoutMs, signal, ...task }: RoundTask & Limits & { prompt: string },
): Promise<RoundAnswer> {
  const name = AGENT_NAMES[task.agent]
  const binary = await roundProgram(ctx, task.agent)
  if (binary === null) return { ok: false, reason: `${name} is not on this computer.`, usage: null }
  const started = ctx.clock.now()
  const command = await roundCommand(ctx, task, binary)
  const { heard, stopped, error } = await work(task.agent, command, { prompt, timeoutMs, signal })
  if (task.agent === "antigravity") await forgetConversation(ctx, dirname(command.cwd))
  const usage = heard.usage && { ...heard.usage, ms: ctx.clock.now() - started }
  const text = heard.text.trim()
  if (stopped === null && heard.done && text !== "" && usage) return { ok: true, text, usage }
  return { ok: false, reason: stopped ?? `${name}: ${error}`, usage }
}
