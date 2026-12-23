// What wakes each agent after its turn ended, with no person's input, and whether QualityLayer can
// know that nothing will. The App's "Open <agent>" mark (interaction-shell/status.ts, asksInChat)
// says the next move is the person's; it may light only where that is known (Max, 10 November: a
// false alarm is worse than a missing one). Measured on this Mac's own records on 10 November 2026.
//
// - `alone`: the harness never starts a turn of its own after one ended, so the turn end is enough.
// - `record`: the harness starts the next turn itself when its own work ends (a background command,
//   a background agent, a goal, a schedule), and its record says what is open: live/background.ts
//   reads it, and the mark lights only while nothing is. Helpers with hooks of their own are counted
//   by their rows (runningHelpers) for every agent.
// - `unknown`: the harness may wake it and its record cannot say whether something is open, so a
//   turn end never lights the mark. `needs` names what would settle it.

import type { NativeAgent } from "./ids.ts"
import { isNativeAgent } from "./ids.ts"

export type WakeRecord =
  | "claude-transcript"
  | "codex-goals"
  | "copilot-events"
  | "grok-updates"
  | "antigravity-transcript"
  | "opencode-database"

export type Wakes =
  | { wakes: "alone" }
  | { wakes: "record"; record: WakeRecord }
  | { wakes: "unknown"; needs: string }

export const AGENT_WAKES: Readonly<Record<NativeAgent, Wakes>> = {
  // Background shells (`backgroundTaskId`) end with a <task-notification> that starts a turn.
  "claude-code": { wakes: "record", record: "claude-transcript" },
  // An active goal starts the next turn (`turn_trigger: "goal"`, when the person starts one with /goal);
  // its state is in goals_*.sqlite. 261 turn ends in 90 threads: no other turn started without the
  // person, background exec cells and subagents included.
  codex: { wakes: "record", record: "codex-goals" },
  // Its tools are read, bash, edit and write, and QualityLayer's extension sends with
  // `triggerTurn: false`: 31 turn ends, every next turn the person's.
  pi: { wakes: "alone" },
  "oh-my-pi": { wakes: "alone" },
  // Background jobs, schedules and queued deliveries (job, schedule, session_inbox) can start a turn.
  opencode: { wakes: "record", record: "opencode-database" },
  // A `Shell` call may outlast `block_until_ms`, and the transcript has no tool results and no times.
  cursor: {
    wakes: "unknown",
    needs:
      "a record of whether a Shell call went on in the background and whether Cursor starts a turn when it ends",
  },
  // A `background_tasks` update lists the open background tasks.
  grok: { wakes: "record", record: "grok-updates" },
  // A command past `WaitMsBeforeAsync` runs as a background task; a SYSTEM_MESSAGE that it finished
  // starts the next turn.
  antigravity: { wakes: "record", record: "antigravity-transcript" },
  // Background shells and `task` agents end with a system.notification that starts the next turn.
  copilot: { wakes: "record", record: "copilot-events" },
}

/**
 * Whether a command the agent leaves in the background starts its next turn when it ends. Codex's
 * record is of its goals, which such a command is not.
 */
export function commandEndWakes(agent: string | null | undefined): boolean {
  const known = wakesOf(agent)
  return known.wakes === "record" && known.record !== "codex-goals"
}

/** What a turn end of this agent can say on its own; an agent QualityLayer does not know is `unknown`. */
export function wakesOf(agent: string | null | undefined): Wakes {
  return isNativeAgent(agent)
    ? AGENT_WAKES[agent]
    : { wakes: "unknown", needs: "an agent QualityLayer knows" }
}
