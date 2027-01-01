import { agentName, agoShort, calm, type Liveness, type LiveSignals } from "../live/liveness.ts"
import type { StartupPrompt } from "../run/startup-prompt.ts"
import { asksInChat, type LiveTask, TURN_HOLD_MS } from "./asks-in-chat.ts"
import { shellStatus } from "./shell-status.ts"
import { agentIdOf, agentLiveness, doingNow, type StatusInput } from "./status-helpers.ts"

export { asksInChat, TURN_HOLD_MS }

/** No hook and no sign for this long: the agent reports nothing, so the row stops saying Starting. */
const STARTING_MS = 60_000

export type LiveRowState =
  | "starting"
  | "working"
  | "needs"
  /** A workflow task's lead ended its turn waiting on the person: answer in its own chat. */
  | "asks"
  | "turn"
  | "quiet"
  | "stopped-early"
  | "stopped"

/** The sidebar's live row: its state, the line under the name, and what the agent's hooks report. */
export type LiveRow = {
  state: LiveRowState
  line: string
  /** The agent's own task list; null when it reports none (never guessed). */
  todo: NonNullable<LiveSignals["todo"]>["items"] | null
  /** The helpers at work, grouped by kind. */
  helpers: { kind: string; n: number }[]
  /** When the row changes with no new signal (a turn end's hold ends); the row draws again then. */
  recheckAt: number | null
}

const STARTUP_ASK: Record<StartupPrompt, string> = {
  trust: "trust this folder",
  theme: "choose a text style",
  setup: "finish setup",
  notes: "press Enter",
  bypass: "accept Bypass Permissions",
  login: "sign in",
  hooks: "review and trust its hooks",
}

const ASK_VERBS: readonly (readonly [string, string])[] = [
  ["Running ", "run "],
  ["Editing ", "edit "],
  ["Reading ", "read "],
]

const helpersOf = (signals: LiveSignals): LiveRow["helpers"] => {
  const kinds = new Map<string, number>()
  for (const agent of signals.agents) {
    if (agent.stopped !== null) continue
    const kind = /^(an agent|agent|default|helper)?\s*$/i.test(agent.words) ? "helper" : agent.words
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1)
  }
  return [...kinds].map(([kind, n]) => ({ kind, n }))
}

const sinceWords = (ms: number) => (ms < 60_000 ? "now" : agoShort(ms))

type RowBuilder = (state: LiveRowState, line: string) => LiveRow

/** A process that is gone, or a session that ended: Stopped when it ended on purpose, else Stopped early. */
function stoppedRow(
  task: StatusInput,
  signals: LiveSignals,
  lv: Extract<Liveness, { state: "stopped" }>,
  now: number,
  row: RowBuilder,
): LiveRow {
  const chat = task.type === "chat" || task.type === "review"
  // Esc: the agent runs and waits for the Chat's next message.
  if (chat && lv.why === "interrupted" && signals.process !== "gone")
    return row("turn", `Your turn · ${sinceWords(now - lv.at)}`)
  const end = signals.end
  // Ended, interrupted or idle at a turn end: the person's own stop, not a crash.
  const ended =
    lv.why === "ended" ||
    lv.why === "interrupted" ||
    (end?.kind === "turn-end" && (lv.last === null || lv.last.at <= end.at + 5000))
  if (ended) return row("stopped", "Stopped · Continue")
  // Nothing is live under a process that ended mid-turn: no list, no helpers.
  return { ...row("stopped-early", "Stopped early · Continue"), todo: null, helpers: [] }
}

function urgentRow(
  task: LiveTask,
  signals: LiveSignals,
  lv: Liveness,
  now: number,
  row: RowBuilder,
): LiveRow | null {
  if (task.startupPrompt !== undefined) {
    return row("needs", `Needs you · ${STARTUP_ASK[task.startupPrompt]}`)
  }
  if (lv.state === "stopped") return stoppedRow(task, signals, lv, now, row)
  if (lv.state === "permission") {
    const verb = ASK_VERBS.find(([from]) => signals.tool?.words.startsWith(from))
    const what = verb ? `${verb[1]}${signals.tool?.words.slice(verb[0].length)}?` : "permission"
    return row("needs", `Needs you · ${what}`)
  }
  if (signals.ask?.alive === true && signals.ask.waiting) {
    const n = task.questionsOpen || (task.openItems ?? 0)
    return row("needs", `Needs you · ${n > 1 ? `${n} questions` : "a question"}`)
  }
  return null
}

function turnEndRow(task: LiveTask, lv: Liveness, now: number, row: RowBuilder): LiveRow | null {
  if (asksInChat(task, now)) return row("asks", `Open ${agentName(agentIdOf(task))}`)
  if (lv.state !== "turn-end") return null
  const chat = task.type === "chat" || task.type === "review"
  // Held like a Chat's turn end: the row asks to be drawn again when the hold ends.
  if (!chat) {
    return asksInChat(task, lv.at + TURN_HOLD_MS)
      ? { ...row("working", doingNow(task, now)), recheckAt: lv.at + TURN_HOLD_MS }
      : null
  }
  if (now - lv.at >= TURN_HOLD_MS) return row("turn", `Your turn · ${sinceWords(now - lv.at)}`)
  // Held: it shows as working until then, and the row asks to be drawn again at that moment.
  return { ...row("working", doingNow(task, now)), recheckAt: lv.at + TURN_HOLD_MS }
}

function steadyRow(
  task: LiveTask,
  signals: LiveSignals,
  lv: Liveness,
  now: number,
  row: RowBuilder,
): LiveRow {
  const starting =
    signals.process === "alive" &&
    signals.hook === null &&
    signals.end === null &&
    (lv.state === "none" || (lv.state === "working" && now - lv.last.at < STARTING_MS))
  if (starting) return row("starting", "Starting")
  if (lv.state === "quiet") return row("quiet", `Quiet ${agoShort(lv.quietFor)}`)
  return row("working", doingNow(task, now))
}

/**
 * What a task's row shows when its agent reports through hooks: Starting, Working, Needs you, Answer
 * in its agent (a workflow task, asksInChat), Your turn (a Chat), Quiet, Stopped early or Stopped. Null when it reports nothing (the row keeps its
 * workflow words) or the task is closed. A process that dies while working is Stopped early; one
 * that ended while the person's approval is open is not (`agentLiveness`).
 */
export function liveRow(task: LiveTask, now = Date.now()): LiveRow | null {
  const signals = calm(task.live?.signals ?? null)
  if (signals === null || task.outside != null) return null
  const shell = shellStatus(task, now)
  if (shell.state === "step-done") return null
  const lv = agentLiveness(task, signals, now)
  const row: RowBuilder = (state, line) => ({
    state,
    line,
    // The list is the build's: nobody ticks it while the change is checked.
    todo: task.stage === "verify" ? null : (signals.todo?.items ?? null),
    helpers: helpersOf(signals),
    recheckAt: null,
  })
  const urgent = urgentRow(task, signals, lv, now, row)
  if (urgent !== null) return urgent
  // A workflow wait (the Plan, a gate, a blocked build) and a plan limit keep their own words.
  if (shell.state === "waits-for-you" || shell.signals?.limit != null) return null
  return turnEndRow(task, lv, now, row) ?? steadyRow(task, signals, lv, now, row)
}
