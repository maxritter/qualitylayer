// What an agent's own commands answered, read in its own chat record: the proof that it opened a page or
// started something itself. Only a command's output counts, never what the agent writes.

import type { Ctx } from "../../ctx.ts"
import { mapOpencodeRows, type OpencodeRow } from "../conversation/opencode.ts"
import { eventsInLines } from "../conversation/service.ts"
import type { CallerSession } from "../run/session-caller.ts"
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
    if (event.kind !== "tool-result" || !event.ok || command === undefined) return []
    const at = parseStamp(event.at)
    const text = event.output ?? ""
    return at !== null && says.test(text) ? [{ at, command, text }] : []
  })
}
