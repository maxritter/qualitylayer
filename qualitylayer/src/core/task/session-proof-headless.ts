import type { NativeAgent } from "../agents/ids.ts"
import { asObject, type Row } from "./session-proof-types.ts"

/** Codex names what started a turn when the turn begins; the rows until the next one belong to it. */
function outsideExecTurns(rows: readonly Row[]): Row[] {
  let exec = false
  return rows.filter(({ type, payload }) => {
    const event = type === "event_msg" ? asObject(payload) : null
    if (event?.type === "task_started")
      exec = asObject(event.turn_attribution)?.turn_trigger === "exec"
    return !exec
  })
}

/**
 * The rows of a session without its headless turns. `claude -p --resume <id> "approve"` and
 * `codex exec resume <id> "approve"` write into the same record as the chat, as if a person had typed
 * it, and an agent can run them on its own session. A session that began headless is told everything
 * that way, so its rows stay.
 */
export function chatRows(agent: NativeAgent, rows: Row[]): Row[] {
  if (agent === "claude-code") {
    const chat = rows.some((row) => row.entrypoint !== undefined && row.entrypoint !== "sdk-cli")
    return chat ? rows.filter((row) => row.entrypoint !== "sdk-cli") : rows
  }
  if (agent !== "codex" || asObject(rows[0]?.payload)?.source === "exec") return rows
  return outsideExecTurns(rows)
}
