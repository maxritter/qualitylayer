// Hook activity, subagent tracking, and process-row updates for `recordHook`.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { isPickerTool } from "../task/picker-tools.ts"
import type { EndKind } from "./liveness.ts"
import type { HookPayload, HookRow, OpenTool, ProcessRow } from "./record.ts"
import { readJson, safeName, str, write } from "./record-io.ts"
import { recordSubagentEvent } from "./record-subagent.ts"
import { ownCall, toolWords } from "./tool-words.ts"
import { ownTranscript } from "./transcript.ts"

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
  const picker = isPickerTool(tool)
  const { own, ...waits } = ownCall(tool, payload.tool_input)
  const waiting = picker ? { waits: "answer" as const } : waits
  const said = toolWords(tool, payload.tool_input, phase)
  const call = safeName(str(payload.tool_use_id))
  if (phase === "end" && call !== "") await ctx.fs.remove(join(dir, "open", `${call}.json`))
  if (phase === "start" && call !== "" && (!own || waiting.waits)) {
    await ctx.fs.mkdir(join(dir, "open"))
    await write(ctx, join(dir, "open", `${call}.json`), {
      at: now,
      words: own ? "Waiting" : said.now,
      ...waiting,
      ...(picker ? { picker } : {}),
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
  const before = ownTranscript(ctx, known?.transcript)
  const named = ownTranscript(ctx, payload.transcript_path)
  // A helper's hook comes under the session's id with the helper's own record. A record is named after
  // its session, so the one that carries the id stays.
  const foreign = id !== "" && before?.includes(id) === true && named?.includes(id) !== true
  const transcript = foreign ? before : (named ?? before)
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
