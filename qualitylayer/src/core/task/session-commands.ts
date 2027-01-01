// What an agent's own commands answered, read in its own chat record: the proof that it opened a page or
// started something itself. Only a command's output counts, never what the agent writes.

import type { Ctx } from "../../ctx.ts"
import { mapOpencodeRows, type OpencodeRow } from "../conversation/opencode.ts"
import { eventsInLines } from "../conversation/service.ts"
import { type CallerSession, sessionCaller } from "../run/session-caller.ts"
import { readSessionRecords } from "./session-proof-records.ts"
import { asObject, parseStamp, type Row } from "./session-proof-types.ts"

/** A command the reader shortened: what it prints itself cannot be told. */
const CUT = /… \d+ more characters$/

/** The commands Codex ran from a script, by call: its reader keeps only their first line. */
const fromScripts = (rows: Row[]): Map<unknown, string> =>
  new Map(
    rows.flatMap(({ payload }) => {
      const item = asObject(asObject(payload)?.item)
      return item?.type === "CommandExecution" ? [[item.id, JSON.stringify(item.command)]] : []
    }),
  )

export type Answered = { at: number; command: string; text: string }

/**
 * What the chat's own commands that `asks` names answered, where the answer `says` so; a command that
 * holds those words itself proves nothing. Empty where the record cannot be read or has no times.
 */
export async function answersTo(
  ctx: Ctx,
  chat: Pick<CallerSession, "agent" | "session" | "cwd">,
  { asks, says }: { asks: RegExp; says: RegExp },
): Promise<Answered[]> {
  const rows = (await readSessionRecords(ctx, chat).catch(() => null)) ?? []
  const events =
    chat.agent === "opencode"
      ? mapOpencodeRows(
          rows.map(({ type, data }) => ({ id: "", session: "", type, data }) as OpencodeRow),
        )
      : eventsInLines(chat.agent, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`)
  const scripts = fromScripts(rows)
  const asked = new Map<string, string>()
  return events.flatMap((event) => {
    if (event.kind === "tool") {
      const command = event.input ?? scripts.get(event.callId) ?? ""
      if (asks.test(command) && !CUT.test(command) && !says.test(command))
        asked.set(event.callId, command)
    }
    const command = event.kind === "tool-result" ? asked.get(event.callId) : undefined
    // Its words, not its exit code: another command on the same line may have failed after it.
    if (event.kind !== "tool-result" || command === undefined) return []
    const at = parseStamp(event.at)
    const text = event.output ?? ""
    return at !== null && says.test(text) ? [{ at, command, text }] : []
  })
}

/** QualityLayer and the chat write down the same command a moment apart. */
const SAME_MOMENT_MS = 60_000

/**
 * The session that asks, when a command of its own did this, at the moment `at` where one is known; null
 * for every other, and where its record cannot tell.
 */
export async function didItself(
  ctx: Ctx,
  did: { asks: RegExp; says: RegExp; at?: number },
): Promise<CallerSession | null> {
  const caller = sessionCaller(ctx)
  if (!caller.ok || caller.data === null) return null
  const { at: moment } = did
  const own = (await answersTo(ctx, caller.data, did)).some(
    ({ at }) => moment === undefined || Math.abs(at - moment) < SAME_MOMENT_MS,
  )
  return own ? caller.data : null
}
