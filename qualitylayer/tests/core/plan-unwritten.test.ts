// An approval that opens before anybody wrote the Plan: the bar, Home and the notifications say so
// instead of "ready to approve". Approving stays possible.
import { expect, test } from "bun:test"
import {
  type AttentionTaskInput,
  resolveTaskAttention,
} from "../../src/core/interaction-shell/attention.ts"
import { taskNotifications } from "../../src/core/interaction-shell/notification-items.ts"
import { shellStatus } from "../../src/core/interaction-shell/status.ts"
import { planIsUnwritten } from "../../src/core/plan-written.ts"
import type { TaskSummary } from "../../src/server/api.ts"
import { summary } from "../helpers/uiFixtures.ts"

const TEMPLATE =
  '---\nstage: "plan"\n---\n# A flag\n\n## Problem\n\n> Add a flag\n\n## Summary\n\n<!-- fill: one line -->\n\n## Done means\n\n<!-- fill: x -->\n'

const waiting = (unwritten: boolean, extra: Partial<TaskSummary> = {}) =>
  summary({
    stage: "plan",
    action: "review",
    openItems: 0,
    session: {
      agent: "claude-code",
      phase: "plan",
      state: "waiting",
      heartbeat: 1000,
      since: 1000,
    } as unknown as TaskSummary["session"],
    gate: {
      target: "01-plan.md",
      opened: 1000,
      decision: "pending",
      settled: false,
      ...(unwritten ? { unwritten: true as const } : {}),
    },
    ...extra,
  })

test("a template is unwritten; one authored line or a drawn artifact makes it a Plan", () => {
  expect(planIsUnwritten(TEMPLATE)).toBe(true)
  expect(planIsUnwritten(TEMPLATE.replace("<!-- fill: one line -->", "- It prints it."))).toBe(
    false,
  )
  expect(planIsUnwritten(`${TEMPLATE}\n<!-- ql:artifact screen -->\n<!-- /ql:artifact -->\n`)).toBe(
    false,
  )
})

test("the bar, the row and the notification say the Plan is not written", () => {
  const task = waiting(true)
  expect(resolveTaskAttention(task as AttentionTaskInput, 2000)).toMatchObject({
    kind: "plan-unwritten",
    summary: "Plan not written yet",
  })
  expect(shellStatus(task, 2000).doing).toBe("Plan not written yet")
  expect(taskNotifications(task, 2000, null)[0]?.text).toEndWith("Plan not written yet")
})

test("a written Plan still waits for its approval, and open questions come first", () => {
  expect(resolveTaskAttention(waiting(false) as AttentionTaskInput, 2000)?.kind).toBe(
    "plan-approval",
  )
  const asked = { ...waiting(true), question: { id: "q1", question: "Which?" } }
  expect(resolveTaskAttention(asked as unknown as AttentionTaskInput, 2000)?.kind).toBe("questions")
})
