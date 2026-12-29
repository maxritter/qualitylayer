// What the demo's agents report through their hooks, as real ones do: the sidebar's live rows read these
// signals for their state (Working, Needs you, Your turn), the agent's own task list and its helpers.
// Everything is illustrative; times are taken when a task is read, so a working agent stays at work as
// the page stays open.

import type { LiveSignals } from "../../core/live/liveness.ts"
import type { TaskDetail } from "../api.ts"

type Todo = NonNullable<LiveSignals["todo"]>["items"]
type Item = Todo[number]

/** One agent's list: the first `done` items finished, the next one in hand, the rest still ahead. */
export function todoOf(
  items: string[],
  done: number,
  now: number,
): NonNullable<LiveSignals["todo"]> {
  return {
    at: now - 8_000,
    items: items.map(
      (text, i): Item => ({ text, state: i < done ? "done" : i === done ? "now" : "next" }),
    ),
  }
}

/** An agent alive and at work a few seconds ago; `over` turns it into any other state. */
export function signalsOf(
  agent: string,
  now: number,
  over: Partial<LiveSignals> = {},
): LiveSignals {
  return {
    agent,
    session: `demo-${agent}`,
    sessionId: null,
    hook: { at: now - 3_000, event: "PostToolUse", words: "" },
    tool: null,
    transcript: now - 3_000,
    cli: null,
    question: null,
    process: "alive",
    stoppedAt: null,
    end: null,
    agents: [],
    ...over,
  }
}

/** A permission prompt that waits in the agent's window: the tool it asks to run, held since. */
export function permissionSignals(
  agent: string,
  now: number,
  tool: string,
  over: Partial<LiveSignals> = {},
): LiveSignals {
  const at = now - 40_000
  return signalsOf(agent, now, {
    hook: { at, event: "PermissionRequest", words: "" },
    tool: { at, words: tool },
    transcript: at,
    end: { at, kind: "permission" },
    ...over,
  })
}

/** A helper the lead started a minute and a half ago, still at work. */
export const helperOf = (words: string, now: number): LiveSignals["agents"][number] => ({
  id: `helper-${words.toLowerCase().replace(/\W+/g, "-")}`,
  words,
  started: now - 90_000,
  stopped: null,
})

/** The report a task carries when only its signals are known. */
export const liveReportOf = (signals: LiveSignals): NonNullable<TaskDetail["live"]> => ({
  signals,
  needs: [],
  refusal: null,
  question: null,
})
