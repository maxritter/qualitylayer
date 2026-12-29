// The builds the smaller demo tasks have under way, as their agents report them: the agent's own task list where it
// keeps one, its tool, its helpers and its last lines. Read with the task, so an agent at work stays at work as long
// as the page is open.

import type { TaskDetail } from "../api.ts"
import { storyOf } from "./documents.ts"
import { BUG_TASK, LONG_TASK } from "./items.ts"
import { helperOf, liveReportOf, signalsOf, todoOf } from "./live-rows.ts"

type Work = {
  tool: string
  todo?: { items: string[]; done: number }
  helper?: string
  said?: string[]
}

const WORK: Record<string, Work> = {
  webhook: {
    tool: "Editing webhooks/deliver.ts",
    helper: "Read how each receiver answers today",
    todo: {
      items: [
        "Write the failing retry test",
        "Send a failed delivery again after 1, 5 and 30 minutes",
        "Count the attempts on each delivery",
        "Treat a redirect as a failed delivery",
        "List every attempt in the delivery log",
        "Try it with a receiver that fails twice",
      ],
      done: 3,
    },
  },
  // GitHub Copilot reports no task list: its page leads with what it said last.
  tokens: { tool: "Running npm test -- tests/tokens" },
  [BUG_TASK]: {
    tool: "Editing src/export/csv.ts",
    todo: {
      items: [
        "Keep the failing test",
        "Read 1,000 orders for each question",
        "Send each block right away",
        "Compare twenty exports with the ones from before",
      ],
      done: 2,
    },
    said: [
      "The test fails as it did yesterday: 0 of 120,000 orders after 30 seconds.",
      "One question for 1,000 orders takes 18 ms, so the whole export needs 120 of them.",
    ],
  },
  [LONG_TASK]: {
    tool: "Editing services/enterprise-billing-and-invoicing/src/metering/usage-metering-gateway-client.ts",
    helper:
      "Find every caller of the legacy proration service in the enterprise invoicing packages",
    todo: {
      items: [
        "Read how the invoicing and proration services call each other today, and which of the calls are made while a customer waits",
        "Write to the old and the new proration service at the same time, and compare the two results before either of them reaches an invoice",
        "Move the enterprise customers one contract at a time",
        "Switch off the old service once a full billing month has shown no difference",
      ],
      done: 1,
    },
    said: [
      "The proration service is called from fourteen places, and nine of them expect an answer within the same request, so the old and the new one have to run side by side for a while.",
    ],
  },
}

/** How long ago each of the last lines was said, the newest last. */
const MINUTES_AGO = [14, 8, 3]

const said = (lines: readonly string[], now: number) =>
  lines.map((line, at) => ({
    line,
    at: now - (MINUTES_AGO[MINUTES_AGO.length - lines.length + at] ?? 20) * 60_000,
  }))

/** The task with what its agent does now, while it builds; any other task as it is. */
export function atWork<T extends Pick<TaskDetail, "id" | "stage" | "session">>(
  task: T,
  now = Date.now(),
): T {
  const work = WORK[task.id]
  if (work === undefined || task.stage !== "implement" || task.session?.state !== "busy")
    return task
  const { tool, todo, helper, said: lines = storyOf(task.id)?.said ?? [] } = work
  return {
    ...task,
    taskProgress: { lines: said(lines, now) },
    live: liveReportOf(
      signalsOf(task.session.agent, now, {
        tool: { at: now - 2_000, words: tool },
        agents: helper === undefined ? [] : [helperOf(helper, now)],
        ...(todo ? { todo: todoOf(todo.items, todo.done, now) } : {}),
      }),
    ),
  }
}
