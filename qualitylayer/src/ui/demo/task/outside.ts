// Planned in the App, built outside it: Codex took the approved Plan's build in the person's own terminal. The task
// says so (`outside`, `planned`, `built`) and its live signals are the outside session's, so the Agent
// tab follows that build: working, waiting for the person in its window, or stopped.

import type { LiveSignals } from "../../../core/live/liveness.ts"
import type { TaskDetail } from "../../api.ts"
import { helperOf } from "../live-rows.ts"
import { buildList } from "../step-text.ts"
import type { Area } from "./area.ts"
import { SLICES, saidLines, THIRD_HELPER } from "./implement.ts"
import type { Moment } from "./moments.ts"
import { BUILDS } from "./story-data.ts"

const OUTSIDE: ReadonlySet<Moment> = new Set([
  "plan-outside",
  "verify-outside",
  "impl-outside",
  "impl-outside-waits",
  "impl-outside-stopped",
])

/** The outside Codex session's signals at a moment. */
function signals(moment: Moment, now: number): LiveSignals {
  const base: LiveSignals = {
    agent: "codex",
    session: "c0dexb0115e55109",
    sessionId: "019a-codex-thread",
    hook: { at: now - 20_000, event: "PreToolUse", words: "npm test started" },
    tool: { at: now - 20_000, words: "Running npm test" },
    transcript: now - 15_000,
    cli: { at: now - 60_000, command: "next" },
    question: null,
    process: "alive",
    end: null,
    agents: moment === "impl-outside" ? [helperOf(THIRD_HELPER, now)] : [],
    ...(moment.startsWith("impl-") ? { todo: buildList(SLICES, BUILDS.third.ticked) } : {}),
  }
  if (moment === "impl-outside-waits")
    return {
      ...base,
      hook: { at: now - 3 * 60_000, event: "Stop", words: "its turn ended" },
      tool: null,
      transcript: now - 3 * 60_000,
      cli: { at: now - 4 * 60_000, command: "next" },
      end: { at: now - 3 * 60_000, kind: "turn-end" },
    }
  if (moment === "impl-outside-stopped")
    return {
      ...base,
      tool: null,
      process: "gone",
      stoppedAt: now - 7 * 60_000,
      end: { at: now - 7 * 60_000, kind: "session-end" },
    }
  return base
}

export const outsideArea: Area = {
  patch: (task: TaskDetail, moment: Moment): TaskDetail => {
    if (!OUTSIDE.has(moment)) return task
    const now = Date.now()
    const folder = task.checkout ?? "/Users/example/code/platform"
    // The build ran outside the App and Codex asks for the approval in its terminal (persona runA).
    if (moment === "verify-outside")
      return {
        ...task,
        answers: "terminal",
        question: {
          id: "verify-approve",
          question: "Approve the change?",
          number: 1,
          asked: now - 60_000,
          gate: "final",
          why: "Every result is proven and the checks pass.",
          choices: [{ label: "Approve" }, { label: "Request changes" }],
          recommended: 0,
        } as TaskDetail["question"],
        outside: {
          agent: "codex",
          session: "c0dexb0115e55109",
          sessionId: "019a-codex-thread",
          since: now - 90 * 60_000,
          folder,
          phase: "building",
          events: [
            { at: now - 60_000, what: "Ready for your review" },
            { at: now - 9 * 60_000, what: "The checks and the reviewer passed" },
          ],
        },
        planned: { agent: "claude-code", where: "app", session: "c1aude0p1a22e7aa" },
        built: { agent: "codex", where: "outside", session: "c0dexb0115e55109" },
      }
    // Planned outside the App: Claude Code asks its questions in the person's terminal.
    if (moment === "plan-outside")
      return {
        ...task,
        answers: "terminal",
        outside: {
          agent: "claude-code",
          session: "c1aude0u751de0aa",
          sessionId: "claude-outside-session",
          since: now - 9 * 60_000,
          folder,
          phase: "planning",
          events: [
            { at: now - 60_000, what: "Plan started" },
            { at: now - 9 * 60_000, what: "Task started" },
          ],
        },
        planned: { agent: "claude-code", where: "outside", session: "c1aude0u751de0aa" },
        live: {
          signals: {
            ...signals(moment, now),
            agent: "claude-code",
            session: "c1aude0u751de0aa",
            sessionId: "claude-outside-session",
            hook: { at: now - 60_000, event: "Stop", words: "its turn ended" },
            tool: null,
            transcript: now - 60_000,
            cli: { at: now - 70_000, command: "question" },
            end: { at: now - 60_000, kind: "turn-end" },
          },
          needs: task.live?.needs ?? [],
          refusal: null,
          question: null,
        },
      }
    // The same build the App's own moments show, followed in another window.
    const last = moment === "impl-outside" ? now - 15_000 : signals(moment, now).end?.at
    return {
      ...task,
      taskProgress: saidLines(BUILDS.third, last ?? now),
      outside: {
        agent: "codex",
        session: "c0dexb0115e55109",
        sessionId: "019a-codex-thread",
        since: now - 44 * 60_000,
        folder,
        phase: "building",
        events: [
          { at: now - 12 * 60_000, what: "Implement started" },
          { at: now - 44 * 60_000, what: "Plan approved" },
        ],
      },
      planned: { agent: "claude-code", where: "app", session: "c1aude0p1a22e7aa" },
      built: { agent: "codex", where: "outside", session: "c0dexb0115e55109" },
      live: {
        signals: signals(moment, now),
        needs: task.live?.needs ?? [],
        refusal: null,
        question: null,
      },
    }
  },
}
