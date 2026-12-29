import type { Ctx } from "../../ctx.ts"
import { isCompressedRollout, readCompressedWindow } from "../agents/codex-rollout.ts"
import { parseStamp } from "./session-proof-types.ts"

export const MAX_SESSION_RECORD_BYTES = 8 * 1024 * 1024
const MAX_BYTES = MAX_SESSION_RECORD_BYTES
const HEADER_BYTES = 1024 * 1024
const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

type Range = (offset: number, length: number) => Promise<string>

/**
 * A row that can hold the person's words, as each agent writes one, or that says of a Codex turn who
 * started it. Whose words they are is decided where the rows are read; a tool's result holds none.
 */
const mayBeTheirs = (line: string) =>
  /"(?:type|role)":\s?"(?:user|user\.message|UserMessage|USER_INPUT)"|"user_message(?:_chunk)?"|"queued_command"|"task_started"/.test(
    line,
  ) && !/[^\\]"type":\s?"tool_result"/.test(line)

/** When a row was written, by the name and in the unit its agent uses; null where it does not say. */
function rowTime(line: string): number | null {
  try {
    const row = object(JSON.parse(line))
    const stamp = parseStamp(row?.created_at ?? row?.timestamp)
    // Grok counts in seconds.
    return stamp !== null && stamp < 1e11 ? stamp * 1000 : stamp
  } catch {
    return null
  }
}

/** The first rows of an agent's work say when the tail begins; Cursor's never do. */
const TIMED_WITHIN = 50

function beginOf(tail: string): number | null {
  let from = 0
  for (let row = 0; row < TIMED_WITHIN; row++) {
    const end = tail.indexOf("\n", from)
    if (end === -1) return null
    const at = rowTime(tail.slice(from, end))
    if (at !== null) return at
    from = end + 1
  }
  return null
}

/**
 * The person's rows before the tail, where it begins later than `since`: hours of an agent's work
 * can stand between their message and the command that quotes it. Empty when the tail reaches back; one
 * that does not say when it begins is taken not to.
 */
async function earlierWords(
  range: Range,
  { tail, begin, since }: { tail: string; begin: number; since: number },
): Promise<string> {
  const oldest = beginOf(tail)
  if (oldest !== null && oldest <= since) return ""
  // The row the tail begins within is read here, whole.
  const end = begin + Buffer.byteLength(tail.slice(0, tail.indexOf("\n") + 1))
  const kept: string[] = []
  let offset = 0
  let within = false
  while (offset < end) {
    const text = await range(offset, Math.min(MAX_BYTES, end - offset))
    const cut = text.lastIndexOf("\n") + 1
    const lines = text.slice(0, cut).split("\n")
    // A row longer than the window is a pasted file, never a sentence: its rest is passed over.
    if (within) lines.shift()
    kept.push(...lines.filter(mayBeTheirs))
    within = cut === 0
    offset += cut === 0 ? MAX_BYTES : Buffer.byteLength(text.slice(0, cut))
  }
  return kept.map((line) => `${line}\n`).join("")
}

/** Read only the identity header and bounded record body; no proof is issued here. */
export async function readSessionRecord(
  ctx: Ctx,
  agent: string,
  file: string,
  since?: number,
): Promise<string | null> {
  if (isCompressedRollout(file)) {
    const frame = await readCompressedWindow(file, HEADER_BYTES, MAX_BYTES - HEADER_BYTES)
    if (frame === null) return null
    const whole =
      frame.size <= MAX_BYTES
        ? Buffer.concat([frame.head.subarray(0, frame.size - frame.tail.length), frame.tail])
        : null
    return framedRecord(agent, frame.size, async (offset, length) => {
      if (whole !== null) return whole.subarray(offset, offset + length).toString("utf8")
      const bytes = offset === 0 ? frame.head : frame.tail
      const start = offset === 0 ? 0 : offset - (frame.size - frame.tail.length)
      return bytes.subarray(start, start + length).toString("utf8")
    })
  }
  const info = await ctx.fs.stat?.(file)
  if (!info) return null
  const range: Range | undefined = ctx.fs.readRange
    ? async (offset, length) => (await ctx.fs.readRange?.(file, offset, length)) ?? ""
    : undefined
  return framedRecord(agent, info.size, range, { whole: () => ctx.fs.readFile(file), since })
}

/** A record within `MAX_BYTES`: whole, or its identity rows, the person's own since `since` and its last bytes. */
async function framedRecord(
  agent: string,
  size: number,
  range: Range | undefined,
  { whole, since }: { whole?: () => Promise<string>; since?: number } = {},
): Promise<string | null> {
  if (size > MAX_BYTES) {
    if (!range) return null
    const head = await range(0, HEADER_BYTES)
    const begin = size - MAX_BYTES + HEADER_BYTES
    const tail = await range(begin, MAX_BYTES - HEADER_BYTES)
    const earlier = since === undefined ? "" : await earlierWords(range, { tail, begin, since })
    // Only complete rows are evidence; the window edges can cut through JSON or UTF-8.
    const headerRows = head
      .slice(0, head.lastIndexOf("\n") + 1)
      .trim()
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => object(JSON.parse(line)))
    if (!headerRows.length) return null
    const identity =
      agent === "claude-code"
        ? headerRows.map((row) => ({ sessionId: row?.sessionId, entrypoint: row?.entrypoint }))
        : headerRows.filter(
            (row) =>
              row?.type === "session" ||
              row?.type === "session_meta" ||
              row?.type === "session.start",
          )
    return `${identity.map((row) => JSON.stringify(row)).join("\n")}\n${JSON.stringify({ type: "qualitylayer_omitted_prefix" })}\n${earlier}${tail.slice(tail.indexOf("\n") + 1, tail.lastIndexOf("\n") + 1)}`
  }
  const text = range ? await range(0, MAX_BYTES + 1) : ((await whole?.()) ?? "")
  return Buffer.byteLength(text) > MAX_BYTES ? null : text
}
