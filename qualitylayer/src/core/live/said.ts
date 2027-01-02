// What the agent of a task last said: the newest sentences of its own session record and the lines it
// reported itself. Read from the end of the record, which every native agent writes, so an agent that
// keeps no task list still shows in its own words what it does.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { isCompressedRollout } from "../agents/codex-rollout.ts"
import { isNativeAgent, type NativeAgent } from "../agents/ids.ts"
import { eventsInLines } from "../conversation/service.ts"
import { buildLines } from "../helpers-activity.ts"
import type { Task } from "../task/store.ts"
import { type Probe, realProbe } from "./read-limit.ts"
import { liveDir, type OwnerRow, type ProcessRow } from "./record.ts"
import { readJson } from "./record-io.ts"

export type SaidLine = { line: string; at: number }

const LINES_KEPT = 4
/** Two lines on the page of a step. A longer sentence is left out whole: half a one tells nothing. */
const LINE_MAX = 150
/** What an agent says of its way through the workflow: the page shows that itself. */
const OWN_WAY =
  /\bqualitylayer\b|\bfactory\b|\b(?:fresh|independent) (?:helper|reviewer)s?\b|\breviewers\b/i
/** An agent speaks between tool calls whose output can be long. */
const TAIL_BYTES = 256 * 1024
/** Read once more, this far back, when pictures it opened fill the end of its record. */
const LONG_TAIL_BYTES = 8 * TAIL_BYTES
/** The records read, by path: one is read again only once it grew. */
const SEEN_MAX = 32
const seen = new Map<string, { stamp: string; lines: SaidLine[] }>()

/** The first sentences about the work, whole; empty where there are none. The rest is in the conversation. */
export function firstWords(text: string): string {
  const paragraph =
    text
      .split(/\n\s*\n/)
      .map((part) => part.trim())
      .find((part) => part !== "" && !/^(?:```|[|#>]|🔔)/u.test(part)) ?? ""
  const line = paragraph
    .replace(/\[([^[\]]+)\]\([^()]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/:$/, ".")
  let shown = ""
  for (const sentence of line.split(/(?<=[.!?])\s+(?=[\p{Lu}\d`“"*])/u)) {
    // What follows such a sentence rests on it, and alone would say nothing.
    if (OWN_WAY.test(sentence)) break
    const longer = shown === "" ? sentence : `${shown} ${sentence}`
    if (longer.length > LINE_MAX) break
    shown = longer
  }
  return shown
}

function linesIn(row: { transcript: string; agent: NativeAgent }, probe: Probe, bytes: number) {
  const tail = probe.tail(row.transcript, bytes)
  // The first line of a longer record is cut.
  const cut = (probe.size?.(row.transcript) ?? 0) > bytes
  const whole = cut ? tail.slice(tail.indexOf("\n") + 1) : tail
  return eventsInLines(row.agent, whole).flatMap((event): SaidLine[] => {
    if (event.kind !== "assistant" || event.parent !== undefined || !event.at) return []
    const line = firstWords(event.text)
    return line === "" ? [] : [{ line, at: Date.parse(event.at) }]
  })
}

function spoken({ transcript, agent }: ProcessRow, probe: Probe): SaidLine[] {
  if (transcript === null || !isNativeAgent(agent) || isCompressedRollout(transcript)) return []
  const size = probe.size?.(transcript) ?? 0
  const stamp = `${probe.mtime(transcript)}:${size}`
  const known = seen.get(transcript)
  if (known?.stamp === stamp) return known.lines
  const row = { transcript, agent }
  let lines = linesIn(row, probe, TAIL_BYTES)
  if (lines.length === 0 && size > TAIL_BYTES)
    lines = known?.lines ?? linesIn(row, probe, LONG_TAIL_BYTES)
  seen.delete(transcript)
  seen.set(transcript, { stamp, lines })
  const oldest = seen.keys().next().value
  if (seen.size > SEEN_MAX && oldest !== undefined) seen.delete(oldest)
  return lines
}

/** The newest lines since the step began, oldest first. */
export async function saidLines(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  since: number,
  probe: Probe = realProbe,
): Promise<SaidLine[]> {
  const dir = liveDir(task.runtimeDir)
  const owner = await readJson<OwnerRow>(ctx, join(dir, "owner.json"))
  const row = owner && (await readJson<ProcessRow>(ctx, join(dir, owner.key, "process.json")))
  const reported = (await buildLines(ctx, task)).map(({ line, at }) => ({
    line: firstWords(line),
    at,
  }))
  return [...reported, ...(row ? spoken(row, probe) : [])]
    .filter(({ line, at }) => line !== "" && at >= since)
    .sort((a, b) => a.at - b.at)
    .slice(-LINES_KEPT)
}
