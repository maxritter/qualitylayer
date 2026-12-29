// What the agent of a build last said: the newest sentences of its own session record and the lines it
// reported itself. Read from the end of the record, which every native agent writes, so an agent that
// keeps no task list still shows in its own words what it does.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { isCompressedRollout } from "../agents/codex-rollout.ts"
import { isNativeAgent } from "../agents/ids.ts"
import { eventsInLines } from "../conversation/service.ts"
import { buildLines } from "../helpers-activity.ts"
import type { Task } from "../task/store.ts"
import { type Probe, realProbe } from "./read-limit.ts"
import { liveDir, type OwnerRow, type ProcessRow } from "./record.ts"

export type SaidLine = { line: string; at: number }

const LINES_KEPT = 4
const LINE_MAX = 220
/** An agent speaks between tool calls whose output can be long. */
const TAIL_BYTES = 256 * 1024
/** The records read, by path: one is read again only once it grew. */
const SEEN_MAX = 32
const seen = new Map<string, { stamp: string; lines: SaidLine[] }>()

/** A message's first paragraph as one line: the rest of it is in the conversation. */
export function firstWords(text: string): string {
  const paragraph =
    text
      .split(/\n\s*\n/)
      .map((part) => part.trim())
      .find((part) => part !== "" && !/^(?:```|[|#>])/.test(part)) ?? ""
  const line = paragraph.replace(/\s+/g, " ").replace(/:$/, ".")
  if (line.length <= LINE_MAX) return line
  const cut = line.slice(0, LINE_MAX)
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "))
  return end > 60 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(" "))}…`
}

async function readJson<T>(ctx: Ctx, path: string): Promise<T | null> {
  try {
    return JSON.parse(await ctx.fs.readFile(path)) as T
  } catch {
    return null
  }
}

function spoken({ transcript, agent }: ProcessRow, probe: Probe): SaidLine[] {
  if (transcript === null || !isNativeAgent(agent) || isCompressedRollout(transcript)) return []
  const stamp = `${probe.mtime(transcript)}:${probe.size?.(transcript) ?? ""}`
  const known = seen.get(transcript)
  if (known?.stamp === stamp) return known.lines
  const tail = probe.tail(transcript, TAIL_BYTES)
  // The first line of a longer record is cut.
  const cut = (probe.size?.(transcript) ?? 0) > TAIL_BYTES
  const whole = cut ? tail.slice(tail.indexOf("\n") + 1) : tail
  const lines = eventsInLines(agent, whole).flatMap((event) => {
    if (event.kind !== "assistant" || event.parent !== undefined || !event.at) return []
    const line = firstWords(event.text)
    return line === "" ? [] : [{ line, at: Date.parse(event.at) }]
  })
  seen.delete(transcript)
  seen.set(transcript, { stamp, lines })
  const oldest = seen.keys().next().value
  if (seen.size > SEEN_MAX && oldest !== undefined) seen.delete(oldest)
  return lines
}

/** The newest lines since the build began, oldest first. */
export async function saidLines(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  since: number,
  probe: Probe = realProbe,
): Promise<SaidLine[]> {
  const dir = liveDir(task.runtimeDir)
  const owner = await readJson<OwnerRow>(ctx, join(dir, "owner.json"))
  const row = owner && (await readJson<ProcessRow>(ctx, join(dir, owner.key, "process.json")))
  return [...(await buildLines(ctx, task)), ...(row ? spoken(row, probe) : [])]
    .filter(({ at }) => at >= since)
    .sort((a, b) => a.at - b.at)
    .slice(-LINES_KEPT)
}
