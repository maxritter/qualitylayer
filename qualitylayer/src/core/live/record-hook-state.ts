// Hook activity, subagent tracking, and process-row updates for `recordHook`.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { isPickerTool } from "../task/picker-tools.ts"
import type { EndKind } from "./liveness.ts"
import type { HookPayload, HookRow, OpenTool, ProcessRow, SubagentRow } from "./record.ts"
import { ownCall, toolWords } from "./tool-words.ts"
import { ownTranscript } from "./transcript.ts"

const str = (value: unknown): string => (typeof value === "string" ? value : "")
/** A file name from a tool call id: only the characters a name may hold. */
const safeName = (id: string): string => id.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80)

async function readJson<T>(ctx: Ctx, path: string): Promise<T | null> {
  try {
    return JSON.parse(await ctx.fs.readFile(path)) as T
  } catch {
    return null
  }
}

const write = (ctx: Ctx, path: string, value: unknown) =>
  ctx.fs.atomicWrite(path, `${JSON.stringify(value)}\n`)

async function recordSubagentEvent(
  ctx: Ctx,
  dir: string,
  now: number,
  event: "SubagentStart" | "SubagentStop",
  payload: HookPayload,
): Promise<string> {
  const agentId = safeName(str(payload.agent_id))
  const type = str(payload.agent_type)
  const words =
    event === "SubagentStart"
      ? `started an agent${type !== "" ? `, ${type}` : ""}`
      : "an agent finished"
  if (agentId !== "") {
    await ctx.fs.mkdir(join(dir, "agents"))
    const path = join(dir, "agents", `${agentId}.json`)
    const before = await readJson<SubagentRow>(ctx, path)
    await write(ctx, path, {
      id: agentId,
      words: before?.words ?? (type !== "" ? type : "an agent"),
      started: before?.started ?? now,
      stopped: event === "SubagentStop" ? now : null,
    } satisfies SubagentRow)
  }
  return words
}

const END_WORDS: Readonly<Record<EndKind, string>> = {
  permission: "asks for permission",
  "session-end": "the session ended",
  "turn-end": "its turn ended",
  interrupted: "",
}

/**
 * A tool call that starts or ends. QualityLayer's own bookkeeping leaves the last thing the agent did as
 * its activity; only a wait for the person stays open, as a wait.
 */
async function recordToolCall(
  ctx: Ctx,
  { dir, now, payload }: { dir: string; now: number; payload: HookPayload },
  phase: "start" | "end",
): Promise<HookSaid> {
  const tool = str(payload.tool_name)
  const { own, waits } = ownCall(tool, payload.tool_input)
  const said = toolWords(tool, payload.tool_input, phase)
  const waiting = waits === undefined ? {} : { waits }
  const call = safeName(str(payload.tool_use_id))
  if (phase === "end" && call !== "") await ctx.fs.remove(join(dir, "open", `${call}.json`))
  if (phase === "start" && call !== "" && (!own || waits !== undefined)) {
    await ctx.fs.mkdir(join(dir, "open"))
    await write(ctx, join(dir, "open", `${call}.json`), {
      at: now,
      words: own ? "Waiting" : said.now,
      ...waiting,
      ...(isPickerTool(tool) ? { picker: true } : {}),
    } satisfies OpenTool)
  }
  if (!own) return { words: said.hook, ...waiting }
  const before = await readJson<HookRow>(ctx, join(dir, "hook.json"))
  return { words: before?.words ?? "", ...waiting }
}

type HookSaid = Pick<HookRow, "words" | "waits">

export async function recordHookActivity(
  ctx: Ctx,
  details: {
    dir: string
    now: number
    event: string
    end: EndKind | undefined
    payload: HookPayload
  },
): Promise<HookSaid> {
  const { dir, now, event, end, payload } = details
  if (str(payload.tool_name) !== "") {
    if (event === "PreToolUse") return recordToolCall(ctx, details, "start")
    if (event === "PostToolUse" || event === "PostToolUseFailure")
      return recordToolCall(ctx, details, "end")
  }
  if (event === "SubagentStart" || event === "SubagentStop") {
    return { words: await recordSubagentEvent(ctx, dir, now, event, payload) }
  }
  if (end !== undefined) return { words: END_WORDS[end] }
  return { words: event === "UserPromptSubmit" ? "you wrote to it" : "" }
}

function shouldUpdateProcessRow(
  known: ProcessRow | null,
  id: string,
  transcript: string | null,
  entered: number | null,
): boolean {
  if (known === null) return true
  if (id !== "" && known.sessionId !== id) return true
  if (known.transcript !== transcript) return true
  return entered !== null && entered !== known.pid
}

export async function syncHookProcess(
  ctx: Ctx,
  details: {
    dir: string
    now: number
    event: string
    agent: string | null
    id: string
    payload: HookPayload
    processPid: () => number | null
  },
): Promise<void> {
  const { dir, now, event, agent, id, payload, processPid } = details
  // The process and the transcript are looked up once per session, or again when they change.
  const known = await readJson<ProcessRow>(ctx, join(dir, "process.json"))
  const transcript =
    ownTranscript(ctx, payload.transcript_path) ?? ownTranscript(ctx, known?.transcript)
  // A resumed native session keeps its id and transcript, but belongs to a new process.
  // Look again at session/turn entry, without adding a process walk to every tool hook.
  const entered = event === "SessionStart" || event === "UserPromptSubmit" ? processPid() : null
  if (!shouldUpdateProcessRow(known, id, transcript, entered)) return
  const pid = entered ?? known?.pid ?? processPid()
  if (pid === null) return
  await write(ctx, join(dir, "process.json"), {
    pid,
    agent: agent ?? known?.agent ?? null,
    transcript,
    at: now,
    sessionId: id || known?.sessionId || null,
  } satisfies ProcessRow)
}
