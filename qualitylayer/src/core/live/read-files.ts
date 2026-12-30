// Low-level file readers for a task's live directory.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { LiveSignals } from "./liveness.ts"
import type { Probe } from "./read-limit.ts"
import type { CliRow, HookRow, OpenTool, SubagentRow } from "./record.ts"
import { waitOf } from "./tool-words.ts"

/** A tool call started this long ago with no end is taken as lost (a crash, a missed hook). */
const OPEN_TOOL_MAX_MS = 3 * 60 * 60_000
/** The question's heartbeat file that `question ask` touches while it waits. */
export const QUESTION_HEARTBEAT = "question-heartbeat"

export async function readJson<T>(ctx: Ctx, path: string): Promise<T | null> {
  try {
    return JSON.parse(await ctx.fs.readFile(path)) as T
  } catch {
    return null
  }
}

async function list(ctx: Ctx, dir: string): Promise<string[]> {
  try {
    return await ctx.fs.readdir(dir)
  } catch {
    return []
  }
}

export async function readCliAndQuestion(
  ctx: Ctx,
  dir: string,
  runtimeDir: string,
  heartbeat: number | null,
  probe: Probe,
): Promise<{ cli: CliRow | null; question: number | null; ask: LiveSignals["ask"] }> {
  const cliRow = await readJson<CliRow>(ctx, join(dir, "cli.json"))
  // `gate wait` and every command touch the session's heartbeat: that is a QualityLayer call too.
  let cli: CliRow | null = null
  if (cliRow !== null && (heartbeat === null || cliRow.at >= heartbeat)) cli = cliRow
  else if (heartbeat !== null) cli = { at: heartbeat, command: cliRow?.command ?? "" }

  // `question ask` writes {at, id, pid, waiting} at once and every 20 s.
  const heart = await readJson<{ at?: unknown; pid?: unknown; waiting?: unknown }>(
    ctx,
    join(runtimeDir, QUESTION_HEARTBEAT),
  )
  const question = typeof heart?.at === "number" ? heart.at : null
  const ask =
    typeof heart?.at === "number" && typeof heart.pid === "number"
      ? { at: heart.at, waiting: heart.waiting === true, alive: probe.alive(heart.pid) }
      : null
  return { cli, question, ask }
}

export async function readHooks(ctx: Ctx, dir: string): Promise<Map<string, HookRow>> {
  const keys = (await list(ctx, dir)).filter((name) => !name.includes("."))
  const hooks = new Map<string, HookRow>()
  for (const key of keys) {
    const row = await readJson<HookRow>(ctx, join(dir, key, "hook.json"))
    if (row !== null) hooks.set(key, row)
  }
  return hooks
}

export async function readOpenTool(
  ctx: Ctx,
  dir: string,
  owner: string,
  now: number,
): Promise<LiveSignals["tool"]> {
  let tool: LiveSignals["tool"] = null
  for (const name of await list(ctx, join(dir, owner, "open"))) {
    const open = await readJson<OpenTool>(ctx, join(dir, owner, "open", name))
    if (open === null || now - open.at > OPEN_TOOL_MAX_MS) continue
    if (tool === null || open.at < tool.at) {
      tool = { at: open.at, words: open.words, ...waitOf(open) }
    }
  }
  return tool
}

export async function readSubagents(
  ctx: Ctx,
  dir: string,
  owner: string,
): Promise<LiveSignals["agents"]> {
  const agents: LiveSignals["agents"] = []
  for (const name of await list(ctx, join(dir, owner, "agents"))) {
    const row = await readJson<SubagentRow>(ctx, join(dir, owner, "agents", name))
    if (row !== null) {
      agents.push({ id: row.id, words: row.words, started: row.started, stopped: row.stopped })
    }
  }
  agents.sort((a, b) => a.started - b.started)
  return agents
}
