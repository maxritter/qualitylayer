// The helpers a session starts: what each is for, and when it stopped.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { HookPayload, OpenTool, SubagentRow } from "./record.ts"
import { readJson, safeName, str, write } from "./record-io.ts"
import { startedWork } from "./tool-words.ts"
import { ownTranscript } from "./transcript.ts"

/**
 * What a helper was given to do. Its start names only its kind, so the oldest call that starts one and
 * that no helper has taken yet gives it its words.
 */
async function givenWork(ctx: Ctx, dir: string): Promise<{ call: string; words: string } | null> {
  const calls: { call: string; at: number; words: string }[] = []
  for (const name of await ctx.fs.readdir(join(dir, "open")).catch(() => [])) {
    const row = await readJson<OpenTool>(ctx, join(dir, "open", name))
    const words = row ? startedWork(row.words) : null
    if (row && words !== null) calls.push({ call: name.replace(/\.json$/, ""), at: row.at, words })
  }
  const taken = new Set<string | undefined>()
  for (const name of await ctx.fs.readdir(join(dir, "agents")).catch(() => []))
    taken.add((await readJson<SubagentRow>(ctx, join(dir, "agents", name)))?.call)
  return calls.sort((a, b) => a.at - b.at).find(({ call }) => !taken.has(call)) ?? null
}

/** Claude Code keeps what each helper is for beside the helper's own record, also for one it resumes. */
async function keptWork(ctx: Ctx, payload: HookPayload, agentId: string): Promise<string | null> {
  const transcript = ownTranscript(ctx, payload.transcript_path)
  if (transcript === null) return null
  const beside = join(transcript.replace(/\.jsonl$/, ""), "subagents", `agent-${agentId}.meta.json`)
  const kept = str((await readJson<{ description?: unknown }>(ctx, beside))?.description).trim()
  return kept === "" ? null : kept.slice(0, 80)
}

/** A helper seen for the first time, with what it was given to do. */
async function newHelper(
  ctx: Ctx,
  dir: string,
  payload: HookPayload,
  agentId: string,
): Promise<Pick<SubagentRow, "words" | "call">> {
  const kept = await keptWork(ctx, payload, agentId)
  if (kept !== null) return { words: kept }
  return (await givenWork(ctx, dir)) ?? { words: str(payload.agent_type) || "an agent" }
}

export async function recordSubagentEvent(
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
    const row = before ?? { ...(await newHelper(ctx, dir, payload, agentId)), started: now }
    await write(ctx, path, {
      ...row,
      id: agentId,
      stopped: event === "SubagentStop" ? now : null,
    } satisfies SubagentRow)
  }
  return words
}
